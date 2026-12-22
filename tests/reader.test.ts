import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiHandler } from '../shared/api-handler';
import { proxyAllowedPdf } from '../shared/reader-server';
import {
  formatBibTeX,
  formatCitation,
  isAllowedPdfUrl,
  parseGlossaryJson,
  parseGuideJson,
  parseMindMapJson,
  parsePaperIdentifier,
  parseReaderAiInput,
  stitchSelectedText,
} from '../shared/reader-validation';
import {
  clusterViewportSpansToBlocks,
  findReferencesStart,
  getTranslatableBlocksForPage,
  type ViewportSpan,
} from '../src/lib/pdfLayout';
import { buildBlockBatches, runConcurrentTranslationQueue } from '../src/lib/translationQueue';

test('parsePaperIdentifier accepts arXiv IDs, DOIs, and canonical URLs while rejecting unsafe inputs', () => {
  assert.deepEqual(parsePaperIdentifier('1706.03762'), { kind: 'arxiv', id: '1706.03762' });
  assert.deepEqual(parsePaperIdentifier('https://arxiv.org/pdf/1706.03762v7.pdf'), { kind: 'arxiv', id: '1706.03762v7' });
  assert.deepEqual(parsePaperIdentifier('doi:10.1371/journal.pone.0271845'), { kind: 'doi', id: '10.1371/journal.pone.0271845' });
  assert.deepEqual(parsePaperIdentifier('https://doi.org/10.1371/journal.pone.0271845'), { kind: 'doi', id: '10.1371/journal.pone.0271845' });

  assert.throws(() => parsePaperIdentifier('http://127.0.0.1:8080/secret.pdf'));
  assert.throws(() => parsePaperIdentifier('not a valid id'));
});

test('isAllowedPdfUrl enforces HTTPS and strict open-access academic host allowlist', () => {
  assert.equal(isAllowedPdfUrl('https://arxiv.org/pdf/1706.03762.pdf'), true);
  assert.equal(isAllowedPdfUrl('https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0271845&type=printable'), true);
  assert.equal(isAllowedPdfUrl('http://arxiv.org/pdf/1706.03762.pdf'), false);
  assert.equal(isAllowedPdfUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isAllowedPdfUrl('https://user:pass@arxiv.org/pdf/1706.03762.pdf'), false);
  assert.equal(isAllowedPdfUrl('https://evil.example.com/paper.pdf'), false);
});

test('stitchSelectedText merges hyphenated PDF line wraps and preserves paragraphs', () => {
  const raw = 'Self-attention mech-\nanisms compute representations\nacross tokens.\n\nSecond paragraph\nstarts here.';
  assert.equal(
    stitchSelectedText(raw),
    'Self-attention mechanisms compute representations across tokens.\n\nSecond paragraph starts here.',
  );
});

test('parseReaderAiInput, parseGuideJson, parseMindMapJson, and citation formatters validate outputs', () => {
  const input = parseReaderAiInput({
    mode: 'chat',
    paperTitle: 'Attention Is All You Need',
    question: 'What is scaled dot-product attention?',
    excerpt: '[Page 1]\nAttention...',
  });
  assert.equal(input.mode, 'chat');
  assert.throws(() => parseReaderAiInput({ mode: 'unknown' }));

  const longPara = 'A'.repeat(2_500);
  const translateInput = parseReaderAiInput({
    mode: 'translate',
    paperTitle: 'Long Paper',
    paragraphs: [longPara],
  });
  assert.equal(translateInput.paragraphs[0].length, 2_500);

  const guide = parseGuideJson('```json\n{"title":"Transformer","oneLiner":"Introduces self-attention.","sections":[{"key":"m","title":"Method","summary":"Uses multi-head attention.","bullets":["Scaled dot product"],"pages":[3,4]}],"keyConcepts":[{"term":"Attention","explanation":"Weighted sum","page":3}]}\n```');
  assert.equal(guide.sections[0].pages[0], 3);

  const tree = parseMindMapJson('{"id":"root","label":"Attention","page":1,"children":[{"id":"c1","label":"Encoder","page":2}]}');
  assert.equal(tree.children?.[0].label, 'Encoder');

  const bib = formatBibTeX({ title: 'Attention Is All You Need', authors: ['Ashish Vaswani'], year: 2017, arxivId: '1706.03762' });
  assert.match(bib, /@misc\{vaswani2017attention,/);
  assert.match(formatCitation({ title: 'Attention Is All You Need', authors: ['Ashish Vaswani'], year: 2017, arxivId: '1706.03762' }, 'apa'), /Ashish Vaswani \(2017\)/);
});

const TEST_PASSCODE = 'test-reader-passcode-2026';

async function unlockCookie(
  handler: ReturnType<typeof createApiHandler>,
  passcode = TEST_PASSCODE,
  clientIp = '10.0.0.99',
): Promise<string> {
  const res = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    }),
    { READER_ACCESS_PASSCODE: passcode },
    { clientIp },
  );
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('Set-Cookie') || '';
  return setCookie.split(';')[0];
}

