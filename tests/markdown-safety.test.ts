import assert from 'node:assert/strict';
import test from 'node:test';
import DOMPurify from 'dompurify';
import {
  SAFE_MARKDOWN_DOMPURIFY_CONFIG,
  SAFE_MARKDOWN_FORBID_ATTR,
  SAFE_MARKDOWN_FORBID_TAGS,
  extractSafeCoverUrl,
  renderSafeMarkdown,
} from '../src/lib/markdown';

interface StubNode {
  tagName: string;
  attributes: Map<string, string>;
  textContent: string;
  children: StubNode[];
  parentElement: StubNode | null;
  removed: boolean;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  remove(): void;
}

function createStubNode(tagName: string, attrs: Record<string, string> = {}, textContent = ''): StubNode {
  const attributes = new Map<string, string>(Object.entries(attrs));
  const node: StubNode = {
    tagName: tagName.toUpperCase(),
    attributes,
    textContent,
    children: [],
    parentElement: null,
    removed: false,
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attributes.set(name, value); },
    removeAttribute: (name: string) => { attributes.delete(name); },
    remove() {
      this.removed = true;
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
        this.parentElement = null;
      }
    },
  };
  return node;
}

function parseStubFragment(html: string): {
  fragment: DocumentFragment;
  allNodes: StubNode[];
  getSerialized: () => string;
} {
  const allNodes: StubNode[] = [];
  const pMatches = [...html.matchAll(/<p>([\s\S]*?)<\/p>/gi)];
  const topNodes: StubNode[] = [];

  for (const match of pMatches) {
    const pNode = createStubNode('p');
    const inner = match[1];
    const imgMatch = inner.match(/<img\b[^>]*src="([^"]*)"[^>]*>/i);
    if (imgMatch) {
      const imgNode = createStubNode('img', { src: imgMatch[1].replace(/&amp;/g, '&') });
      imgNode.parentElement = pNode;
      pNode.children.push(imgNode);
      allNodes.push(imgNode);
    }
    const textOnly = inner.replace(/<[^>]+>/g, '').trim();
    if (textOnly) pNode.textContent = textOnly;
    allNodes.push(pNode);
    topNodes.push(pNode);
  }

  // Handle code blocks preserved by marked
  const preMatches = [...html.matchAll(/<pre><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi)];
  for (const match of preMatches) {
    const preNode = createStubNode('pre', {}, match[1]);
    allNodes.push(preNode);
    topNodes.push(preNode);
  }

  const fragment = {
    querySelector: (selector: string) => {
      if (selector === 'img') {
        return allNodes.find((node) => !node.removed && node.tagName === 'IMG') ?? null;
      }
      return null;
    },
    querySelectorAll: (selector: string) => {
      if (selector === 'a') {
        return allNodes.filter((node) => !node.removed && node.tagName === 'A');
      }
      if (selector === '[href], [src], [xlink\\:href]') {
        return allNodes.filter(
          (node) => !node.removed && (node.attributes.has('href') || node.attributes.has('src')),
        );
      }
      return [];
    },
    ownerDocument: {
      createElement: () => {
        let innerHTML = '';
        return {
          append: () => {
            innerHTML = topNodes
              .filter((node) => !node.removed)
              .map((node) => {
                if (node.tagName === 'PRE') return `<pre><code>${node.textContent}</code></pre>`;
                const imgs = node.children
                  .filter((child) => !child.removed && child.tagName === 'IMG')
                  .map((child) => `<img src="${child.getAttribute('src') ?? ''}">`)
                  .join('');
                return `<p>${imgs}${node.textContent}</p>`;
              })
              .join('');
          },
          get innerHTML() {
            return innerHTML;
          },
        };
      },
    },
  } as unknown as DocumentFragment;

  return {
    fragment,
    allNodes,
    getSerialized: () => topNodes.filter((node) => !node.removed).map((node) => node.tagName).join(','),
  };
}

test('DOMPurify config forbids style tags, form controls, and inline style attributes', () => {
  assert.deepEqual(SAFE_MARKDOWN_DOMPURIFY_CONFIG.USE_PROFILES, { html: true });
  assert.equal(SAFE_MARKDOWN_DOMPURIFY_CONFIG.RETURN_DOM_FRAGMENT, true);
  assert.deepEqual(SAFE_MARKDOWN_DOMPURIFY_CONFIG.ADD_ATTR, ['target']);

  const expectedForbiddenTags = [
    'style',
    'form',
    'input',
    'button',
    'textarea',
    'select',
    'option',
    'optgroup',
    'fieldset',
  ] as const;

  for (const tag of expectedForbiddenTags) {
    assert.ok(
      SAFE_MARKDOWN_FORBID_TAGS.includes(tag),
      `Expected FORBID_TAGS to include "${tag}"`,
    );
    assert.ok(SAFE_MARKDOWN_DOMPURIFY_CONFIG.FORBID_TAGS.includes(tag));
  }

  assert.deepEqual(SAFE_MARKDOWN_FORBID_ATTR, ['style']);
  assert.deepEqual(SAFE_MARKDOWN_DOMPURIFY_CONFIG.FORBID_ATTR, ['style']);
});

