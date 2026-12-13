import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { hasAdminRole } from '../src/lib/auth';
import { parseStoredPosts } from '../src/lib/blogPosts';

test('accepts only the server-controlled admin role', () => {
  assert.equal(hasAdminRole({ app_metadata: { role: 'admin' } }), true);
  assert.equal(hasAdminRole({ app_metadata: { role: 'editor' } }), false);
  assert.equal(hasAdminRole({ app_metadata: {}, user_metadata: { role: 'admin' } } as never), false);
  assert.equal(hasAdminRole(null), false);
});

test('all Markdown rendering boundaries retain DOMPurify sanitation', async () => {
  const root = new URL('../src/', import.meta.url);
  const files = await readdir(root, { recursive: true });
  const sanitizeCall = /DOMPurify\.sanitize\(/;
  const safeMarkdownImport = /import\s*\{[^}]*\brenderSafeMarkdown\b[^}]*\}\s*from\s*['"][^'"]*lib\/markdown['"]/;
  let found = 0;
  let checkedMarkdownHelper = false;
  const unsanitized: string[] = [];
  for (const file of files.filter((name) => /\.(?:ts|tsx|js|jsx)$/.test(name))) {
    const source = await readFile(new URL(file, root), 'utf8');
    if (!source.includes('dangerouslySetInnerHTML')) continue;
    found += 1;
    const importsSafeMarkdown = safeMarkdownImport.test(source);
    if (importsSafeMarkdown && !checkedMarkdownHelper) {
      const helper = await readFile(new URL('lib/markdown.ts', root), 'utf8');
      assert.match(helper, sanitizeCall, 'src/lib/markdown.ts must call DOMPurify.sanitize(');
      checkedMarkdownHelper = true;
    }
    const callsSafeMarkdown = importsSafeMarkdown && /\brenderSafeMarkdown\(/.test(source);
    if (!sanitizeCall.test(source) && !callsSafeMarkdown) unsanitized.push(file);
  }
  assert.ok(found > 0, 'Must inspect at least one HTML rendering boundary');
  assert.deepEqual(unsanitized, [], 'Every HTML rendering file must call DOMPurify.sanitize or import and call renderSafeMarkdown');
});

test('rejects malformed local blog storage at the browser trust boundary', () => {
  assert.deepEqual(parseStoredPosts('{invalid'), []);
  assert.deepEqual(parseStoredPosts(JSON.stringify([{ title: 'Missing id' }, null])), []);
  assert.equal(parseStoredPosts(JSON.stringify([{ id: '1', title: 'Valid' }]))[0]?.title, 'Valid');
});