test('reader API routes enforce validation, PDF allowlist, origin checks, rate limits, and upstream error handling', async () => {
  const handler = createApiHandler({
    lexoraRateLimit: { maxRequests: 1, windowMs: 60_000 },
    fetcher: async (input) => {
      const url = String(input);
      if (url.startsWith('https://export.arxiv.org/api/query')) {
        return new Response(
          '<feed><entry><title>Attention Is All You Need</title><published>2017-06-12T00:00:00Z</published><author><name>Ashish Vaswani</name></author><summary>We propose the Transformer.</summary></entry></feed>',
          { status: 200, headers: { 'Content-Type': 'application/xml' } },
        );
      }
      if (url === 'https://arxiv.org/pdf/1706.03762.pdf') {
        return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x35]), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      if (url === 'https://api.deepseek.com/chat/completions') {
        return Response.json({
          choices: [{ message: { content: 'Self-attention links all positions [p.3].' } }],
        });
      }
      return new Response('unexpected', { status: 502 });
    },
  });

  const cookie = await unlockCookie(handler);
  const readerEnv = { DEEPSEEK_API_KEY: 'test-key', READER_ACCESS_PASSCODE: TEST_PASSCODE };

  const resolveOk = await handler(
    new Request('https://temporalsync.online/api/reader/resolve?q=1706.03762', { headers: { Cookie: cookie } }),
    readerEnv,
  );
  assert.equal(resolveOk.status, 200);
  assert.equal(resolveOk.headers.get('Cache-Control'), 'private, no-store');
  const resolved = (await resolveOk.json()) as { title: string; pdfUrl: string };
  assert.equal(resolved.title, 'Attention Is All You Need');
  assert.equal(resolved.pdfUrl, 'https://arxiv.org/pdf/1706.03762.pdf');

  const resolveBad = await handler(
    new Request('https://temporalsync.online/api/reader/resolve?q=bad', { headers: { Cookie: cookie } }),
    readerEnv,
  );
  assert.equal(resolveBad.status, 400);

  const pdfBlocked = await handler(
    new Request('https://temporalsync.online/api/reader/pdf?url=https://127.0.0.1/test.pdf', { headers: { Cookie: cookie } }),
    readerEnv,
  );
  assert.equal(pdfBlocked.status, 400);

  const pdfOk = await handler(
    new Request(`https://temporalsync.online/api/reader/pdf?url=${encodeURIComponent('https://arxiv.org/pdf/1706.03762.pdf')}`, {
      headers: { Cookie: cookie },
    }),
    readerEnv,
  );
  assert.equal(pdfOk.status, 200);
  assert.equal(pdfOk.headers.get('Content-Type'), 'application/pdf');
  assert.equal(pdfOk.headers.get('Cache-Control'), 'private, no-store');

  const forbiddenOrigin = await handler(
    new Request('https://temporalsync.online/api/reader/ai', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'chat', paperTitle: 'Test', question: 'Hi' }),
    }),
    readerEnv,
  );
  assert.equal(forbiddenOrigin.status, 403);

  const aiOk = await handler(
    new Request('https://temporalsync.online/api/reader/ai', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'chat', paperTitle: 'Attention', question: 'Summarize' }),
    }),
    readerEnv,
    { clientIp: '10.0.0.1' },
  );
  assert.equal(aiOk.status, 200);
  assert.deepEqual(await aiOk.json(), { answer: 'Self-attention links all positions [p.3].' });

  const aiRateLimited = await handler(
    new Request('https://temporalsync.online/api/reader/ai', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'chat', paperTitle: 'Attention', question: 'Again' }),
    }),
    readerEnv,
    { clientIp: '10.0.0.1' },
  );
  assert.equal(aiRateLimited.status, 429);
});

test('clusterViewportSpansToBlocks separates narrow-gutter 2-column academic pages without cross-column merging', () => {
  const spans: ViewportSpan[] = [];
  // Header above columns
  spans.push({ str: 'A.D. Corlatescu et al.', left: 40, right: 150, top: 30, bottom: 40, fontHeight: 8 });
  // Simulate 14 rows in a 2-column layout with only a 12px gutter (x: 280..292) on a 595x842 page
  for (let row = 0; row < 14; row++) {
    const top = 110 + row * 12;
    const bottom = top + 9;
    spans.push({
      str: `Left column prose sentence line ${row + 1} discussing choroid plexus.`,
      left: 40,
      right: 280,
      top,
      bottom,
      fontHeight: 8,
    });
    spans.push({
      str: `Right column prose sentence line ${row + 1} describing MRI biomarkers.`,
      left: 292,
      right: 540,
      top,
      bottom,
      fontHeight: 8,
    });
  }

  const blocks = clusterViewportSpansToBlocks(spans, 595, 842, 4);
  const leftBlocks = blocks.filter((b) => b.text.includes('Left column'));
  const rightBlocks = blocks.filter((b) => b.text.includes('Right column'));

  assert.equal(leftBlocks.length >= 1, true);
  assert.equal(rightBlocks.length >= 1, true);
  assert.equal(blocks.some((b) => b.text.includes('Left column') && b.text.includes('Right column')), false);

  for (const b of leftBlocks) assert.equal(b.rect.x + b.rect.w <= 0.5, true);
  for (const b of rightBlocks) assert.equal(b.rect.x >= 0.48, true);

  // Reading order visits left column before right column
  assert.equal(leftBlocks[leftBlocks.length - 1].index < rightBlocks[0].index, true);
});