test('cover extraction skips fenced code blocks, inline codespans, and HTML code/comments', () => {
  const fenced = [
    '```markdown',
    '![fake cover](https://example.com/in-code.png)',
    '```',
    '',
    'Here is inline `![inline fake](https://example.com/inline.png)` and `<img src="https://example.com/inline-html.png">`.',
    '',
    '<!-- <img src="https://example.com/comment.png"> -->',
    '',
    '<pre><code><img src="https://example.com/pre-code.png"></code></pre>',
    '',
    '![real cover](https://example.com/real.png)',
  ].join('\n');

  assert.equal(extractSafeCoverUrl(fenced), 'https://example.com/real.png');

  const codeOnly = [
    '```html',
    '<img src="https://example.com/fake.png">',
    '```',
    '',
    'Just text with `![also fake](/fake.png)`.',
  ].join('\n');

  assert.equal(extractSafeCoverUrl(codeOnly), null);
});

test('cover extraction handles titles, balanced parentheses, and linked images', () => {
  assert.equal(
    extractSafeCoverUrl('![diagram](https://example.com/arch.png "System Diagram")'),
    'https://example.com/arch.png',
  );
  assert.equal(
    extractSafeCoverUrl('![wiki](https://en.wikipedia.org/wiki/Brain_(anatomy) \'Title\')'),
    'https://en.wikipedia.org/wiki/Brain_(anatomy)',
  );
  assert.equal(
    extractSafeCoverUrl('[![linked](https://example.com/thumb.webp)](https://example.com/post)'),
    'https://example.com/thumb.webp',
  );
  assert.equal(
    extractSafeCoverUrl('![angle](<https://example.com/img(1).png> "Quoted Title")'),
    'https://example.com/img(1).png',
  );
  assert.equal(
    extractSafeCoverUrl('---\ntitle: Frontmatter\n---\n\n![cover](/assets/cover.png)'),
    '/assets/cover.png',
  );
});

test('cover extraction rejects unsafe schemes even when followed by a valid image', () => {
  assert.equal(
    extractSafeCoverUrl('![bad](javascript:alert(1)) ![good](https://example.com/ok.png)'),
    null,
  );
  assert.equal(
    extractSafeCoverUrl('<style>body{background:url(x)}</style>\n<img src="https://example.com/after-style.png">'),
    'https://example.com/after-style.png',
  );
});

test('renderSafeMarkdown passes hardened config and strips only the promoted matching cover in the DOM fragment', () => {
  const originalSanitize = DOMPurify.sanitize;
  const originalIsSupported = DOMPurify.isSupported;
  let capturedConfig: unknown = null;

  try {
    Object.defineProperty(DOMPurify, 'isSupported', { value: true, configurable: true });
    Object.defineProperty(DOMPurify, 'sanitize', {
      configurable: true,
      value: (html: string, config: unknown) => {
        capturedConfig = config;
        return parseStubFragment(html).fragment;
      },
    });

    const mdWithCodeAndCover = [
      '```md',
      '![code-example](https://example.com/code.png)',
      '```',
      '',
      '![cover](https://example.com/cover.png "Hero")',
      '',
      '![body](https://example.com/body.png)',
    ].join('\n');

    const stripped = renderSafeMarkdown(mdWithCodeAndCover, {
      stripFirstImage: true,
      stripCoverUrl: 'https://example.com/cover.png',
    });

    assert.deepEqual(capturedConfig, SAFE_MARKDOWN_DOMPURIFY_CONFIG);
    assert.ok(stripped.includes('![code-example](https://example.com/code.png)'), 'code block example must remain intact');
    assert.ok(!stripped.includes('https://example.com/cover.png'), 'promoted cover must be stripped from body');
    assert.ok(stripped.includes('https://example.com/body.png'), 'second body image must be preserved');

    // When stripFirstImage is false (unpromoted), body image must NOT be deleted.
    const unstripped = renderSafeMarkdown('![body](https://example.com/body.png)', {
      stripFirstImage: false,
      stripCoverUrl: null,
    });
    assert.ok(unstripped.includes('https://example.com/body.png'));

    // When explicit coverUrl does NOT match the first body image, keep the body image.
    const customCover = renderSafeMarkdown('![body](https://example.com/body.png)', {
      stripFirstImage: true,
      stripCoverUrl: 'https://example.com/custom-cover.png',
    });
    assert.ok(customCover.includes('https://example.com/body.png'));
  } finally {
    Object.defineProperty(DOMPurify, 'isSupported', { value: originalIsSupported, configurable: true });
    Object.defineProperty(DOMPurify, 'sanitize', { value: originalSanitize, configurable: true });
  }
});
