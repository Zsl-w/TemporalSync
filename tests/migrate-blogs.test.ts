import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInMemoryBlogStore, createLocalFileBlogStore } from '../shared/blog-store';
import {
  extractExternalImageUrls,
  parseCliArgs,
  rewriteImageUrls,
  runBlogMigration,
} from '../scripts/migrate-blogs';

// Minimal valid 1x1 PNG bytes.
const VALID_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

test('parseCliArgs returns defaults and parses all supported flags', () => {
  assert.deepEqual(parseCliArgs([]), {
    dryRun: false,
    target: 'blob',
    storeName: 'blogs',
    projectId: undefined,
    token: undefined,
    localDir: undefined,
    migrateImages: false,
  });

  const parsed = parseCliArgs(
    [
      '--dry-run',
      '--target=local',
      '--store=custom-blogs',
      '--project-id=proj_123',
      '--token=tok_456',
      '--dir=.custom-local',
      '--from-file=backup.json',
      '--backup=out.json',
      '--migrate-images',
    ],
  );

  assert.deepEqual(parsed, {
    dryRun: true,
    target: 'local',
    storeName: 'custom-blogs',
    projectId: 'proj_123',
    token: 'tok_456',
    localDir: '.custom-local',
    fromFile: 'backup.json',
    backupPath: 'out.json',
    migrateImages: true,
  });

  assert.throws(() => parseCliArgs(['--target=s3']), /Invalid --target/);
  assert.throws(() => parseCliArgs(['--unknown']), /Unknown CLI flag/);
});

test('parseCliArgs respects env fallbacks when CLI flags are omitted', () => {
  const parsed = parseCliArgs([], {
    BLOG_BLOB_STORE: 'env-blogs',
    EDGEONE_PROJECT_ID: 'env-proj',
    EDGEONE_API_TOKEN: 'env-tok',
    LOCAL_BLOG_STORE_DIR: '/tmp/blogs',
  });
  assert.equal(parsed.storeName, 'env-blogs');
  assert.equal(parsed.projectId, 'env-proj');
  assert.equal(parsed.token, 'env-tok');
  assert.equal(parsed.localDir, '/tmp/blogs');
});

test('extractExternalImageUrls extracts unique http/https image URLs from Markdown and HTML', () => {
  const md = [
    '![cover](https://cdn.example.com/a.png)',
    '![dup](https://cdn.example.com/a.png "Duplicate")',
    '![http-img](http://cdn.example.com/b.jpg)',
    '![local](/local/image.png)',
    '![data](data:image/png;base64,AAAA)',
    '[plain link](https://cdn.example.com/not-an-image.png)',
    '<img alt="html" src="https://cdn.example.com/c.webp" />',
    "<img src='https://cdn.example.com/d.gif'>",
    '<img data-src="https://cdn.example.com/ignored.png">',
  ].join('\n');

  assert.deepEqual(extractExternalImageUrls(md), [
    'https://cdn.example.com/a.png',
    'http://cdn.example.com/b.jpg',
    'https://cdn.example.com/c.webp',
    'https://cdn.example.com/d.gif',
  ]);
});

test('rewriteImageUrls only rewrites exact matches inside image syntax', () => {
  const targetUrl = 'https://cdn.example.com/cover.png';
  const mappedUrl = '/api/blogs/media/0123456789abcdef.png';
  const urlMap = new Map<string, string>([[targetUrl, mappedUrl]]);

  const input = [
    `![Cover (v2)](${targetUrl} "Title")`,
    `<img alt="hero" src="${targetUrl}">`,
    `Reference link: [view](${targetUrl})`,
    `Plain text: ${targetUrl}`,
  ].join('\n');

  const expected = [
    `![Cover (v2)](${mappedUrl} "Title")`,
    `<img alt="hero" src="${mappedUrl}">`,
    `Reference link: [view](${targetUrl})`,
    `Plain text: ${targetUrl}`,
  ].join('\n');

  assert.equal(rewriteImageUrls(input, urlMap), expected);
});

