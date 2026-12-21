import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatKeyedTranslateUserContent,
  runReaderAi,
} from '../shared/reader-server';
import { parseReaderAiInput } from '../shared/reader-validation';
import {
  protectInlineFragments,
  restoreInlineFragments,
  validateTranslationQuality,
} from '../shared/text-protection';
import {
  buildBlockBatches,
  runResilientTranslationQueue,
  splitOversizedText,
  type TranslationBatchItem,
} from '../src/lib/translationQueue';

test('protectInlineFragments and restoreInlineFragments roundtrip URLs, DOIs, citations, inline LaTeX, stats, and skip plain currency', () => {
  const source =
    'Data are available at https://example.org/dataset, with DOI 10.1371/journal.pone.0271845. ' +
    'Prior work [1, 2–5] showed $E=mc^2$ and significant gains (p < 0.001) at a cost of $100.';

  const { maskedText, tokens } = protectInlineFragments(source);
  const values = Object.values(tokens);

  assert.equal(values.includes('https://example.org/dataset'), true);
  assert.equal(values.includes('10.1371/journal.pone.0271845'), true);
  assert.equal(values.includes('[1, 2–5]'), true);
  assert.equal(values.includes('$E=mc^2$'), true);
  assert.equal(values.includes('p < 0.001'), true);
  assert.equal(maskedText.includes('$100'), true);
  assert.equal(maskedText.includes('https://example.org/dataset'), false);
  assert.equal(maskedText.includes('10.1371/journal.pone.0271845'), false);
  assert.equal(maskedText.includes('$E=mc^2$'), false);

  const restored = restoreInlineFragments(maskedText, tokens);
  assert.deepEqual(restored.missingTokens, []);
  assert.equal(restored.text, source);
});

test('validateTranslationQuality rejects empty, missing placeholders, and verbatim English prose while accepting valid Chinese and short titles', () => {
  assert.equal(validateTranslationQuality('Hello world', '').ok, false);
  assert.equal(validateTranslationQuality('Hello world', '   ').ok, false);

  const sourceWithCitation = 'Transformer models rely on self-attention mechanisms [1, 2] to model long-range dependencies in sequential data effectively.';
  const { tokens } = protectInlineFragments(sourceWithCitation);
  const [citToken] = Object.keys(tokens);
  assert.ok(citToken);

  assert.equal(
    validateTranslationQuality(sourceWithCitation, 'Transformer 模型依赖自注意力机制对序列数据中的长程依赖进行建模。', tokens).ok,
    false,
  );
  assert.equal(
    validateTranslationQuality(
      sourceWithCitation,
      `Transformer 模型依赖自注意力机制 ${citToken} 对序列数据中的长程依赖进行有效建模。`,
      tokens,
    ).ok,
    true,
  );

  // Verbatim long English pass-through must be rejected
  const longEnglish =
    'This study investigates the longitudinal relationship between choroid plexus volume and clinical disability progression in patients with relapsing-remitting multiple sclerosis.';
  assert.equal(validateTranslationQuality(longEnglish, longEnglish).ok, false);

  // Valid Chinese translation passes
  assert.equal(
    validateTranslationQuality(
      longEnglish,
      '本研究探讨了复发缓解型多发性硬化患者脉络丛体积与临床残疾进展之间的纵向关系。',
    ).ok,
    true,
  );

  // Short titles / acronyms pass even without Chinese characters
  assert.equal(validateTranslationQuality('MRI', 'MRI').ok, true);
  assert.equal(validateTranslationQuality('Methods', 'Methods').ok, true);
});

test('parseReaderAiInput validates role, prevContext, nextContext with safe clamping and preserves backward compatibility', () => {
  const legacy = parseReaderAiInput({
    mode: 'translate',
    paperTitle: 'Legacy Paper',
    items: [{ id: 'p1-b0', text: 'Introduction' }],
  });
  assert.deepEqual(legacy.items, [{ id: 'p1-b0', text: 'Introduction' }]);

  const enriched = parseReaderAiInput({
    mode: 'translate',
    paperTitle: 'Enriched Paper',
    items: [
      {
        id: 'p1-b1',
        text: 'A'.repeat(8_500),
        role: 'heading1\nwith-extra-' + 'x'.repeat(60),
        prevContext: 'P'.repeat(300),
        nextContext: 'N'.repeat(300),
      },
      {
        id: 'p1-b2',
        text: 'Short body text.',
        role: 12345,
        prevContext: null,
        nextContext: '   ',
      },
    ],
  });

  assert.equal(enriched.items?.length, 2);
  assert.equal(enriched.items?.[0].text.length, 8_000);
  assert.equal(enriched.items?.[0].role?.length, 40);
  assert.equal(enriched.items?.[0].role?.includes('\n'), false);
  assert.equal(enriched.items?.[0].prevContext?.length, 240);
  assert.equal(enriched.items?.[0].nextContext?.length, 240);
  assert.deepEqual(enriched.items?.[1], { id: 'p1-b2', text: 'Short body text.' });
});

