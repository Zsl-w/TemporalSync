import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiHandler } from '../shared/api-handler';
import { createInMemoryFeedCache, createLocalFileFeedCache, type FeedCacheStore } from '../shared/feed-cache';

const sampleNewsItem = {
  id: 'news-1',
  title: 'Fast Feed',
  summary: 'L2 cache test item',
  source: { name: 'Lab' },
  links: { original: 'https://example.com/a', aihot: 'https://example.com/1' },
  discoveredAt: '2026-10-01T00:00:00Z',
};

test('cold API handler serves fresh L2 feed cache without upstream fetch', async () => {
  const feedCacheStore = createInMemoryFeedCache();
  let now = 1_000_000;
  let upstreamCalls = 0;
  const fetcher: typeof fetch = async () => {
    upstreamCalls += 1;
    return Response.json({ items: [sampleNewsItem] });
  };

  const firstHandler = createApiHandler({ clock: () => now, fetcher, feedCacheStore });
  const firstRes = await firstHandler(new Request('https://example.com/api/ai-news'));
  assert.equal(firstRes.status, 200);
  assert.equal(upstreamCalls, 1);
  // Wait for non-blocking L2 persistence
  await new Promise((resolve) => setTimeout(resolve, 10));

  now += 60_000;
  const secondHandler = createApiHandler({ clock: () => now, fetcher, feedCacheStore });
  const secondRes = await secondHandler(new Request('https://example.com/api/ai-news'));
  assert.equal(secondRes.status, 200);
  assert.equal(secondRes.headers.get('X-Cache'), 'L2-HIT');
  assert.equal(upstreamCalls, 1);
  const items = await secondRes.json();
  assert.equal(items.length, 1);
});

test('expired L2 feed entry returns STALE immediately and refreshes in background', async () => {
  const feedCacheStore = createInMemoryFeedCache();
  let now = 1_000_000;
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return Response.json({ items: [{ ...sampleNewsItem, title: `V${calls}` }] });
  };

  const h1 = createApiHandler({ clock: () => now, fetcher, feedCacheStore });
  await h1(new Request('https://example.com/api/ai-news'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls, 1);

  // Advance past 5m fresh TTL but well inside 24h stale window
  now += 10 * 60 * 1000;
  const h2 = createApiHandler({ clock: () => now, fetcher, feedCacheStore });
  const staleRes = await h2(new Request('https://example.com/api/ai-news'));
  assert.equal(staleRes.status, 200);
  assert.equal(staleRes.headers.get('X-Cache'), 'STALE');
  const staleBody = await staleRes.json();
  assert.equal(staleBody[0].title, 'V1');

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls, 2, 'background refresh should have fetched V2');
  const saved = await feedCacheStore.get<Array<{ title: string }>>('ai-news');
  assert.equal(saved?.value[0]?.title, 'V2');
});

test('L2 cache read/write errors degrade gracefully to live upstream fetch', async () => {
  const brokenCache: FeedCacheStore = {
    async get() { throw new Error('boom read'); },
    async set() { throw new Error('boom write'); },
  };
  const handler = createApiHandler({
    feedCacheStore: brokenCache,
    fetcher: async () => Response.json({ items: [sampleNewsItem] }),
  });
  const res = await handler(new Request('https://example.com/api/ai-news'));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).length, 1);
});

test('local file feed cache persists and reloads JSON entries safely', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-feed-cache-'));
  try {
    const cache = createLocalFileFeedCache(tmpDir);
    assert.equal(await cache.get('ai-news'), null);
    await cache.set('ai-news', [{ id: '1' }], 12345);
    const loaded = await cache.get<Array<{ id: string }>>('ai-news');
    assert.deepEqual(loaded, { value: [{ id: '1' }], updatedAt: 12345 });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('edgeone waitUntil receives L2 persistence and SWR background refresh promises', async () => {
  const feedCacheStore = createInMemoryFeedCache();
  let now = 1_000_000;
  let calls = 0;
  const scheduled: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => { scheduled.push(p); };
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return Response.json({ items: [{ ...sampleNewsItem, title: `W${calls}` }] });
  };

  const h1 = createApiHandler({ clock: () => now, fetcher, feedCacheStore, runtime: 'edgeone' });
  const r1 = await h1(new Request('https://example.com/api/ai-news'), {}, { runtime: 'edgeone', waitUntil });
  assert.equal(r1.status, 200);
  assert.ok(scheduled.length >= 1, 'waitUntil should receive l2.set promise');
  await Promise.all(scheduled);

  now += 10 * 60 * 1000;
  const swrScheduled: Promise<unknown>[] = [];
  const h2 = createApiHandler({ clock: () => now, fetcher, feedCacheStore, runtime: 'edgeone' });
  const r2 = await h2(new Request('https://example.com/api/ai-news'), {}, {
    runtime: 'edgeone',
    waitUntil: (p) => { swrScheduled.push(p); },
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('X-Cache'), 'STALE');
  assert.ok(swrScheduled.length >= 1, 'waitUntil should receive SWR refresh promise');
  await Promise.all(swrScheduled);
  assert.equal(calls, 2);
});
