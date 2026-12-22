import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getStore } from '@edgeone/pages-blob';
import {
  isValidBlogId,
  normalizePost,
  normalizePostSummary,
  toBlogPostSummary,
  type BlogPost,
  type BlogPostSummary,
} from '../src/lib/blogPosts';

export interface BlogMediaObject {
  bytes: Uint8Array;
  contentType: string;
}

export interface BlogStore {
  listSummaries(): Promise<BlogPostSummary[]>;
  getPost(id: string): Promise<BlogPost | null>;
  savePost(post: BlogPost): Promise<BlogPost>;
  deletePost(id: string): Promise<boolean>;
  putMedia(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getMedia(key: string): Promise<BlogMediaObject | null>;
  listMedia?(): Promise<string[]>;
  deleteMedia?(key: string): Promise<boolean>;
  rebuildIndex?(): Promise<BlogPostSummary[]>;
  getViews?(id: string): Promise<number>;
  getViewsMap?(ids: readonly string[]): Promise<Record<string, number>>;
  incrementViews?(id: string): Promise<number | null>;
}

const INDEX_REBUILD_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
] as const;

const MEDIA_KEY_PATTERN = /^[a-zA-Z0-9_-]{4,80}\.(?:png|jpe?g|webp|gif|avif)$/;
const INDEX_KEY = 'index.json';
const POSTS_PREFIX = 'posts/';
const MEDIA_PREFIX = 'media/';
const VIEWS_PREFIX = 'views/';
const AVIF_BRANDS = new Set(['avif', 'avis', 'mif1', 'msf1']);

function parseViewCount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  if (raw && typeof raw === 'object' && 'views' in raw) {
    const val = (raw as { views?: unknown }).views;
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      return Math.floor(val);
    }
  }
  return 0;
}

export function isValidMediaKey(key: string): boolean {
  return MEDIA_KEY_PATTERN.test(key);
}

export function contentTypeFromMediaKey(key: string): string | null {
  if (!isValidMediaKey(key)) return null;
  const dot = key.lastIndexOf('.');
  if (dot === -1) return null;
  const ext = key.slice(dot + 1);
  switch (ext) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'avif': return 'image/avif';
    default: return null;
  }
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = start; i < start + length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

export function detectImageTypeFromMagicBytes(
  bytes: Uint8Array,
): { contentType: (typeof ALLOWED_IMAGE_MIME_TYPES)[number]; ext: string } | null {
  if (bytes.byteLength >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { contentType: 'image/png', ext: 'png' };
  }

  if (bytes.byteLength >= 3
    && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: 'image/jpeg', ext: 'jpg' };
  }

  if (bytes.byteLength >= 6) {
    const header = readAscii(bytes, 0, 6);
    if (header === 'GIF87a' || header === 'GIF89a') {
      return { contentType: 'image/gif', ext: 'gif' };
    }
  }

  if (bytes.byteLength >= 12
    && readAscii(bytes, 0, 4) === 'RIFF'
    && readAscii(bytes, 8, 4) === 'WEBP') {
    return { contentType: 'image/webp', ext: 'webp' };
  }

  if (bytes.byteLength >= 12 && readAscii(bytes, 4, 4) === 'ftyp') {
    const boxSize = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    const brand = readAscii(bytes, 8, 4);
    if (AVIF_BRANDS.has(brand)) {
      return { contentType: 'image/avif', ext: 'avif' };
    }
    const end = Math.min(bytes.byteLength, boxSize >= 16 ? boxSize : 12);
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      if (AVIF_BRANDS.has(readAscii(bytes, offset, 4))) {
        return { contentType: 'image/avif', ext: 'avif' };
      }
    }
  }

  return null;
}

function sortSummariesNewestFirst(summaries: BlogPostSummary[]): BlogPostSummary[] {
  return [...summaries].sort((a, b) => {
    const timeA = Date.parse(a.createdAt);
    const timeB = Date.parse(b.createdAt);
    const safeA = Number.isNaN(timeA) ? 0 : timeA;
    const safeB = Number.isNaN(timeB) ? 0 : timeB;
    if (safeB !== safeA) return safeB - safeA;
    return b.id.localeCompare(a.id);
  });
}

