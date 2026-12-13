import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFrontmatter, parseMarkdownFile } from '../src/lib/frontmatter';
import { extractSafeCoverUrl, formatDate, getReadTime, markdownToPlainText, renderSafeMarkdown } from '../src/lib/markdown';

test('parses the supported frontmatter subset', () => {
  const result = parseFrontmatter(`---
title: "A quoted title"
published: true
priority: 2
tags: [AI, "medical data"]
---
# Body`);

  assert.deepEqual(result.data, {
    title: 'A quoted title',
    published: true,
    priority: 2,
    tags: ['AI', 'medical data'],
  });
  assert.equal(result.content, '# Body');
});

test('preserves malformed frontmatter and falls back to filename metadata', () => {
  const raw = '---\ntitle: Unclosed\n# Body';
  assert.deepEqual(parseFrontmatter(raw), { data: {}, content: raw });

  const parsed = parseMarkdownFile('fallback.md', 'Plain body content');
  assert.equal(parsed.title, 'fallback');
  assert.equal(parsed.summary, 'Plain body content');
});

test('uses heading, description and comma-separated keywords fallbacks', () => {
  const parsed = parseMarkdownFile('ignored.md', `---
description: Summary
keywords: AI, Medicine
---
# Heading
Content`);

  assert.equal(parsed.title, 'Heading');
  assert.equal(parsed.summary, 'Summary');
  assert.deepEqual(parsed.tags, ['AI', 'Medicine']);
  assert.equal(parsed.content, 'Content');
});

test('strips a UTF-8 BOM with or without frontmatter', () => {
  assert.deepEqual(parseFrontmatter('\uFEFF---\r\ntitle: Hello\r\n---\r\nBody'), {
    data: { title: 'Hello' }, content: 'Body',
  });
  assert.deepEqual(parseFrontmatter('\uFEFFBody'), { data: {}, content: 'Body' });
  assert.equal(parseFrontmatter('\uFEFF---\ntitle: Unclosed').content, '---\ntitle: Unclosed');
});

test('accepts closing fences at EOF and with trailing whitespace', () => {
  for (const ending of ['---', '---   ', '---\n', '---   \n']) {
    assert.deepEqual(parseFrontmatter(`---\ntitle: Hello\n${ending}`), {
      data: { title: 'Hello' }, content: '',
    });
  }
  assert.equal(parseFrontmatter('---\ntitle: Hello\n---   \nBody').content, 'Body');
  assert.deepEqual(parseFrontmatter('---\n---'), { data: {}, content: '' });
});

test('parses multi-line lists alongside comments, blank lines and scalar values', () => {
  const raw = `---
# Metadata
title: 'Hello: world'
tags:
  - AI

  # Keep collecting items
  - "medical data"
- 'neuro-imaging'
published: false
priority: -2.5
keywords: [AI, "medical data"]
---
Body`;
  assert.deepEqual(parseFrontmatter(raw).data, {
    title: 'Hello: world', tags: ['AI', 'medical data', 'neuro-imaging'],
    published: false, priority: -2.5, keywords: ['AI', 'medical data'],
  });
  assert.deepEqual(parseMarkdownFile('test.md', raw).tags, ['AI', 'medical data', 'neuro-imaging']);
});

test('excerpts preserve punctuation and remove image and link destinations', () => {
  const parsed = parseMarkdownFile('test.md', `# Title
![cover](https://example.com/img.png)
## **GPT-4 (2024)**
> A *state-of-the-art* [paper](https://example.com/paper).
- Read \`code\` and ~~old~~ text.`);
  assert.equal(parsed.summary, 'GPT-4 (2024) A state-of-the-art paper. Read code and old text.');
  assert.doesNotMatch(parsed.summary, /https?:|img\.png/);
  assert.equal(parseMarkdownFile('test.md', 'x'.repeat(121)).summary, 'x'.repeat(120) + '...');
});