test('findReferencesStart and getTranslatableBlocksForPage skip References and subsequent pages', () => {
  const mkBlock = (pageNumber: number, index: number, text: string) => ({
    id: `p${pageNumber}-b${index}`,
    pageNumber,
    index,
    text,
    rect: { x: 0.1, y: 0.1 * (index + 1), w: 0.8, h: 0.08 },
    fontSize: 0.012,
  });

  const pages = [
    { pageNumber: 1, text: 'Intro', paragraphs: ['Intro'], blocks: [mkBlock(1, 0, '1. Introduction')] },
    { pageNumber: 2, text: 'Discussion', paragraphs: ['Discussion'], blocks: [mkBlock(2, 0, '5. Discussion')] },
    {
      pageNumber: 3,
      text: 'Data availability\nReferences\n[1] Doe 2024',
      paragraphs: ['Data availability', 'References', '[1] Doe 2024'],
      blocks: [
        mkBlock(3, 0, 'Data availability statement.'),
        mkBlock(3, 1, 'References'),
        mkBlock(3, 2, '[1] Doe et al. 2024.'),
      ],
    },
    { pageNumber: 4, text: '[2] Smith 2025', paragraphs: ['[2] Smith 2025'], blocks: [mkBlock(4, 0, '[2] Smith et al. 2025.')] },
  ];

  const refStart = findReferencesStart(pages, []);
  assert.deepEqual(refStart, { pageNumber: 3, blockIndex: 1 });
  assert.equal(getTranslatableBlocksForPage(pages, [], 2).length, 1);
  assert.deepEqual(
    getTranslatableBlocksForPage(pages, [], 3).map((b) => b.text),
    ['Data availability statement.'],
  );
  assert.equal(getTranslatableBlocksForPage(pages, [], 4).length, 0);

  // Also matches inline "References [1] ..." when merged with the first citation
  const inlinePages = [
    { pageNumber: 1, text: 'Intro', paragraphs: ['Intro'], blocks: [mkBlock(1, 0, '1. Introduction')] },
    {
      pageNumber: 2,
      text: 'Conclusion',
      paragraphs: ['Conclusion', 'References [1] Ba et al.'],
      blocks: [mkBlock(2, 0, 'Conclusion paragraph.'), mkBlock(2, 1, 'References [1] Jimmy Lei Ba et al.')],
    },
    { pageNumber: 3, text: '[2] Vaswani', paragraphs: ['[2] Vaswani'], blocks: [mkBlock(3, 0, '[2] Vaswani et al.')] },
  ];
  assert.deepEqual(findReferencesStart(inlinePages, []), { pageNumber: 2, blockIndex: 1 });
  assert.equal(getTranslatableBlocksForPage(inlinePages, [], 3).length, 0);

  // Keeps standalone 1-word "References" heading in clusterViewportSpansToBlocks
  const headingBlocks = clusterViewportSpansToBlocks([
    { str: 'This is a normal conclusion paragraph with enough characters to keep.', left: 40, right: 400, top: 80, bottom: 92, fontHeight: 9 },
    { str: 'References', left: 40, right: 95, top: 120, bottom: 132, fontHeight: 11 },
    { str: '[1] Vaswani et al. Attention Is All You Need. 2017.', left: 40, right: 360, top: 148, bottom: 160, fontHeight: 9 },
  ], 595, 842, 10);
  assert.equal(headingBlocks.some((b) => b.text === 'References'), true);
});