function upsertSummary(summaries: BlogPostSummary[], next: BlogPostSummary): BlogPostSummary[] {
  const filtered = summaries.filter((item) => item.id !== next.id);
  filtered.push(next);
  return sortSummariesNewestFirst(filtered);
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export interface EdgeOneBlobBlogStoreOptions {
  storeName?: string;
  projectId?: string;
  token?: string;
}

export function createEdgeOneBlobBlogStore(options: EdgeOneBlobBlogStoreOptions = {}): BlogStore {
  const storeName = (options.storeName || '').trim() || 'blogs';
  const projectId = (options.projectId || '').trim();
  const token = (options.token || '').trim();

  const store = projectId && token
    ? getStore({ name: storeName, consistency: 'strong', projectId, token })
    : getStore({ name: storeName, consistency: 'strong' });

  async function rebuildIndexFromPosts(): Promise<BlogPostSummary[]> {
    const listed = await store.list({ prefix: POSTS_PREFIX });
    const keys = listed.blobs
      .map((blob) => blob.key)
      .filter((key) => key.startsWith(POSTS_PREFIX) && key.endsWith('.json'));
    const loaded = await mapWithConcurrency(keys, INDEX_REBUILD_CONCURRENCY, async (key) => {
      const raw: unknown = await store.get(key, { type: 'json' });
      const post = normalizePost(raw);
      return post && isValidBlogId(post.id) ? toBlogPostSummary(post) : null;
    });
    const summaries = loaded.filter((item): item is BlogPostSummary => item !== null);
    const sorted = sortSummariesNewestFirst(summaries);
    await store.setJSON(INDEX_KEY, sorted);
    return sorted;
  }

  return {
    async listSummaries(): Promise<BlogPostSummary[]> {
      const rawIndex: unknown = await store.get(INDEX_KEY, { type: 'json' });
      if (Array.isArray(rawIndex)) {
        const summaries = rawIndex
          .map(normalizePostSummary)
          .filter((item): item is BlogPostSummary => item !== null && isValidBlogId(item.id));
        return sortSummariesNewestFirst(summaries);
      }
      return rebuildIndexFromPosts();
    },

    async getPost(id: string): Promise<BlogPost | null> {
      if (!isValidBlogId(id)) return null;
      const raw: unknown = await store.get(`${POSTS_PREFIX}${id}.json`, { type: 'json' });
      return normalizePost(raw);
    },

    async savePost(post: BlogPost): Promise<BlogPost> {
      if (!isValidBlogId(post.id)) {
        throw new Error('Invalid blog id');
      }
      const normalized = normalizePost(post);
      if (!normalized || !isValidBlogId(normalized.id)) {
        throw new Error('Invalid blog post');
      }
      await store.setJSON(`${POSTS_PREFIX}${normalized.id}.json`, normalized);
      const current = await this.listSummaries();
      const updated = upsertSummary(current, toBlogPostSummary(normalized));
      await store.setJSON(INDEX_KEY, updated);
      return normalized;
    },

    async deletePost(id: string): Promise<boolean> {
      if (!isValidBlogId(id)) return false;
      const key = `${POSTS_PREFIX}${id}.json`;
      const existing = await store.getMetadata(key);
      if (!existing) return false;
      await store.delete(key);
      const current = await this.listSummaries();
      const updated = current.filter((item) => item.id !== id);
      if (updated.length !== current.length) {
        await store.setJSON(INDEX_KEY, updated);
      }
      await store.delete(`${VIEWS_PREFIX}${id}.json`).catch(() => {});
      return true;
    },

    async putMedia(key: string, bytes: Uint8Array, _contentType: string): Promise<void> {
      if (!isValidMediaKey(key)) {
        throw new Error('Invalid media key');
      }
      await store.set(`${MEDIA_PREFIX}${key}`, copyToArrayBuffer(bytes), {
        cacheControl: 'public, max-age=31536000, immutable',
      });
    },

    async getMedia(key: string): Promise<BlogMediaObject | null> {
      if (!isValidMediaKey(key)) return null;
      const contentType = contentTypeFromMediaKey(key);
      if (!contentType) return null;
      const data = await store.get(`${MEDIA_PREFIX}${key}`, { type: 'arrayBuffer' });
      if (!data) return null;
      return { bytes: new Uint8Array(data), contentType };
    },

    async listMedia(): Promise<string[]> {
      const listed = await store.list({ prefix: MEDIA_PREFIX });
      return listed.blobs
        .map((blob) => blob.key.startsWith(MEDIA_PREFIX) ? blob.key.slice(MEDIA_PREFIX.length) : '')
        .filter((key) => isValidMediaKey(key));
    },

    async deleteMedia(key: string): Promise<boolean> {
      if (!isValidMediaKey(key)) return false;
      const fullKey = `${MEDIA_PREFIX}${key}`;
      const existing = await store.getMetadata(fullKey);
      if (!existing) return false;
      await store.delete(fullKey);
      return true;
    },

    async rebuildIndex(): Promise<BlogPostSummary[]> {
      return rebuildIndexFromPosts();
    },

    async getViews(id: string): Promise<number> {
      if (!isValidBlogId(id)) return 0;
      const raw: unknown = await store.get(`${VIEWS_PREFIX}${id}.json`, { type: 'json' });
      return parseViewCount(raw);
    },

    async getViewsMap(ids: readonly string[]): Promise<Record<string, number>> {
      const validIds = ids.filter((id) => isValidBlogId(id));
      const entries = await mapWithConcurrency(validIds, INDEX_REBUILD_CONCURRENCY, async (id) => {
        try {
          const raw: unknown = await store.get(`${VIEWS_PREFIX}${id}.json`, { type: 'json' });
          return [id, parseViewCount(raw)] as const;
        } catch {
          return [id, 0] as const;
        }
      });
      const result: Record<string, number> = {};
      for (const [id, count] of entries) {
        result[id] = count;
      }
      return result;
    },

    async incrementViews(id: string): Promise<number | null> {
      if (!isValidBlogId(id)) return null;
      const exists = await store.getMetadata(`${POSTS_PREFIX}${id}.json`);
      if (!exists) return null;
      const viewsKey = `${VIEWS_PREFIX}${id}.json`;
      const raw: unknown = await store.get(viewsKey, { type: 'json' });
      const next = parseViewCount(raw) + 1;
      await store.setJSON(viewsKey, { views: next });
      return next;
    },
  };
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export function createLocalFileBlogStore(baseDir: string): BlogStore {
  const rootDir = path.resolve(baseDir);
  const indexPath = path.join(rootDir, INDEX_KEY);
  const postsDir = path.join(rootDir, 'posts');
  const mediaDir = path.join(rootDir, 'media');
  const viewsDir = path.join(rootDir, 'views');
  let mutationQueue: Promise<unknown> = Promise.resolve();

  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = mutationQueue.then(fn, fn);
    mutationQueue = next.catch(() => {});
    return next;
  }

  function safeResolve(dir: string, fileName: string): string {
    const resolved = path.resolve(dir, fileName);
    const dirWithSep = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
    if (!resolved.startsWith(dirWithSep)) {
      throw new Error('Invalid storage path');
    }
    return resolved;
  }

  async function writeAtomic(filePath: string, data: string | Uint8Array): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, data);
    await rename(tempPath, filePath);
  }

  async function readJsonFile(filePath: string): Promise<unknown | null> {
    try {
      const raw = await readFile(filePath, 'utf8');
      return JSON.parse(raw) as unknown;
    } catch (error) {
      if (isEnoent(error)) return null;
      throw error;
    }
  }

  async function rebuildIndexFromPosts(): Promise<BlogPostSummary[]> {
    let entries: string[];
    try {
      entries = await readdir(postsDir);
    } catch (error) {
      if (isEnoent(error)) {
        await writeAtomic(indexPath, JSON.stringify([], null, 2));
        return [];
      }
      throw error;
    }

    const jsonEntries = entries.filter((entry) => entry.endsWith('.json'));
    const loaded = await mapWithConcurrency(jsonEntries, INDEX_REBUILD_CONCURRENCY, async (entry) => {
      const raw = await readJsonFile(safeResolve(postsDir, entry));
      const post = normalizePost(raw);
      return post && isValidBlogId(post.id) ? toBlogPostSummary(post) : null;
    });

    const summaries = loaded.filter((item): item is BlogPostSummary => item !== null);
    const sorted = sortSummariesNewestFirst(summaries);
    await writeAtomic(indexPath, JSON.stringify(sorted, null, 2));
    return sorted;
  }

  async function readSummariesUnsafe(): Promise<BlogPostSummary[]> {
    const rawIndex = await readJsonFile(indexPath);
    if (Array.isArray(rawIndex)) {
      const summaries = rawIndex
        .map(normalizePostSummary)
        .filter((item): item is BlogPostSummary => item !== null && isValidBlogId(item.id));
      return sortSummariesNewestFirst(summaries);
    }
    return rebuildIndexFromPosts();
  }

  return {
    async listSummaries(): Promise<BlogPostSummary[]> {
      return readSummariesUnsafe();
    },

    async getPost(id: string): Promise<BlogPost | null> {
      if (!isValidBlogId(id)) return null;
      const raw = await readJsonFile(safeResolve(postsDir, `${id}.json`));
      return normalizePost(raw);
    },

    async savePost(post: BlogPost): Promise<BlogPost> {
      if (!isValidBlogId(post.id)) {
        throw new Error('Invalid blog id');
      }
      const normalized = normalizePost(post);
      if (!normalized || !isValidBlogId(normalized.id)) {
        throw new Error('Invalid blog post');
      }
      return serialize(async () => {
        await writeAtomic(safeResolve(postsDir, `${normalized.id}.json`), JSON.stringify(normalized, null, 2));
        const current = await readSummariesUnsafe();
        const updated = upsertSummary(current, toBlogPostSummary(normalized));
        await writeAtomic(indexPath, JSON.stringify(updated, null, 2));
        return normalized;
      });
    },

    async deletePost(id: string): Promise<boolean> {
      if (!isValidBlogId(id)) return false;
      const postPath = safeResolve(postsDir, `${id}.json`);
      return serialize(async () => {
        try {
          await unlink(postPath);
        } catch (error) {
          if (isEnoent(error)) return false;
          throw error;
        }
        const current = await readSummariesUnsafe();
        const updated = current.filter((item) => item.id !== id);
        if (updated.length !== current.length) {
          await writeAtomic(indexPath, JSON.stringify(updated, null, 2));
        }
        await unlink(safeResolve(viewsDir, `${id}.json`)).catch(() => {});
        return true;
      });
    },

    async putMedia(key: string, bytes: Uint8Array, _contentType: string): Promise<void> {
      if (!isValidMediaKey(key)) {
        throw new Error('Invalid media key');
      }
      return serialize(async () => {
        await writeAtomic(safeResolve(mediaDir, key), bytes);
      });
    },

    async getMedia(key: string): Promise<BlogMediaObject | null> {
      if (!isValidMediaKey(key)) return null;
      const contentType = contentTypeFromMediaKey(key);
      if (!contentType) return null;
      try {
        const buffer = await readFile(safeResolve(mediaDir, key));
        return { bytes: new Uint8Array(buffer), contentType };
      } catch (error) {
        if (isEnoent(error)) return null;
        throw error;
      }
    },

    async listMedia(): Promise<string[]> {
      let entries: string[];
      try {
        entries = await readdir(mediaDir);
      } catch (error) {
        if (isEnoent(error)) return [];
        throw error;
      }
      return entries.filter((entry) => isValidMediaKey(entry)).sort();
    },

    async deleteMedia(key: string): Promise<boolean> {
      if (!isValidMediaKey(key)) return false;
      const mediaPath = safeResolve(mediaDir, key);
      return serialize(async () => {
        try {
          await unlink(mediaPath);
          return true;
        } catch (error) {
          if (isEnoent(error)) return false;
          throw error;
        }
      });
    },

    async rebuildIndex(): Promise<BlogPostSummary[]> {
      return serialize(() => rebuildIndexFromPosts());
    },

    async getViews(id: string): Promise<number> {
      if (!isValidBlogId(id)) return 0;
      const raw = await readJsonFile(safeResolve(viewsDir, `${id}.json`));
      return parseViewCount(raw);
    },

    async getViewsMap(ids: readonly string[]): Promise<Record<string, number>> {
      const validIds = ids.filter((id) => isValidBlogId(id));
      const entries = await mapWithConcurrency(validIds, INDEX_REBUILD_CONCURRENCY, async (id) => {
        try {
          const raw = await readJsonFile(safeResolve(viewsDir, `${id}.json`));
          return [id, parseViewCount(raw)] as const;
        } catch {
          return [id, 0] as const;
        }
      });
      const result: Record<string, number> = {};
      for (const [id, count] of entries) {
        result[id] = count;
      }
      return result;
    },

    async incrementViews(id: string): Promise<number | null> {
      if (!isValidBlogId(id)) return null;
      return serialize(async () => {
        const post = await readJsonFile(safeResolve(postsDir, `${id}.json`));
        if (!post) return null;
        const viewsPath = safeResolve(viewsDir, `${id}.json`);
        const current = parseViewCount(await readJsonFile(viewsPath));
        const next = current + 1;
        await writeAtomic(viewsPath, JSON.stringify({ views: next }));
        return next;
      });
    },
  };
}