test('runReaderAi keyed translate emits role/context XML tags, propagates truncated=true, and skips slow recovery when >2 items missing', async () => {
  const formatted = formatKeyedTranslateUserContent(
    'Sample Paper',
    [
      { id: 'p1-b0', text: 'Introduction', role: 'heading1' },
      { id: 'p1-b1', text: 'Body sentence.', role: 'body', prevContext: 'Prev.', nextContext: 'Next.' },
      { id: 'p1-b2', text: 'Plain item.' },
    ],
    'Neuroimaging',
    [{ en: 'choroid plexus', zh: '脉络丛', acronym: 'CP' }],
  );
  assert.match(formatted, /<item id="p1-b0" role="heading1"><text>Introduction<\/text><\/item>/);
  assert.match(formatted, /<item id="p1-b1" role="body"><prev_context translate="no">Prev\.<\/prev_context><text>Body sentence\.<\/text><next_context translate="no">Next\.<\/next_context><\/item>/);
  assert.match(formatted, /<item id="p1-b2"><text>Plain item\.<\/text><\/item>/);

  // Case 1: finish_reason === 'length' -> truncated: true and NO redundant recovery call
  let calls = 0;
  let capturedUser = '';
  const truncatedRes = await runReaderAi(
    {
      mode: 'translate',
      paperTitle: 'Truncated Paper',
      items: [
        { id: 'p1-b0', text: 'Title', role: 'title' },
        { id: 'p1-b1', text: 'Paragraph.', role: 'body', prevContext: 'Title' },
      ],
    },
    'test-key',
    'deepseek-chat',
    async (_input, init) => {
      calls++;
      const parsed = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
      capturedUser = parsed.messages[1].content;
      return Response.json({
        choices: [
          {
            finish_reason: 'length',
            message: { content: JSON.stringify({ translations: { 'p1-b0': '标题' } }) },
          },
        ],
      });
    },
  );
  assert.equal(calls, 1);
  assert.match(capturedUser, /role="title"/);
  assert.match(capturedUser, /<prev_context translate="no">Title<\/prev_context>/);
  assert.equal(truncatedRes.truncated, true);
  assert.deepEqual(truncatedRes.missingIds, ['p1-b1']);

  // Case 2: >2 items missing -> return partial immediately without recovery call
  let partialCalls = 0;
  const partialRes = await runReaderAi(
    {
      mode: 'translate',
      paperTitle: 'Partial Paper',
      items: [
        { id: 'b0', text: 'One' },
        { id: 'b1', text: 'Two' },
        { id: 'b2', text: 'Three' },
        { id: 'b3', text: 'Four' },
      ],
    },
    'test-key',
    'deepseek-chat',
    async () => {
      partialCalls++;
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ translations: { b0: '一' } }) } }],
      });
    },
  );
  assert.equal(partialCalls, 1);
  assert.equal(partialRes.truncated, false);
  assert.deepEqual(partialRes.missingIds, ['b1', 'b2', 'b3']);
  assert.deepEqual(partialRes.translationsById, { b0: '一' });
});

test('splitOversizedText splits cleanly at sentence boundaries without losing any characters', () => {
  const sentences = Array.from(
    { length: 40 },
    (_, i) => `Sentence number ${i + 1} describes an important neuroimaging finding regarding choroid plexus volume. `,
  );
  const text = sentences.join('');
  const parts = splitOversizedText(text, 600);

  assert.equal(parts.length > 1, true);
  assert.equal(parts.join(''), text);
  for (const part of parts) {
    assert.equal(part.length <= 600, true);
  }
  for (let i = 0; i < parts.length - 1; i++) {
    assert.equal(parts[i].endsWith('. '), true);
  }

  // Fallback for unbroken string longer than maxChars
  const unbroken = 'X'.repeat(500);
  const hardParts = splitOversizedText(unbroken, 150);
  assert.equal(hardParts.join(''), unbroken);
  assert.equal(hardParts.length, 4);
});

test('runResilientTranslationQueue prioritizes focus -> next -> prev -> distant pages', async () => {
  const order: number[] = [];
  const tasks = [1, 2, 3, 4, 5].map((p) => ({
    pageNumber: p,
    items: [{ id: `p${p}-b0`, text: `Page ${p} intro.` }],
  }));

  await runResilientTranslationQueue({
    tasks,
    concurrency: 1,
    getPriorityPage: () => 3,
    translateBatch: async (items) => {
      const page = Number(items[0].id.match(/^p(\d+)/)?.[1]);
      order.push(page);
      return { translationsById: { [items[0].id]: `第${page}页介绍。` } };
    },
    onBatchDone: () => {},
  });

  // focus (3) -> focus+1 (4) -> focus-1 (2) -> nearest (1 or 5; tie prefers smaller page 1)
  assert.deepEqual(order, [3, 4, 2, 1, 5]);
});