test('clusterViewportSpansToBlocks merges short last line into full-width block and keeps top-to-bottom order above 2-col body', () => {
  const spans: ViewportSpan[] = [
    { str: 'Glossary', left: 40, right: 95, top: 40, bottom: 52, fontHeight: 11 },
    { str: 'BPF = brain parenchymal fraction; CDP = confirmed disability progression; CONT = control network;', left: 40, right: 540, top: 62, bottom: 72, fontHeight: 8.5 },
    { str: 'EDSS = Expanded Disability Status Scale; FLAIR = fluid-attenuated inversion recovery; GM = gray matter;', left: 40, right: 540, top: 74, bottom: 84, fontHeight: 8.5 },
    { str: 'WM = white matter.', left: 40, right: 130, top: 86, bottom: 96, fontHeight: 8.5 },
    { str: 'Discussion', left: 40, right: 110, top: 120, bottom: 132, fontHeight: 11 },
    { str: 'Structural disconnection and morphometric similarity networks are sensitive to MS-related brain damage.', left: 40, right: 540, top: 142, bottom: 152, fontHeight: 8.5 },
    { str: 'They explain disease-related clinical disability and predict long-term evolution independently.', left: 40, right: 490, top: 154, bottom: 164, fontHeight: 8.5 },
  ];
  // 2-column body below y=220
  for (let row = 0; row < 12; row++) {
    const top = 220 + row * 12;
    spans.push({ str: `Left intro line ${row + 1} describing multiple sclerosis.`, left: 40, right: 280, top, bottom: top + 9, fontHeight: 8.5 });
    spans.push({ str: `Right col line ${row + 1} describing disconnection metrics.`, left: 300, right: 540, top, bottom: top + 9, fontHeight: 8.5 });
  }

  const blocks = clusterViewportSpansToBlocks(spans, 595, 842, 2);
  const glossaryBody = blocks.find((b) => b.text.includes('BPF ='));
  assert.ok(glossaryBody);
  assert.equal(glossaryBody.text.includes('WM = white matter.'), true);
  assert.equal(blocks.some((b) => b.text.trim() === 'WM = white matter.'), false);

  const discIdx = blocks.findIndex((b) => b.text.includes('Structural disconnection'));
  const introIdx = blocks.findIndex((b) => b.text.includes('Left intro line'));
  assert.equal(discIdx >= 0 && introIdx > discIdx, true);
});

test('keyed /api/reader/ai translate retries missing block IDs once and returns exact ID mapping', async () => {
  let calls = 0;
  const handler = createApiHandler({
    fetcher: async (input) => {
      if (String(input) === 'https://api.deepseek.com/chat/completions') {
        calls++;
        if (calls === 1) {
          return Response.json({
            choices: [{ message: { content: JSON.stringify({ translations: { 'p2-b0': '术语表' } }) } }],
          });
        }
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ translations: { 'p2-b1': '讨论' } }) } }],
        });
      }
      return new Response('unexpected', { status: 502 });
    },
  });

  const cookie = await unlockCookie(handler);
  const res = await handler(
    new Request('https://temporalsync.online/api/reader/ai', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        mode: 'translate',
        paperTitle: 'Test Paper',
        items: [
          { id: 'p2-b0', text: 'Glossary' },
          { id: 'p2-b1', text: 'Discussion' },
        ],
      }),
    }),
    { DEEPSEEK_API_KEY: 'test-key', READER_ACCESS_PASSCODE: TEST_PASSCODE },
    { clientIp: '10.0.0.2' },
  );
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  const data = (await res.json()) as { translationsById: Record<string, string>; translations: string[] };
  assert.deepEqual(data.translationsById, { 'p2-b0': '术语表', 'p2-b1': '讨论' });
  assert.deepEqual(data.translations, ['术语表', '讨论']);
});

test('assigns semantic block roles and filters skip strips from translatable blocks', () => {
  const spans: ViewportSpan[] = [
    { str: 'Autoimmunity Reviews 25 (2026) 104001', left: 180, right: 380, top: 20, bottom: 28, fontHeight: 7 },
    { str: 'Imaging the hidden player: Choroid plexus enlargement', left: 40, right: 480, top: 120, bottom: 138, fontHeight: 16 },
    { str: 'Abstract', left: 40, right: 95, top: 170, bottom: 182, fontHeight: 11 },
    { str: 'The choroid plexus is a key regulator of cerebrospinal fluid production in multiple sclerosis.', left: 40, right: 520, top: 190, bottom: 202, fontHeight: 9 },
    { str: 'Fig. 1. Representative MRI segmentation of the choroid plexus.', left: 40, right: 420, top: 420, bottom: 432, fontHeight: 8.5 },
    { str: 'https://doi.org/10.1016/j.autrev.2026.104001', left: 40, right: 260, top: 805, bottom: 814, fontHeight: 7 },
  ];
  const blocks = clusterViewportSpansToBlocks(spans, 595, 842, 1);
  assert.equal(blocks.find((b) => b.text.includes('Autoimmunity Reviews'))?.role, 'skip');
  assert.equal(blocks.find((b) => b.text.includes('doi.org'))?.role, 'skip');
  assert.equal(blocks.find((b) => b.text.includes('Imaging the hidden player'))?.role, 'title');
  assert.equal(blocks.find((b) => b.text.includes('key regulator'))?.role, 'abstract');
  assert.equal(blocks.find((b) => b.text.startsWith('Fig. 1.'))?.role, 'caption');

  const translatable = getTranslatableBlocksForPage([{ pageNumber: 1, text: '', paragraphs: [], blocks }], [], 1);
  assert.equal(translatable.some((b) => b.role === 'skip'), false);
  assert.equal(translatable.some((b) => b.role === 'title'), true);
});

