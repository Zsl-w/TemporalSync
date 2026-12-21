import { parseNewsCards, parseHotTopicCards, type HotTopicItem, type NewsItem } from "../../shared/ai-news";

export type { HotTopicItem, NewsItem };

const CACHE_TTL = 5 * 60 * 1000;
const STALE_TTL = 24 * 60 * 60 * 1000;
const NEWS_STORAGE_KEY = "ts-feed-cache:ai-news";
const TOPICS_STORAGE_KEY = "ts-feed-cache:ai-hot-topics";

let cachedNews: NewsItem[] | null = null;
let cachedHotTopics: HotTopicItem[] | null = null;
let newsUpdatedAt = 0;
let topicsUpdatedAt = 0;
let newsPromise: Promise<NewsItem[]> | null = null;
let hotTopicsPromise: Promise<HotTopicItem[]> | null = null;
let newsGeneration = 0;
let hotTopicsGeneration = 0;

function readStorageCache<T>(
  storageKey: string,
  parse: (value: unknown) => T[],
  maxAgeMs: number,
): { items: T[]; updatedAt: number } | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.updatedAt !== "number" || !Number.isFinite(record.updatedAt)) return null;
    if (Date.now() - record.updatedAt >= maxAgeMs) return null;
    return { items: parse(record.items), updatedAt: record.updatedAt };
  } catch {
    return null;
  }
}

function writeStorageCache<T>(storageKey: string, items: T[], updatedAt: number): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(storageKey, JSON.stringify({ items, updatedAt }));
  } catch {
    // Ignore storage quota / privacy errors.
  }
}

async function requestItems<T>(endpoint: string, parse: (value: unknown) => T[], force = false): Promise<T[]> {
  const response = await fetch(endpoint, {
    ...(force ? { cache: "no-store" as const } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`News API returned ${response.status}`);
  }

  const data: unknown = await response.json();
  return parse(data);
}

function loadNews(force = false): Promise<NewsItem[]> {
  if (!force && getCachedNews()) return Promise.resolve(cachedNews!);
  if (!force && newsPromise) return newsPromise;
  const gen = ++newsGeneration;
  const promise = requestItems("/api/ai-news", parseNewsCards, force)
    .then((items) => {
      if (gen === newsGeneration) {
        const updatedAt = Date.now();
        cachedNews = items;
        newsUpdatedAt = updatedAt;
        writeStorageCache(NEWS_STORAGE_KEY, items, updatedAt);
      }
      return items;
    })
    .finally(() => {
      if (newsPromise === promise) newsPromise = null;
    });
  newsPromise = promise;
  return promise;
}

function loadHotTopics(force = false): Promise<HotTopicItem[]> {
  if (!force && getCachedHotTopics()) return Promise.resolve(cachedHotTopics!);
  if (!force && hotTopicsPromise) return hotTopicsPromise;
  const gen = ++hotTopicsGeneration;
  const promise = requestItems("/api/ai-hot-topics", parseHotTopicCards, force)
    .then((items) => {
      if (gen === hotTopicsGeneration) {
        const updatedAt = Date.now();
        cachedHotTopics = items;
        topicsUpdatedAt = updatedAt;
        writeStorageCache(TOPICS_STORAGE_KEY, items, updatedAt);
      }
      return items;
    })
    .finally(() => {
      if (hotTopicsPromise === promise) hotTopicsPromise = null;
    });
  hotTopicsPromise = promise;
  return promise;
}

export function getCachedNews(): NewsItem[] | null {
  if (cachedNews && Date.now() - newsUpdatedAt < CACHE_TTL) return cachedNews;
  const stored = readStorageCache(NEWS_STORAGE_KEY, parseNewsCards, CACHE_TTL);
  if (stored) {
    cachedNews = stored.items;
    newsUpdatedAt = stored.updatedAt;
    return cachedNews;
  }
  return null;
}

export function getStaleCachedNews(): NewsItem[] | null {
  const fresh = getCachedNews();
  if (fresh) return fresh;
  if (cachedNews && Date.now() - newsUpdatedAt < STALE_TTL) return cachedNews;
  const stored = readStorageCache(NEWS_STORAGE_KEY, parseNewsCards, STALE_TTL);
  return stored ? stored.items : null;
}

export function getCachedHotTopics(): HotTopicItem[] | null {
  if (cachedHotTopics && Date.now() - topicsUpdatedAt < CACHE_TTL) return cachedHotTopics;
  const stored = readStorageCache(TOPICS_STORAGE_KEY, parseHotTopicCards, CACHE_TTL);
  if (stored) {
    cachedHotTopics = stored.items;
    topicsUpdatedAt = stored.updatedAt;
    return cachedHotTopics;
  }
  return null;
}

export function getStaleCachedHotTopics(): HotTopicItem[] | null {
  const fresh = getCachedHotTopics();
  if (fresh) return fresh;
  if (cachedHotTopics && Date.now() - topicsUpdatedAt < STALE_TTL) return cachedHotTopics;
  const stored = readStorageCache(TOPICS_STORAGE_KEY, parseHotTopicCards, STALE_TTL);
  return stored ? stored.items : null;
}

export function prefetchNews(): void {
  void loadNews().catch((error: unknown) => {
    console.warn("News prefetch failed:", error);
  });
}

export function prefetchHotTopics(): void {
  void loadHotTopics().catch((error: unknown) => {
    console.warn("Hot topics prefetch failed:", error);
  });
}

export function fetchNews(force = false): Promise<NewsItem[]> {
  return loadNews(force);
}

export function fetchHotTopics(force = false): Promise<HotTopicItem[]> {
  return loadHotTopics(force);
}