test('runResilientTranslationQueue auto-bisects failing/truncated batch, isolates bad block, and continues remaining pages', async () => {
  const done: Record<string, string> = {};
  const errors: { page: number; blockId: string; msg: string }[] = [];
  const statuses: { page: number; ids: string[]; status: string }[] = [];

  const tasks = [
    {
      pageNumber: 1,
      items: [
        { id: 'p1-good-1', text: 'First good paragraph.' },
        { id: 'p1-bad', text: 'Poison paragraph that always fails.' },
        { id: 'p1-good-2', text: 'Second good paragraph.' },
      ],
    },
    {
      pageNumber: 2,
      items: [
        { id: 'p2-trunc-1', text: 'Truncated batch item one.' },
        { id: 'p2-trunc-2', text: 'Truncated batch item two.' },
      ],
    },
  ];

  await runResilientTranslationQueue({
    tasks,
    concurrency: 1,
    maxSingleRetries: 1,
    getPriorityPage: () => 1,
    translateBatch: async (items) => {
      const ids = items.map((i) => i.id);
      if (ids.length > 1 && ids.includes('p1-bad')) {
        throw new Error('Upstream 502');
      }
      if (ids.length === 1 && ids[0] === 'p1-bad') {
        throw new Error('Bad block permanent failure');
      }
      if (ids.length > 1 && ids.includes('p2-trunc-1')) {
        return {
          translationsById: { 'p2-trunc-1': '部分内容' },
          truncated: true,
        };
      }
      const translationsById: Record<string, string> = {};
      for (const item of items) {
        translationsById[item.id] = `已翻译:${item.id}`;
      }
      return { translationsById, missingIds: [], truncated: false };
    },
    onBlockStatus: (page, ids, status) => {
      statuses.push({ page, ids, status });
    },
    onBatchDone: (_page, partial) => {
      Object.assign(done, partial);
    },
    onBlockError: (page, blockId, msg) => {
      errors.push({ page, blockId, msg });
    },
  });

  assert.deepEqual(done, {
    'p1-good-1': '已翻译:p1-good-1',
    'p1-good-2': '已翻译:p1-good-2',
    'p2-trunc-1': '已翻译:p2-trunc-1',
    'p2-trunc-2': '已翻译:p2-trunc-2',
  });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].blockId, 'p1-bad');
  assert.equal(errors[0].page, 1);
  assert.match(errors[0].msg, /Bad block permanent failure/);
  assert.equal(statuses.some((s) => s.status === 'error' && s.ids.includes('p1-bad')), true);
});

test('runResilientTranslationQueue splits and rejoins oversized paragraphs seamlessly', async () => {
  const longText = Array.from(
    { length: 45 },
    (_, i) => `Sentence ${i + 1} explains a detailed method for segmenting the choroid plexus on T1-weighted MRI scans. `,
  ).join('');
  assert.equal(longText.length > 2_400, true);

  const receivedIds: string[] = [];
  const done: Record<string, string> = {};

  const batches = buildBlockBatches([
    {
      id: 'p1-long',
      pageNumber: 1,
      index: 0,
      text: longText,
      rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.5 },
      fontSize: 0.012,
      role: 'body',
    },
  ]);

  await runResilientTranslationQueue({
    tasks: batches.map((items) => ({ pageNumber: 1, items })),
    concurrency: 2,
    getPriorityPage: () => 1,
    translateBatch: async (items) => {
      const out: Record<string, string> = {};
      for (const item of items) {
        receivedIds.push(item.id);
        out[item.id] = `这是分块译文（${item.id}），描述脉络丛分割方法。`;
      }
      return { translationsById: out };
    },
    onBatchDone: (_page, partial) => {
      Object.assign(done, partial);
    },
  });

  assert.equal(receivedIds.length >= 2, true);
  assert.equal(receivedIds.every((id) => id.startsWith('p1-long__part')), true);
  const expectedJoined = Array.from(
    { length: receivedIds.length },
    (_, i) => `这是分块译文（p1-long__part${i}），描述脉络丛分割方法。`,
  ).join('');
  assert.equal(done['p1-long'], expectedJoined);
});

