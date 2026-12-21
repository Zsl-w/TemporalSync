import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import {
  BLOG_ADMIN_SESSION_COOKIE,
  BLOG_ADMIN_SESSION_TTL_MS,
  buildBlogAdminSessionCookie,
  buildClearBlogAdminSessionCookie,
  createBlogAdminSessionToken,
  verifyBlogAdminPasscode,
  verifyBlogAdminSessionCookie,
} from '../shared/blog-auth';
import { createReaderSessionToken } from '../shared/reader-auth';
import { detectImageTypeFromMagicBytes } from '../shared/blog-store';
import { parseStoredPosts } from '../src/lib/blogPosts';

test('blog admin passcode and HMAC cookie enforce tamper, expiry and domain isolation', async () => {
  const passcode = 'correct-horse-battery-staple';
  const now = 1_700_000_000_000;

  assert.equal(await verifyBlogAdminPasscode(passcode, passcode), true);
  assert.equal(await verifyBlogAdminPasscode('wrong-pass', passcode), false);
  assert.equal(await verifyBlogAdminPasscode('', passcode), false);
  assert.equal(await verifyBlogAdminPasscode(passcode, '   '), false);

  const token = await createBlogAdminSessionToken(passcode, now);
  const cookie = `${BLOG_ADMIN_SESSION_COOKIE}=${token}`;
  assert.equal(await verifyBlogAdminSessionCookie(cookie, passcode, now + 1000), true);
  assert.equal(await verifyBlogAdminSessionCookie(cookie, 'other-passcode', now + 1000), false);
  assert.equal(await verifyBlogAdminSessionCookie(cookie, passcode, now + BLOG_ADMIN_SESSION_TTL_MS + 1), false);

  // Tampered payload or signature must fail
  const [issued, expires, sig] = token.split('.');
  assert.equal(await verifyBlogAdminSessionCookie(`${BLOG_ADMIN_SESSION_COOKIE}=${issued}.${Number(expires) + 1000}.${sig}`, passcode, now), false);
  const flippedSig = `${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`;
  assert.equal(await verifyBlogAdminSessionCookie(`${BLOG_ADMIN_SESSION_COOKIE}=${issued}.${expires}.${flippedSig}`, passcode, now), false);

  // Reader session token with identical passcode must NOT pass blog admin verification
  const readerToken = await createReaderSessionToken(passcode, now);
  assert.equal(await verifyBlogAdminSessionCookie(`${BLOG_ADMIN_SESSION_COOKIE}=${readerToken}`, passcode, now + 1000), false);

  assert.match(buildBlogAdminSessionCookie(token, true), /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  assert.doesNotMatch(buildBlogAdminSessionCookie(token, false), /; Secure$/);
  assert.match(buildClearBlogAdminSessionCookie(true), /Max-Age=0; Secure$/);
});

test('image magic-byte detection accepts allowed raster formats and rejects SVG/HTML/spoofed bytes', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
  const webp = new Uint8Array([...Buffer.from('RIFF'), 0x24, 0, 0, 0, ...Buffer.from('WEBP'), ...Buffer.from('VP8 ')]);
  const gif87 = new Uint8Array(Buffer.from('GIF87a\x01\x00\x01\x00'));
  const gif89 = new Uint8Array(Buffer.from('GIF89a\x01\x00\x01\x00'));
  const avif = new Uint8Array([0, 0, 0, 0x18, ...Buffer.from('ftyp'), ...Buffer.from('avif'), 0, 0, 0, 0, ...Buffer.from('mif1')]);
  const mif1 = new Uint8Array([0, 0, 0, 0x18, ...Buffer.from('ftyp'), ...Buffer.from('mif1'), 0, 0, 0, 0, ...Buffer.from('avif')]);

  assert.deepEqual(detectImageTypeFromMagicBytes(png), { contentType: 'image/png', ext: 'png' });
  assert.deepEqual(detectImageTypeFromMagicBytes(jpeg), { contentType: 'image/jpeg', ext: 'jpg' });
  assert.deepEqual(detectImageTypeFromMagicBytes(webp), { contentType: 'image/webp', ext: 'webp' });
  assert.deepEqual(detectImageTypeFromMagicBytes(gif87), { contentType: 'image/gif', ext: 'gif' });
  assert.deepEqual(detectImageTypeFromMagicBytes(gif89), { contentType: 'image/gif', ext: 'gif' });
  assert.deepEqual(detectImageTypeFromMagicBytes(avif), { contentType: 'image/avif', ext: 'avif' });
  assert.deepEqual(detectImageTypeFromMagicBytes(mif1), { contentType: 'image/avif', ext: 'avif' });

  const svg = new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
  const html = new Uint8Array(Buffer.from('<!doctype html><html><body>hi</body></html>'));
  const fakeMp4 = new Uint8Array([0, 0, 0, 0x14, ...Buffer.from('ftyp'), ...Buffer.from('isom'), 0, 0, 0, 0, ...Buffer.from('mp41')]);
  assert.equal(detectImageTypeFromMagicBytes(svg), null);
  assert.equal(detectImageTypeFromMagicBytes(html), null);
  assert.equal(detectImageTypeFromMagicBytes(fakeMp4), null);
  assert.equal(detectImageTypeFromMagicBytes(new Uint8Array([0x89, 0x50])), null);
  assert.equal(detectImageTypeFromMagicBytes(new Uint8Array()), null);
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

test('SESSION_SECRET derives distinct HMAC session keys for blog and reader cookies', async () => {
  const { createReaderSessionToken, verifyReaderSessionCookie, READER_SESSION_COOKIE } = await import('../shared/reader-auth');
  const passcode = 'short-pass';
  const secret = 'high-entropy-session-secret-0123456789abcdef';
  const now = 1_700_000_000_000;

  const blogToken = await createBlogAdminSessionToken(passcode, now, secret);
  assert.equal(await verifyBlogAdminSessionCookie(`${BLOG_ADMIN_SESSION_COOKIE}=${blogToken}`, passcode, now + 100, secret), true);
  assert.equal(await verifyBlogAdminSessionCookie(`${BLOG_ADMIN_SESSION_COOKIE}=${blogToken}`, passcode, now + 100, 'wrong-secret'), false);
  assert.equal(await verifyBlogAdminSessionCookie(`${BLOG_ADMIN_SESSION_COOKIE}=${blogToken}`, passcode, now + 100), false);

  const readerToken = await createReaderSessionToken(passcode, now, secret);
  assert.equal(await verifyReaderSessionCookie(`${READER_SESSION_COOKIE}=${readerToken}`, passcode, now + 100, secret), true);
  assert.equal(await verifyReaderSessionCookie(`${READER_SESSION_COOKIE}=${readerToken}`, passcode, now + 100, 'wrong-secret'), false);
  assert.equal(await verifyReaderSessionCookie(`${READER_SESSION_COOKIE}=${readerToken}`, passcode, now + 100), false);
});

test('strict CSP removes unsafe-inline from script-src and index.html uses external theme-init.js', async () => {
  const root = new URL('../', import.meta.url);
  const edgeone = JSON.parse(await readFile(new URL('edgeone.json', root), 'utf8')) as {
    headers: { source: string; headers: { key: string; value: string }[] }[];
    caches: { source: string; cacheTtl: number }[];
  };
  const globalCsp = edgeone.headers.find((h) => h.source === '/*')?.headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
  assert.match(globalCsp, /script-src 'self';/);
  assert.doesNotMatch(globalCsp, /script-src[^;]*unsafe-inline/);
  assert.equal(edgeone.headers.find((h) => h.source === '/assets/*')?.headers.find((h) => h.key === 'Cache-Control')?.value, 'public, max-age=31536000, immutable');
  assert.equal(edgeone.caches.find((c) => c.source === '/api/neuro-feed')?.cacheTtl, 300);
  assert.equal(edgeone.caches.find((c) => c.source === '/api/ai-news')?.cacheTtl, 60);

  const serverSource = await readFile(new URL('server.ts', root), 'utf8');
  assert.match(serverSource, /script-src 'self';/);
  assert.doesNotMatch(serverSource, /script-src[^;]*unsafe-inline/);
  assert.match(serverSource, /await import\('vite'\)/);

  const html = await readFile(new URL('index.html', root), 'utf8');
  assert.match(html, /<script src="\/theme-init\.js"><\/script>/);
  assert.doesNotMatch(html, /avatar\.webp/);
  assert.match(html, /property="og:image" content="https:\/\/temporalsync\.online\/logo-mark\.png"/);
  assert.match(html, /name="twitter:image" content="https:\/\/temporalsync\.online\/logo-mark\.png"/);
  const inlineScript = html.match(/<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.equal(inlineScript, null, 'index.html must not contain inline scripts');
});