test('parseGlossaryJson and glossary API mode extract and inject domain terminology', async () => {
  const glossary = parseGlossaryJson('```json\n{"domain":"Neuroimaging","terms":[{"en":"choroid plexus","zh":"脉络丛","acronym":"CP"}]}\n```');
  assert.equal(glossary.domain, 'Neuroimaging');
  assert.equal(glossary.terms[0].zh, '脉络丛');

  let capturedSystem = '';
  let capturedUser = '';
  const handler = createApiHandler({
    fetcher: async (_input, init) => {
      const parsed = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
      capturedSystem = parsed.messages[0].content;
      capturedUser = parsed.messages[1].content;
      if (capturedSystem.includes('terminology specialist')) {
        return Response.json({
          choices: [{ message: { content: JSON.stringify(glossary) } }],
        });
      }
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ translations: { 'p1-b0': '脉络丛在神经炎症中起关键作用。' } }) } }],
      });
    },
  });

  const cookie = await unlockCookie(handler);
  const readerEnv = { DEEPSEEK_API_KEY: 'test-key', READER_ACCESS_PASSCODE: TEST_PASSCODE };

  const glossRes = await handler(
    new Request('https://temporalsync.online/api/reader/ai', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ mode: 'glossary', paperTitle: 'CP in MS', excerpt: 'Choroid plexus (CP) regulates CSF.' }),
    }),
    readerEnv,
    { clientIp: '10.0.0.3' },
  );
  assert.equal(glossRes.status, 200);

  const transRes = await handler(
    new Request('https://temporalsync.online/api/reader/ai', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        mode: 'translate',
        paperTitle: 'CP in MS',
        domain: glossary.domain,
        glossary: glossary.terms,
        items: [{ id: 'p1-b0', text: 'Choroid plexus plays a key role.' }],
      }),
    }),
    readerEnv,
    { clientIp: '10.0.0.3' },
  );
  assert.equal(transRes.status, 200);
  assert.match(capturedUser, /<terminology domain="Neuroimaging">/);
});

test('runConcurrentTranslationQueue prioritizes viewport page first and runs batches concurrently', async () => {
  const blocks = [1, 2, 3].map((p) => ({
    id: `p${p}-b0`,
    pageNumber: p,
    index: 0,
    text: `Page ${p} body paragraph.`,
    rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.1 },
    fontSize: 0.012,
  }));
  const tasks = blocks.flatMap((b) => buildBlockBatches([b], 5, 5_500).map((items) => ({ pageNumber: b.pageNumber, items })));
  const order: number[] = [];

  await runConcurrentTranslationQueue({
    tasks,
    concurrency: 1,
    getPriorityPage: () => 2,
    isCancelled: () => false,
    translateBatch: async (task) => {
      order.push(task.pageNumber);
      return { [task.items[0].id]: `第${task.pageNumber}页` };
    },
    onBatchDone: () => {},
  });

  // With priority page = 2, page 2 runs first, then page 3 (focus + 1), then page 1
  assert.deepEqual(order, [2, 3, 1]);
});

test('fallbackGutterRatio separates 2-column prose below a full-width table and skips numeric table cells', () => {
  const spans: ViewportSpan[] = [
    { str: 'Table 1. Baseline demographic and MRI characteristics of participants.', left: 40, right: 420, top: 60, bottom: 72, fontHeight: 8.5 },
    // Wide table rows crossing x=297 (midpoint) so single-page gutter detection returns null
    { str: 'Characteristic      pwMS (n = 461)        HC (n = 55)         p-value', left: 45, right: 540, top: 90, bottom: 100, fontHeight: 7.5 },
    { str: '461 (37.2 ± 10.6)   55 (35.1 ± 9.8)       p < 0.001', left: 180, right: 530, top: 110, bottom: 120, fontHeight: 7.5 },
    { str: '12.4 ± 2.8          1.9 ± 2.0             0.004', left: 180, right: 530, top: 125, bottom: 135, fontHeight: 7.5 },
  ];
  // Only 4 rows of 2-column prose at bottom (< 16 body spans)
  for (let row = 0; row < 4; row++) {
    const top = 620 + row * 12;
    spans.push({ str: `Bottom left column prose line ${row + 1} after table.`, left: 40, right: 280, top, bottom: top + 9, fontHeight: 8.5 });
    spans.push({ str: `Bottom right column prose line ${row + 1} after table.`, left: 310, right: 540, top, bottom: top + 9, fontHeight: 8.5 });
  }

  const blocks = clusterViewportSpansToBlocks(spans, 595, 842, 5, 0.5);
  assert.equal(blocks.some((b) => b.text.includes('Bottom left column') && b.text.includes('Bottom right column')), false);
  assert.equal(blocks.some((b) => b.text.includes('Bottom left column')), true);
  assert.equal(blocks.some((b) => b.text.includes('Bottom right column')), true);
  assert.equal(blocks.find((b) => b.text.includes('37.2 ± 10.6'))?.role, 'skip');
  assert.equal(blocks.find((b) => b.text.startsWith('Table 1.'))?.role, 'caption');
});