test('runResilientTranslationQueue retries items that fail placeholder preservation or verbatim-English quality check', async () => {
  const prose =
    'This randomized controlled trial demonstrates that high-intensity interval training significantly improves cardiorespiratory fitness in adolescents [1, 2].';
  let attempts = 0;
  let capturedMasked: TranslationBatchItem | undefined;
  const done: Record<string, string> = {};

  await runResilientTranslationQueue({
    tasks: [{ pageNumber: 1, items: [{ id: 'p1-q', text: prose, role: 'body' }] }],
    concurrency: 1,
    maxSingleRetries: 2,
    getPriorityPage: () => 1,
    translateBatch: async (items) => {
      attempts++;
      capturedMasked = items[0];
      const match = items[0].text.match(/⟦C\d+⟧/);
      const token = match?.[0] ?? '';
      if (attempts === 1) {
        // Fails placeholder preservation
        return { translationsById: { 'p1-q': '这项随机对照试验表明高强度间歇训练显著改善心肺耐力。' } };
      }
      if (attempts === 2) {
        // Fails verbatim English check
        return { translationsById: { 'p1-q': items[0].text } };
      }
      return { translationsById: { 'p1-q': `这项随机对照试验表明高强度间歇训练显著改善青少年心肺耐力 ${token}。` } };
    },
    onBatchDone: (_page, partial) => {
      Object.assign(done, partial);
    },
  });

  assert.equal(attempts, 3);
  assert.equal(capturedMasked?.text.includes('[1, 2]'), false);
  assert.equal(done['p1-q'], '这项随机对照试验表明高强度间歇训练显著改善青少年心肺耐力 [1, 2]。');
});

test('runResilientTranslationQueue stops cleanly on AbortSignal without calling onBlockError', async () => {
  const controller = new AbortController();
  const errors: string[] = [];
  const done: Record<string, string> = {};
  let calls = 0;

  const tasks = [1, 2, 3].map((p) => ({
    pageNumber: p,
    items: [{ id: `p${p}-b0`, text: `Paragraph on page ${p}.` }],
  }));

  await runResilientTranslationQueue({
    tasks,
    concurrency: 1,
    maxSingleRetries: 2,
    getPriorityPage: () => 1,
    signal: controller.signal,
    translateBatch: async (items, signal) => {
      calls++;
      if (calls === 1) {
        controller.abort();
        throw new DOMException('Aborted', 'AbortError');
      }
      assert.equal(signal?.aborted, false);
      return { translationsById: { [items[0].id]: '完成' } };
    },
    onBatchDone: (_page, partial) => {
      Object.assign(done, partial);
    },
    onBlockError: (_page, id) => {
      errors.push(id);
    },
  });

  assert.equal(calls, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(done, {});
});

test('runReaderAi translate prompts instruct preserving author names in original spelling', async () => {
  const capturedSystems: string[] = [];
  const fakeFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
    capturedSystems.push(body.messages.find((m) => m.role === 'system')?.content ?? '');
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ translations: { b1: 'Vaswani 等人提出了 Transformer。' } }) } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  await runReaderAi(
    { mode: 'translate', paperTitle: 'Test', items: [{ id: 'b1', text: 'Vaswani et al. introduced the Transformer.' }] },
    'test-key',
    'deepseek-chat',
    fakeFetch,
  );
  assert.match(capturedSystems[0] ?? '', /NEVER transliterate person names/i);
  assert.match(capturedSystems[0] ?? '', /Do NOT invent or emit any ⟦/i);
  assert.doesNotMatch(capturedSystems[0] ?? '', /⟦U1⟧/);
});

test('validateTranslationQuality rejects hallucinated ⟦U1⟧ tokens when source has no placeholders', () => {
  const res = validateTranslationQuality(
    'This atlas-based approach showed strong consistency.',
    '此类基于图谱的方法显示出与个体 ⟦U1⟧ 高度一致。',
    {},
  );
  assert.equal(res.ok, false);
  assert.match(res.reason ?? '', /hallucinated placeholder/i);
});

test('protectInlineFragments masks Greek subscript/superscript variables and validateTranslationQuality exempts source 〖...〗 literals', () => {
  const source = 'We estimate parameters α_{i} and variance σ^{2} across trials.';
  const { maskedText, tokens } = protectInlineFragments(source);
  const values = Object.values(tokens);
  assert.equal(values.includes('α_{i}'), true);
  assert.equal(values.includes('σ^{2}'), true);
  const restored = restoreInlineFragments(maskedText, tokens);
  assert.deepEqual(restored.missingTokens, []);
  assert.equal(restored.text, source);

  const sourceWithLiteral = 'Compare marker 〖A1〗 across groups in the experiment.';
  assert.equal(
    validateTranslationQuality(sourceWithLiteral, '比较实验各组中的标记 〖A1〗。', {}).ok,
    true,
  );
  assert.equal(
    validateTranslationQuality('Compare marker across groups.', '比较各组中的标记 〖A1〗。', {}).ok,
    false,
  );
});
