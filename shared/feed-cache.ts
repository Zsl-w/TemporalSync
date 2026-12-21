import { getStore } from '@edgeone/pages-blob';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface FeedCacheEntry<T> {
  value: T;
  updatedAt: number;
}

export interface FeedCacheStore {
  get<T>(key: string): Promise<FeedCacheEntry<T> | null>;
  set<T>(key: string, value: T, updatedAt: number): Promise<void>;
}

const VALID_KEY_PATTERN = /^[a-z0-9_-]{1,64}$/;

function assertValidKey(key: string): void {
  if (!VALID_KEY_PATTERN.test(key)) {
    throw new Error('Invalid feed cache key.');
  }
}

function isValidEntry<T>(raw: unknown): raw is FeedCacheEntry<T> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  return typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) && 'value' in record;
}

export function createEdgeOneBlobFeedCache(storeName = 'feed-cache'): FeedCacheStore {
  const name = storeName.trim() || 'feed-cache';
  const resolveStore = () => getStore({ name, consistency: 'strong' });

  return {
    async get<T>(key: string): Promise<FeedCacheEntry<T> | null> {
      try {
        assertValidKey(key);
        const raw = await resolveStore().get(`${key}.json`, { type: 'json' });
        return isValidEntry<T>(raw) ? raw : null;
      } catch {
        return null;
      }
    },
    async set<T>(key: string, value: T, updatedAt: number): Promise<void> {
      try {
        assertValidKey(key);
        const entry: FeedCacheEntry<T> = { value, updatedAt };
        await resolveStore().setJSON(`${key}.json`, entry);
      } catch {
        // L2 cache errors must never break live upstream responses.
      }
    },
  };
}

export function createLocalFileFeedCache(baseDir: string): FeedCacheStore {
  const cacheDir = path.join(baseDir, 'feed-cache');
  const filePath = (key: string) => path.join(cacheDir, `${key}.json`);

  return {
    async get<T>(key: string): Promise<FeedCacheEntry<T> | null> {
      try {
        assertValidKey(key);
        const raw: unknown = JSON.parse(await fs.readFile(filePath(key), 'utf8'));
        return isValidEntry<T>(raw) ? raw : null;
      } catch {
        return null;
      }
    },
    async set<T>(key: string, value: T, updatedAt: number): Promise<void> {
      try {
        assertValidKey(key);
        await fs.mkdir(cacheDir, { recursive: true });
        const target = filePath(key);
        const temp = `${target}.${randomUUID()}.tmp`;
        const entry: FeedCacheEntry<T> = { value, updatedAt };
        await fs.writeFile(temp, JSON.stringify(entry), 'utf8');
        await fs.rename(temp, target);
      } catch {
        // L2 cache errors must never break live upstream responses.
      }
    },
  };
}

export function createInMemoryFeedCache(): FeedCacheStore {
  const store = new Map<string, FeedCacheEntry<unknown>>();
  return {
    async get<T>(key: string): Promise<FeedCacheEntry<T> | null> {
      assertValidKey(key);
      const entry = store.get(key);
      return entry ? (entry as FeedCacheEntry<T>) : null;
    },
    async set<T>(key: string, value: T, updatedAt: number): Promise<void> {
      assertValidKey(key);
      store.set(key, { value, updatedAt });
    },
  };
}

export function resolveFeedCacheStore(
  env: Record<string, string | undefined>,
  runtime?: string,
): FeedCacheStore | null {
  if (runtime === 'edgeone') {
    return createEdgeOneBlobFeedCache(env.FEED_BLOB_STORE || 'feed-cache');
  }
  if (runtime === 'express') {
    const baseDir = env.LOCAL_BLOG_STORE_DIR || path.join(process.cwd(), '.local-blog-store');
    return createLocalFileFeedCache(baseDir);
  }
  return null;
}