test('reader endpoints fail closed when READER_ACCESS_PASSCODE is unset and reject unauthenticated/forged cookies', async () => {
  const handler = createApiHandler({
    readerAuthRateLimit: { maxRequests: 2, windowMs: 60_000 },
    fetcher: async () => new Response('unexpected', { status: 502 }),
  });

  // 1. Unconfigured -> fail closed
  const statusUnconfigured = await handler(new Request('https://temporalsync.online/api/reader/auth'));
  assert.equal(statusUnconfigured.status, 200);
  assert.deepEqual(await statusUnconfigured.json(), { authenticated: false, configured: false });

  const unlockUnconfigured = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'anything' }),
    }),
    {},
    { clientIp: '10.0.0.10' },
  );
  assert.equal(unlockUnconfigured.status, 503);

  const resolveUnconfigured = await handler(new Request('https://temporalsync.online/api/reader/resolve?q=1706.03762'));
  assert.equal(resolveUnconfigured.status, 401);

  const pdfUnconfigured = await handler(
    new Request(`https://temporalsync.online/api/reader/pdf?url=${encodeURIComponent('https://arxiv.org/pdf/1706.03762.pdf')}`),
  );
  assert.equal(pdfUnconfigured.status, 401);

  const aiUnconfigured = await handler(
    new Request('https://temporalsync.online/api/reader/ai', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'chat', paperTitle: 'Test', question: 'Hi' }),
    }),
    { DEEPSEEK_API_KEY: 'test-key' },
  );
  assert.equal(aiUnconfigured.status, 401);

  // 2. Configured -> unauthenticated & forged cookies rejected; wrong passcode rate-limited
  const env = { READER_ACCESS_PASSCODE: TEST_PASSCODE, DEEPSEEK_API_KEY: 'test-key' };
  const forgedHeaders = { Cookie: 'ts_reader_session=1700000000000.9999999999999.forgedsig' };
  const resolveForged = await handler(
    new Request('https://temporalsync.online/api/reader/resolve?q=1706.03762', { headers: forgedHeaders }),
    env,
  );
  assert.equal(resolveForged.status, 401);

  const wrong1 = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'wrong-1' }),
    }),
    env,
    { clientIp: '10.0.0.11' },
  );
  assert.equal(wrong1.status, 401);

  const wrong2 = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'wrong-2' }),
    }),
    env,
    { clientIp: '10.0.0.11' },
  );
  assert.equal(wrong2.status, 401);

  const throttled = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_PASSCODE }),
    }),
    env,
    { clientIp: '10.0.0.11' },
  );
  assert.equal(throttled.status, 429);
  assert.ok(throttled.headers.get('Retry-After'));

  // 3. Successful unlock issues HttpOnly cookie, rotation invalidates old cookie, DELETE clears cookie
  const unlockOk = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_PASSCODE }),
    }),
    env,
    { clientIp: '10.0.0.12' },
  );
  assert.equal(unlockOk.status, 200);
  const setCookie = unlockOk.headers.get('Set-Cookie') || '';
  assert.match(setCookie, /^ts_reader_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);
  const cookiePair = setCookie.split(';')[0];

  const statusAuthed = await handler(
    new Request('https://temporalsync.online/api/reader/auth', { headers: { Cookie: cookiePair } }),
    env,
  );
  assert.deepEqual(await statusAuthed.json(), { authenticated: true, configured: true });

  const afterRotate = await handler(
    new Request('https://temporalsync.online/api/reader/resolve?q=1706.03762', { headers: { Cookie: cookiePair } }),
    { READER_ACCESS_PASSCODE: 'rotated-new-passcode' },
  );
  assert.equal(afterRotate.status, 401);

  const lockRes = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'DELETE',
      headers: { Origin: 'https://temporalsync.online', Cookie: cookiePair },
    }),
    env,
  );
  assert.equal(lockRes.status, 200);
  assert.match(lockRes.headers.get('Set-Cookie') || '', /Max-Age=0/);
});

