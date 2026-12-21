import { parseNeuroFeedResponse, type NeuroFeedResponse } from "../../shared/neuro-feed";

const CACHE_TTL = 30 * 60 * 1000;
const STALE_TTL = 7 * 24 * 60 * 60 * 1000;
const STORAGE_KEY = "ts-feed-cache:neuro-feed";

let cached: { data: NeuroFeedResponse; updatedAt: number } | null = null;
let pending: Promise<NeuroFeedResponse> | null = null;
let feedGeneration = 0;

function readStorageCache(maxAgeMs: number): { data: NeuroFeedResponse; updatedAt: number } | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.updatedAt !== "number" || !Number.isFinite(record.updatedAt)) return null;
    if (Date.now() - record.updatedAt >= maxAgeMs) return null;
    return { data: parseNeuroFeedResponse(record.data), updatedAt: record.updatedAt };
  } catch {
    return null;
  }
}

function writeStorageCache(data: NeuroFeedResponse, updatedAt: number): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ data, updatedAt }));
  } catch {
    // Ignore storage quota / privacy errors.
  }
}

function removeStorageCache(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage privacy errors.
  }
}

export function getCachedNeuroFeed(): NeuroFeedResponse | null {
  if (cached && Date.now() - cached.updatedAt < CACHE_TTL) return cached.data;
  const stored = readStorageCache(CACHE_TTL);
  if (stored) {
    cached = stored;
    return cached.data;
  }
  return null;
}

export function getStaleCachedNeuroFeed(): NeuroFeedResponse | null {
  const fresh = getCachedNeuroFeed();
  if (fresh) return fresh;
  if (cached && Date.now() - cached.updatedAt < STALE_TTL) return cached.data;
  const stored = readStorageCache(STALE_TTL);
  return stored ? stored.data : null;
}

export function fetchNeuroFeed(refresh = false): Promise<NeuroFeedResponse> {
  if (!refresh) {
    const fresh = getCachedNeuroFeed();
    if (fresh) return Promise.resolve(fresh);
  }
  if (!refresh && pending) return pending;
  const gen = ++feedGeneration;
  const promise = fetch("/api/neuro-feed", {
    cache: refresh ? "no-cache" : "default",
    signal: AbortSignal.timeout(20_000),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error("Neuro feed unavailable");
      const payload: unknown = await response.json();
      const data = parseNeuroFeedResponse(payload);
      if (gen !== feedGeneration) return data;
      const healthy = data.sources.every((source) => source.status === "ready");
      if (healthy) {
        const updatedAt = Date.now();
        cached = { data, updatedAt };
        writeStorageCache(data, updatedAt);
      } else if (refresh) {
        cached = null;
        removeStorageCache();
      }
      return data;
    })
    .finally(() => {
      if (pending === promise) pending = null;
    });
  pending = promise;
  return promise;
}

export function prefetchNeuroFeed(): void {
  void fetchNeuroFeed(false).catch(() => {
    // Silent best-effort tab prefetch.
  });
}