test('plain text removes frontmatter and formatting while preserving readable paragraphs and lists', () => {
  const source = `\uFEFF---
title: Hidden
---
# **GPT-4 (2024)**

> A _state-of-the-art_ [paper](https://example.com/paper).

![cover](https://example.com/img.png)

- First **item**
- Second ~~item~~ with \`code\`

3. Third
4. Fourth`;
  assert.equal(markdownToPlainText(source), 'GPT-4 (2024)\n\nA state-of-the-art paper.\n\n• First item\n• Second item with code\n\n3. Third\n4. Fourth');
  assert.equal(markdownToPlainText(''), '');
  assert.equal(markdownToPlainText('Before\n\n\n\nAfter'), 'Before\n\nAfter');
  assert.equal(markdownToPlainText('Body\n---\ntitle: Keep'), 'Body\n\ntitle: Keep');
});

test('plain text keeps fenced code bodies intact and resolves reference links', () => {
  assert.equal(markdownToPlainText('```ts\nconst model = "GPT-4";\n// **literal**\n```'),
    'const model = "GPT-4";\n// **literal**');
  assert.equal(markdownToPlainText('[paper][ref]\n\n![cover][image]\n\n[ref]: https://example.com/paper\n[image]: https://example.com/image.png'), 'paper');
});

test('cover extraction supports Markdown and HTML and returns the first image', () => {
  assert.equal(extractSafeCoverUrl('![cover](https://example.com/img.png)'), 'https://example.com/img.png');
  assert.equal(extractSafeCoverUrl('<IMG alt="cover" src=\'/img.png\'>'), '/img.png');
  assert.equal(extractSafeCoverUrl('<img src=http://example.com/img.png>'), 'http://example.com/img.png');
  assert.equal(extractSafeCoverUrl('<img src="/first.png"> ![second](/second.png)'), '/first.png');
  assert.equal(extractSafeCoverUrl('No image'), null);
});

test('cover extraction rejects unsafe and protocol-relative URLs', () => {
  for (const url of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'vbscript:run', '//evil.example/img', '/\\evil.example/img', 'ftp://example.com/img', 'relative.png', 'https://example.com/\nimg']) {
    assert.equal(extractSafeCoverUrl(`<img src="${url}">`), null, url);
  }
  assert.equal(extractSafeCoverUrl('![bad](javascript:alert) ![good](/safe.png)'), null);
  assert.equal(extractSafeCoverUrl('<img data-src="/not-a-source.png">'), null);
});

test('dates format both locales and preserve invalid input', () => {
  assert.equal(formatDate('2024-05-06T12:00:00'), '2024年5月6日');
  assert.equal(formatDate('2024-05-06T12:00:00', 'en'), 'MAY 6, 2024');
  assert.equal(formatDate('not-a-date'), 'not-a-date');
  assert.equal(formatDate(''), '');
});

test('read time counts words and CJK characters with a minimum of one minute', () => {
  assert.equal(getReadTime(''), '1 分钟阅读');
  assert.equal(getReadTime('   ', false), '1 min read');
  assert.equal(getReadTime('word '.repeat(201), false), '2 min read');
  assert.equal(getReadTime('中'.repeat(401)), '2 分钟阅读');
  assert.equal(getReadTime('word '.repeat(100) + '中'.repeat(200)), '1 分钟阅读');
  assert.equal(getReadTime('word '.repeat(100) + '中'.repeat(201)), '2 分钟阅读');
  for (const value of [null, undefined, 42, Number.NaN]) {
    assert.equal(Reflect.apply(getReadTime, undefined, [value]), '1 分钟阅读');
  }
});

test('safe rendering fails closed in Node without a DOM-backed sanitizer', () => {
  assert.equal(renderSafeMarkdown(''), '');
  assert.equal(renderSafeMarkdown('[unsafe](javascript:alert) <img src="data:image/png;base64,AAAA">'), '');
  assert.equal(renderSafeMarkdown('![cover](/cover.png)\n\n```ts\n\nconst x = 1;\n```', {
    stripFirstImage: true, cleanCodeFences: true, breaks: true,
  }), '');
});