test('reader auth allows EdgeOne internal proxy requests with Sec-Fetch-Site: same-origin and rejects cross-site', async () => {
  const handler = createApiHandler({
    fetcher: async () => new Response('unexpected', { status: 502 }),
  });
  const env = { READER_ACCESS_PASSCODE: TEST_PASSCODE };

  const sameOriginProxied = await handler(
    new Request('http://127.0.0.1:8088/api/reader/auth', {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:8088',
        Origin: 'https://temporalsync.online',
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ passcode: TEST_PASSCODE }),
    }),
    env,
    { clientIp: '10.0.0.20' },
  );
  assert.equal(sameOriginProxied.status, 200);
  const setCookie = sameOriginProxied.headers.get('Set-Cookie') || '';
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);

  const crossSite = await handler(
    new Request('http://127.0.0.1:8088/api/reader/auth', {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:8088',
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ passcode: TEST_PASSCODE }),
    }),
    env,
    { clientIp: '10.0.0.21' },
  );
  assert.equal(crossSite.status, 403);
});

test('proxyAllowedPdf follows allowed redirects, blocks SSRF hops, caps size while streaming, and checks magic bytes', async () => {
  const { proxyAllowedPdf, resolvePaperByIdentifier } = await import('../shared/reader-server');
  const { parseLayoutAuditJson, parseTranslationJson } = await import('../shared/reader-validation');

  // Allowed relative redirect succeeds with manual redirect mode
  let hop = 0;
  const okRedirect = await proxyAllowedPdf('https://arxiv.org/pdf/1706.03762', async (_input, init) => {
    assert.equal(init?.redirect, 'manual');
    hop++;
    if (hop === 1) {
      return new Response(null, { status: 302, headers: { Location: '/pdf/1706.03762.pdf' } });
    }
    return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]), {
      status: 200,
      headers: { 'Content-Type': 'application/pdf' },
    });
  });
  assert.equal(okRedirect.status, 200);
  assert.equal(hop, 2);

  // Redirect to disallowed internal host returns 400
  const ssrfRedirect = await proxyAllowedPdf('https://arxiv.org/pdf/1706.03762.pdf', async () =>
    new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/latest/meta-data' } }),
  );
  assert.equal(ssrfRedirect.status, 400);

  // Too many redirects throws UpstreamError
  await assert.rejects(() =>
    proxyAllowedPdf('https://arxiv.org/pdf/1706.03762.pdf', async () =>
      new Response(null, { status: 302, headers: { Location: 'https://arxiv.org/pdf/loop.pdf' } }),
    ),
  );

  // Chunked stream exceeding 25 MB cancels immediately and returns 413
  let streamCancelled = false;
  const oversized = new ReadableStream<Uint8Array>({
    start(controller) {
      const first = new Uint8Array(1024 * 1024);
      first.set([0x25, 0x50, 0x44, 0x46, 0x2d], 0);
      for (let i = 0; i < 30; i++) {
        controller.enqueue(i === 0 ? first : new Uint8Array(1024 * 1024));
      }
      controller.close();
    },
    cancel() { streamCancelled = true; },
  });
  const tooLarge = await proxyAllowedPdf('https://arxiv.org/pdf/big.pdf', async () =>
    new Response(oversized, { status: 200, headers: { 'Content-Type': 'application/pdf' } }),
  );
  assert.equal(tooLarge.status, 413);
  assert.equal(streamCancelled, true);

  // Bad magic header rejects with UpstreamError
  await assert.rejects(() =>
    proxyAllowedPdf('https://arxiv.org/pdf/html.pdf', async () =>
      new Response('<html>not a pdf</html>', { status: 200, headers: { 'Content-Type': 'application/pdf' } }),
    ),
  );

  // Both DOI upstreams failing / returning invalid JSON -> UpstreamError (not NotFound)
  await assert.rejects(
    () => resolvePaperByIdentifier('10.1234/both-fail', async () => new Response('not-json', { status: 200 })),
    /UpstreamError/,
  );

  // Malformed percent encoding in DOI URL -> 400 Invalid error
  assert.throws(() => parsePaperIdentifier('https://doi.org/%ZZ'), /Invalid/);

  // parseLayoutAuditJson rejects prototype-pollution keys and unknown roles
  const audit = parseLayoutAuditJson(JSON.stringify({
    splits: [{ id: '__proto__', afterLine: 1, roles: ['heading2', 'body'] }, { id: 'p1-b1', afterLine: 1, roles: ['evil_role', 'body'] }],
    roles: { __proto__: 'body', constructor: 'title', 'p1-b0': 'author', 'p1-b2': 'script_tag' },
    order: ['constructor', 'p1-b0'],
  }));
  assert.equal(audit.splits.length, 0);
  assert.deepEqual(audit.roles, { 'p1-b0': 'author' });
  assert.deepEqual(audit.order, ['p1-b0']);

  // parseTranslationJson enforces expectedLength
  assert.throws(() => parseTranslationJson('{"translations":["one"]}', 2), /count mismatch/i);
  assert.deepEqual(parseTranslationJson('{"translations":["one","two"]}', 2), { translations: ['one', 'two'] });
});

