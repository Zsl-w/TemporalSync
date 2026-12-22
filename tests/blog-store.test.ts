import assert from 'node:assert/strict';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  contentTypeFromMediaKey,
  createInMemoryBlogStore,
  createLocalFileBlogStore,
  isValidMediaKey,
  type BlogStore,
} from '../shared/blog-store';
import { formatViewCount, isSafeCoverUrl, isValidBlogId, normalizePost, type BlogPost } from '../src/lib/blogPosts';

function makePost(overrides: Partial<BlogPost> & { id: string }): BlogPost {
  return {
    title: `Title ${overrides.id}`,
    summary: `Summary ${overrides.id}`,
    tags: ['tag1'],
    coverUrl: null,
    readTime: '1 min read',
    content: `Body for ${overrides.id}`,
    userId: 'admin',
    userName: 'Admin',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

async function exerciseStore(store: BlogStore) {
  assert.deepEqual(await store.listSummaries(), []);
  assert.equal(await store.getPost('missing'), null);
  assert.equal(await store.deletePost('missing'), false);

  const older = makePost({
    id: 'older-post',
    createdAt: '2026-01-01T00:00:00.000Z',
    content: '![cover](https://cdn.example.com/a.png)\n\nOlder content',
    coverUrl: null,
  });
  const newer = makePost({
    id: 'newer-post',
    createdAt: '2026-10-02T00:00:00.000Z',
    content: 'Newer content',
  });

  await store.savePost(older);
  await store.savePost(newer);

  const summaries = await store.listSummaries();
  assert.deepEqual(summaries.map((item) => item.id), ['newer-post', 'older-post']);
  assert.equal(summaries[1].coverUrl, 'https://cdn.example.com/a.png');
  assert.ok(!('content' in summaries[0]));

  // Update existing post without duplicating summary
  await store.savePost({ ...older, title: 'Older Revised' });
  const afterUpdate = await store.listSummaries();
  assert.equal(afterUpdate.length, 2);
  assert.equal(afterUpdate.find((item) => item.id === 'older-post')?.title, 'Older Revised');

  // Media roundtrip + listMedia/deleteMedia
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  await store.putMedia('123456-abcd1234.png', bytes, 'image/png');
  const media = await store.getMedia('123456-abcd1234.png');
  assert.ok(media);
  assert.equal(media.contentType, 'image/png');
  assert.deepEqual(media.bytes, bytes);
  assert.equal(await store.getMedia('999999-missing.png'), null);
  assert.deepEqual(await store.listMedia?.(), ['123456-abcd1234.png']);
  assert.equal(await store.deleteMedia?.('../evil.png'), false);
  assert.equal(await store.deleteMedia?.('999999-missing.png'), false);
  assert.equal(await store.deleteMedia?.('123456-abcd1234.png'), true);
  assert.deepEqual(await store.listMedia?.(), []);

  // Reject path traversal / reserved IDs / invalid media keys
  for (const badId of ['admin', 'media', '../secret', 'a/b', 'bad id', '']) {
    assert.equal(await store.getPost(badId), null);
    assert.equal(await store.deletePost(badId), false);
    await assert.rejects(() => store.savePost(makePost({ id: badId })));
  }
  for (const badKey of ['../x.png', 'a.png', 'foo.svg', 'dir/file.png', 'bad key.webp']) {
    assert.equal(await store.getMedia(badKey), null);
    await assert.rejects(() => store.putMedia(badKey, bytes, 'image/png'));
  }

  // View counters stay isolated, return null for missing posts, and clean up on delete
  assert.equal(await store.getViews?.('newer-post'), 0);
  assert.equal(await store.incrementViews?.('missing-post'), null);
  assert.equal(await store.incrementViews?.('../evil'), null);
  assert.equal(await store.incrementViews?.('older-post'), 1);
  assert.equal(await store.incrementViews?.('older-post'), 2);
  assert.equal(await store.getViews?.('older-post'), 2);
  assert.deepEqual(await store.getViewsMap?.(['older-post', 'newer-post', 'missing-post']), {
    'older-post': 2,
    'newer-post': 0,
    'missing-post': 0,
  });

  // Delete returns true once, then false, updates index, and cleans up views
  assert.equal(await store.deletePost('older-post'), true);
  assert.equal(await store.deletePost('older-post'), false);
  assert.equal(await store.getViews?.('older-post'), 0);
  assert.deepEqual((await store.listSummaries()).map((item) => item.id), ['newer-post']);
}

test('in-memory blog store supports sorting, updates, media and traversal rejection', async () => {
  await exerciseStore(createInMemoryBlogStore());
});

test('local file blog store persists atomically, serializes concurrent writes, and rebuilds empty index.json', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'temporalsync-blog-store-'));
  try {
    const store = createLocalFileBlogStore(tempDir);
    await exerciseStore(store);

    // Concurrent savePost calls must not lose any entry from index.json
    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        store.savePost(makePost({ id: `concurrent-${idx}`, createdAt: `2026-11-${String(idx + 1).padStart(2, '0')}T00:00:00.000Z` })),
      ),
    );
    const afterConcurrent = await store.listSummaries();
    assert.equal(afterConcurrent.length, 13);

    await store.savePost(makePost({ id: 'extra-post', createdAt: '2026-12-01T00:00:00.000Z' }));
    await unlink(path.join(tempDir, 'index.json'));

    // Reopening rebuilds index.json from posts/
    const reopened = createLocalFileBlogStore(tempDir);
    const rebuilt = await reopened.listSummaries();
    assert.equal(rebuilt[0].id, 'extra-post');
    assert.equal(rebuilt.length, 14);

    // Deleting all posts and calling rebuildIndex persists []
    for (const s of rebuilt) {
      await reopened.deletePost(s.id);
    }
    const emptyRebuilt = await reopened.rebuildIndex?.();
    assert.deepEqual(emptyRebuilt, []);
    assert.deepEqual(await reopened.listSummaries(), []);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('ID, media key and cover URL validators enforce safe formats', () => {
  assert.equal(isValidBlogId('my_post-1'), true);
  assert.equal(isValidBlogId('admin'), false);
  assert.equal(isValidBlogId('media'), false);
  assert.equal(isValidBlogId('a'.repeat(81)), false);

  assert.equal(isValidMediaKey('1234-abcd.webp'), true);
  assert.equal(isValidMediaKey('1234-abcd.jpeg'), true);
  assert.equal(isValidMediaKey('1234-abcd.svg'), false);
  assert.equal(contentTypeFromMediaKey('1234-abcd.jpeg'), 'image/jpeg');
  assert.equal(contentTypeFromMediaKey('1234-abcd.svg'), null);

  assert.equal(isSafeCoverUrl('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(isSafeCoverUrl('/api/blogs/media/1234-abcd.png'), '/api/blogs/media/1234-abcd.png');
  assert.equal(isSafeCoverUrl('//evil.example/a.png'), null);
  assert.equal(isSafeCoverUrl('javascript:alert(1)'), null);
  assert.equal(isSafeCoverUrl('https://example.com/\\bad'), null);
  assert.equal(normalizePost({ id: 'x', coverUrl: 'javascript:alert(1)', content: '![ok](/ok.png)' })?.coverUrl, '/ok.png');

  assert.equal(formatViewCount(0), '0');
  assert.equal(formatViewCount(42), '42');
  assert.equal(formatViewCount(999), '999');
  assert.equal(formatViewCount(1000), '1k');
  assert.equal(formatViewCount(1250), '1.3k');
  assert.equal(formatViewCount(1240), '1.2k');
  assert.equal(formatViewCount(-5), '0');
});