test('runBlogMigration normalizes posts, migrates valid images, preserves failures, and is idempotent', async () => {
  const store = createInMemoryBlogStore();
  const goodUrl = 'https://cdn.example.com/good.png';
  const badUrl = 'https://cdn.example.com/broken.png';
  const logs: string[] = [];

  const mockFetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url === goodUrl) {
      return new Response(VALID_PNG_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    return new Response('not found', { status: 404 });
  };

  const posts = [
    {
      id: 'post-one',
      title: 'First Post',
      summary: 'Summary one',
      tags: ['AI', 'Edge'],
      content: `![good](${goodUrl})\n\nBody text.\n\n<img src="${badUrl}" alt="bad">`,
      coverUrl: goodUrl,
      userId: 'u1',
      userName: 'Alice',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    },
    {
      id: 'admin',
      title: 'Reserved ID should skip',
      content: 'skip me',
    },
  ];

  // Dry run writes nothing.
  const dryResult = await runBlogMigration({
    posts,
    targetStore: store,
    dryRun: true,
    migrateImages: true,
    fetcher: mockFetcher,
    onLog: (msg) => logs.push(msg),
  });
  assert.equal(dryResult.dryRun, true);
  assert.equal(dryResult.migratedPosts, 1);
  assert.equal(dryResult.skippedPosts, 1);
  assert.equal(dryResult.imagesFound, 2);
  assert.equal(dryResult.imagesUploaded, 0);
  assert.deepEqual(await store.listSummaries(), []);

  // First real run uploads image once and rewrites URLs.
  const firstRun = await runBlogMigration({
    posts,
    targetStore: store,
    migrateImages: true,
    fetcher: mockFetcher,
    onLog: (msg) => logs.push(msg),
  });
  assert.equal(firstRun.migratedPosts, 1);
  assert.equal(firstRun.skippedPosts, 1);
  assert.equal(firstRun.imagesFound, 2);
  assert.equal(firstRun.imagesUploaded, 1);
  assert.equal(firstRun.imagesReused, 0);
  assert.equal(firstRun.imagesFailed, 1);

  const saved = await store.getPost('post-one');
  assert.ok(saved);
  assert.match(saved.coverUrl ?? '', /^\/api\/blogs\/media\/[0-9a-f]{16}\.png$/);
  assert.ok(saved.content.includes(`![good](${saved.coverUrl})`));
  assert.ok(saved.content.includes(`<img src="${badUrl}" alt="bad">`));
  assert.equal(saved.readTime, '1 min read');

  const mediaKey = (saved.coverUrl ?? '').replace('/api/blogs/media/', '');
  const storedMedia = await store.getMedia(mediaKey);
  assert.ok(storedMedia);
  assert.equal(storedMedia.contentType, 'image/png');
  assert.deepEqual(storedMedia.bytes, VALID_PNG_BYTES);

  // Second run reuses already-uploaded media (idempotent).
  const secondRun = await runBlogMigration({
    posts,
    targetStore: store,
    migrateImages: true,
    fetcher: mockFetcher,
  });
  assert.equal(secondRun.imagesUploaded, 0);
  assert.equal(secondRun.imagesReused, 1);
  assert.equal(secondRun.imagesFailed, 1);
});

test('runBlogMigration writes posts and media cleanly into createLocalFileBlogStore', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ts-migrate-test-'));
  try {
    const store = createLocalFileBlogStore(tempDir);
    const imgUrl = 'https://cdn.example.com/local-test.png';
    const mockFetcher: typeof fetch = async () =>
      new Response(VALID_PNG_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });

    const result = await runBlogMigration({
      posts: [
        {
          id: 'local-post',
          title: 'Local Store Post',
          summary: 'Written to temp dir',
          tags: ['Migration'],
          content: `![banner](${imgUrl})\n\nHello local store.`,
          createdAt: '2026-02-01T00:00:00.000Z',
        },
      ],
      targetStore: store,
      migrateImages: true,
      fetcher: mockFetcher,
    });

    assert.equal(result.migratedPosts, 1);
    assert.equal(result.imagesUploaded, 1);

    const summaries = await store.listSummaries();
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].id, 'local-post');
    assert.match(summaries[0].coverUrl ?? '', /^\/api\/blogs\/media\/[0-9a-f]{16}\.png$/);

    const post = await store.getPost('local-post');
    assert.ok(post);
    const mediaKey = (post.coverUrl ?? '').replace('/api/blogs/media/', '');
    const media = await store.getMedia(mediaKey);
    assert.ok(media);
    assert.deepEqual(media.bytes, VALID_PNG_BYTES);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