test('reader resolve, pdf rate limits, and 128 KB AI body limit are enforced', async () => {
  const handler = createApiHandler({
    readerResolveRateLimit: { maxRequests: 1, windowMs: 60_000 },
    readerPdfRateLimit: { maxRequests: 1, windowMs: 60_000 },
    fetcher: async (input) => {
      const url = String(input);
      if (url.startsWith('https://export.arxiv.org/api/query')) {
        return new Response('<feed><entry><title>P</title><published>2020-01-01</published></entry></feed>', { status: 200 });
      }
      if (url.startsWith('https://arxiv.org/pdf/')) {
        return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]), { status: 200, headers: { 'Content-Type': 'application/pdf' } });
      }
      return Response.json({ choices: [{ message: { content: 'ok' } }] });
    },
  });
  const cookie = await unlockCookie(handler);
  const env = { DEEPSEEK_API_KEY: 'test-key', READER_ACCESS_PASSCODE: TEST_PASSCODE };

  assert.equal((await handler(new Request('https://temporalsync.online/api/reader/resolve?q=1706.03762', { headers: { Cookie: cookie } }), env, { clientIp: '10.1.0.1' })).status, 200);
  assert.equal((await handler(new Request('https://temporalsync.online/api/reader/resolve?q=1706.03762', { headers: { Cookie: cookie } }), env, { clientIp: '10.1.0.1' })).status, 429);

  assert.equal((await handler(new Request(`https://temporalsync.online/api/reader/pdf?url=${encodeURIComponent('https://arxiv.org/pdf/1706.03762.pdf')}`, { headers: { Cookie: cookie } }), env, { clientIp: '10.1.0.2' })).status, 200);
  assert.equal((await handler(new Request(`https://temporalsync.online/api/reader/pdf?url=${encodeURIComponent('https://arxiv.org/pdf/1706.03762.pdf')}`, { headers: { Cookie: cookie } }), env, { clientIp: '10.1.0.2' })).status, 429);

  // /api/reader/ai allows >32 KB (up to 128 KB) and rejects >128 KB with 413
  const mediumPayload = JSON.stringify({ mode: 'translate', paperTitle: 'T', paragraphs: ['a'.repeat(40 * 1024)] });
  assert.equal((await handler(new Request('https://temporalsync.online/api/reader/ai', {
    method: 'POST',
    headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
    body: mediumPayload,
  }), env, { clientIp: '10.1.0.3' })).status, 502); // Passed 128 KB cap & validation; mock returns non-JSON for translate

  const hugePayload = JSON.stringify({ mode: 'chat', paperTitle: 'T', question: 'a'.repeat(130 * 1024) });
  assert.equal((await handler(new Request('https://temporalsync.online/api/reader/ai', {
    method: 'POST',
    headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
    body: hugePayload,
  }), env, { clientIp: '10.1.0.4' })).status, 413);

  // Validation error -> 400 (not 502)
  assert.equal((await handler(new Request('https://temporalsync.online/api/reader/ai', {
    method: 'POST',
    headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ mode: 'invalid-mode' }),
  }), env, { clientIp: '10.1.0.5' })).status, 400);
});

test('proxyAllowedPdf handles upstream response body without getReader while enforcing PDF magic', async () => {
  const validPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const fakeValidResponse = {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/pdf' }),
    body: {},
    arrayBuffer: async () => validPdfBytes.buffer.slice(0),
  } as unknown as Response;

  const okRes = await proxyAllowedPdf('https://arxiv.org/pdf/1706.03762.pdf', async () => fakeValidResponse);
  assert.equal(okRes.status, 200);
  assert.deepEqual(new Uint8Array(await okRes.arrayBuffer()), validPdfBytes);

  const badBytes = new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e]);
  const fakeBadResponse = {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/pdf' }),
    body: {},
    arrayBuffer: async () => badBytes.buffer.slice(0),
  } as unknown as Response;

  await assert.rejects(
    () => proxyAllowedPdf('https://arxiv.org/pdf/1706.03762.pdf', async () => fakeBadResponse),
    /UpstreamError/,
  );

  // AsyncIterable body without getReader
  const asyncBody = {
    async *[Symbol.asyncIterator]() {
      yield validPdfBytes.subarray(0, 3);
      yield validPdfBytes.subarray(3);
    },
  };
  const fakeAsyncResponse = {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/pdf' }),
    body: asyncBody,
  } as unknown as Response;

  const asyncRes = await proxyAllowedPdf('https://arxiv.org/pdf/1706.03762.pdf', async () => fakeAsyncResponse);
  assert.equal(asyncRes.status, 200);
  assert.deepEqual(new Uint8Array(await asyncRes.arrayBuffer()), validPdfBytes);
});