export function createInMemoryBlogStore(initialPosts: BlogPost[] = []): BlogStore {
  const posts = new Map<string, BlogPost>();
  const media = new Map<string, BlogMediaObject>();
  const views = new Map<string, number>();

  for (const raw of initialPosts) {
    const normalized = normalizePost(raw);
    if (normalized && isValidBlogId(normalized.id)) {
      posts.set(normalized.id, normalized);
      if (normalized.views !== undefined) {
        views.set(normalized.id, normalized.views);
      }
    }
  }

  return {
    async listSummaries(): Promise<BlogPostSummary[]> {
      return sortSummariesNewestFirst(Array.from(posts.values(), toBlogPostSummary));
    },

    async getPost(id: string): Promise<BlogPost | null> {
      if (!isValidBlogId(id)) return null;
      const post = posts.get(id);
      return post ? { ...post, tags: [...post.tags] } : null;
    },

    async savePost(post: BlogPost): Promise<BlogPost> {
      if (!isValidBlogId(post.id)) {
        throw new Error('Invalid blog id');
      }
      const normalized = normalizePost(post);
      if (!normalized || !isValidBlogId(normalized.id)) {
        throw new Error('Invalid blog post');
      }
      posts.set(normalized.id, normalized);
      return { ...normalized, tags: [...normalized.tags] };
    },

    async deletePost(id: string): Promise<boolean> {
      if (!isValidBlogId(id)) return false;
      views.delete(id);
      return posts.delete(id);
    },

    async putMedia(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
      if (!isValidMediaKey(key)) {
        throw new Error('Invalid media key');
      }
      const resolvedType = contentTypeFromMediaKey(key) || contentType;
      media.set(key, { bytes: new Uint8Array(bytes), contentType: resolvedType });
    },

    async getMedia(key: string): Promise<BlogMediaObject | null> {
      if (!isValidMediaKey(key)) return null;
      const entry = media.get(key);
      if (!entry) return null;
      return { bytes: new Uint8Array(entry.bytes), contentType: entry.contentType };
    },

    async listMedia(): Promise<string[]> {
      return Array.from(media.keys()).sort();
    },

    async deleteMedia(key: string): Promise<boolean> {
      if (!isValidMediaKey(key)) return false;
      return media.delete(key);
    },

    async rebuildIndex(): Promise<BlogPostSummary[]> {
      return sortSummariesNewestFirst(Array.from(posts.values(), toBlogPostSummary));
    },

    async getViews(id: string): Promise<number> {
      if (!isValidBlogId(id)) return 0;
      return views.get(id) ?? 0;
    },

    async getViewsMap(ids: readonly string[]): Promise<Record<string, number>> {
      const result: Record<string, number> = {};
      for (const id of ids) {
        if (isValidBlogId(id)) {
          result[id] = views.get(id) ?? 0;
        }
      }
      return result;
    },

    async incrementViews(id: string): Promise<number | null> {
      if (!isValidBlogId(id) || !posts.has(id)) return null;
      const next = (views.get(id) ?? 0) + 1;
      views.set(id, next);
      return next;
    },
  };
}

export function resolveBlogStore(env: Record<string, string | undefined>, runtime?: string): BlogStore {
  const storeName = (env.BLOG_BLOB_STORE || '').trim() || 'blogs';
  if (runtime === 'edgeone') {
    return createEdgeOneBlobBlogStore({ storeName });
  }
  const projectId = (env.EDGEONE_PROJECT_ID || '').trim();
  const token = (env.EDGEONE_API_TOKEN || '').trim();
  if (projectId && token) {
    return createEdgeOneBlobBlogStore({ storeName, projectId, token });
  }
  const localDir = (env.LOCAL_BLOG_STORE_DIR || '').trim() || path.join(process.cwd(), '.local-blog-store');
  return createLocalFileBlogStore(localDir);
}
