import { useState, useEffect, useCallback, useRef } from 'react';
import {
  parseStoredPosts,
  toBlogPostSummary,
  type BlogPost,
  type BlogPostSummary,
} from '../lib/blogPosts';
import { BlogApiError, fetchBlogPost, fetchBlogSummaries } from '../services/blogService';

export type { BlogPost, BlogPostSummary } from '../lib/blogPosts';

const CACHE_TTL = 5 * 60 * 1000;
const LOCAL_POSTS_KEY = 'ts-local-blogs';

type PostsResult = { posts: BlogPostSummary[]; error: string | null };
type PostDetailResult = { post: BlogPost | null; error: string | null; notFound: boolean };

let listCache: { posts: BlogPostSummary[]; updatedAt: number } | null = null;
let listInFlight: Promise<PostsResult> | null = null;
let listGeneration = 0;

const postCache = new Map<string, { post: BlogPost; updatedAt: number }>();
const postInFlight = new Map<string, Promise<PostDetailResult>>();
const postGenerations = new Map<string, number>();

function getPostGeneration(id: string): number {
  return postGenerations.get(id) ?? 0;
}

function getCachedSummaries(): BlogPostSummary[] | null {
  return listCache && Date.now() - listCache.updatedAt < CACHE_TTL ? listCache.posts : null;
}

function getCachedPost(id: string): BlogPost | null {
  const entry = postCache.get(id);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt >= CACHE_TTL) {
    postCache.delete(id);
    return null;
  }
  return entry.post;
}

function readLocalPosts(): BlogPost[] {
  try {
    return parseStoredPosts(localStorage.getItem(LOCAL_POSTS_KEY));
  } catch {
    return [];
  }
}

export function updateCachedPostViews(id: string, views: number): void {
  if (!Number.isFinite(views) || views < 0) return;
  const safeViews = Math.floor(views);
  const cachedPost = postCache.get(id);
  if (cachedPost) {
    postCache.set(id, {
      ...cachedPost,
      post: { ...cachedPost.post, views: safeViews },
    });
  }
  if (listCache) {
    listCache = {
      ...listCache,
      posts: listCache.posts.map((item) => (item.id === id ? { ...item, views: safeViews } : item)),
    };
  }
}

export function invalidateBlogCache(id?: string): void {
  listCache = null;
  listInFlight = null;
  listGeneration += 1;

  if (id) {
    postCache.delete(id);
    postInFlight.delete(id);
    postGenerations.set(id, getPostGeneration(id) + 1);
  } else {
    postCache.clear();
    postInFlight.clear();
    for (const key of postGenerations.keys()) {
      postGenerations.set(key, getPostGeneration(key) + 1);
    }
  }
}

function loadPosts(fresh = false): Promise<PostsResult> {
  if (!fresh && listInFlight) return listInFlight;
  const cached = fresh ? null : getCachedSummaries();
  if (cached) return Promise.resolve({ posts: cached, error: null });

  const gen = listGeneration;
  const promise = (async (): Promise<PostsResult> => {
    let remoteSummaries: BlogPostSummary[] = [];
    let error: string | null = null;
    try {
      remoteSummaries = await fetchBlogSummaries(fresh ? { fresh: true } : undefined);
    } catch (e) {
      error = e instanceof Error ? e.message || 'Failed to load posts' : 'Failed to load posts';
    }

    const localSummaries = readLocalPosts().map(toBlogPostSummary);
    const localIds = new Set(localSummaries.map((post) => post.id));
    const posts = [...localSummaries, ...remoteSummaries.filter((post) => !localIds.has(post.id))];
    posts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    if (error === null && gen === listGeneration) {
      listCache = { posts, updatedAt: Date.now() };
    }
    return { posts, error };
  })().finally(() => {
    if (listInFlight === promise) listInFlight = null;
  });

  if (!fresh) listInFlight = promise;
  return promise;
}

function loadPostDetail(id: string, fresh = false): Promise<PostDetailResult> {
  if (id.startsWith('local_')) {
    const localPost = readLocalPosts().find((post) => post.id === id) ?? null;
    return Promise.resolve({
      post: localPost,
      error: null,
      notFound: localPost === null,
    });
  }

  if (!fresh) {
    const cached = getCachedPost(id);
    if (cached) return Promise.resolve({ post: cached, error: null, notFound: false });
    const existing = postInFlight.get(id);
    if (existing) return existing;
  }

  const gen = getPostGeneration(id);
  const promise = (async (): Promise<PostDetailResult> => {
    try {
      const post = await fetchBlogPost(id, fresh ? { fresh: true } : undefined);
      if (gen === getPostGeneration(id)) {
        postCache.set(id, { post, updatedAt: Date.now() });
      }
      return { post, error: null, notFound: false };
    } catch (e) {
      if (e instanceof BlogApiError && e.status === 404) {
        return { post: null, error: null, notFound: true };
      }
      const message = e instanceof Error ? e.message || 'Failed to load post' : 'Failed to load post';
      return { post: null, error: message, notFound: false };
    }
  })().finally(() => {
    if (postInFlight.get(id) === promise) postInFlight.delete(id);
  });

  if (!fresh) postInFlight.set(id, promise);
  return promise;
}

export function usePosts() {
  const [posts, setPosts] = useState<BlogPostSummary[]>(() => getCachedSummaries() ?? []);
  const [loading, setLoading] = useState(() => getCachedSummaries() === null);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const applyResult = useCallback((result: PostsResult) => {
    setPosts(result.posts);
    setError(result.error);
    setLoading(false);
  }, []);

  const fetchPosts = useCallback(async (options?: { fresh?: boolean }) => {
    const fresh = options?.fresh ?? true;
    const seq = ++requestSeq.current;
    setLoading(true);
    const result = await loadPosts(fresh);
    if (requestSeq.current === seq) applyResult(result);
  }, [applyResult]);

  useEffect(() => {
    const seq = ++requestSeq.current;
    void loadPosts(false).then((result) => {
      if (requestSeq.current === seq) applyResult(result);
    });
    return () => { requestSeq.current += 1; };
  }, [applyResult]);

  const refetch = useCallback(() => fetchPosts({ fresh: true }), [fetchPosts]);

  return { posts, loading, fetchPosts, error, refetch };
}

export function usePost(id: string | undefined) {
  const resolveInitial = (postId: string | undefined): {
    post: BlogPost | null;
    loading: boolean;
    notFound: boolean;
  } => {
    if (!postId) return { post: null, loading: false, notFound: false };
    if (postId.startsWith('local_')) {
      const localPost = readLocalPosts().find((item) => item.id === postId) ?? null;
      return { post: localPost, loading: false, notFound: localPost === null };
    }
    const cached = getCachedPost(postId);
    return { post: cached, loading: cached === null, notFound: false };
  };

  const [state, setState] = useState<{
    id: string | undefined;
    post: BlogPost | null;
    loading: boolean;
    error: string | null;
    notFound: boolean;
  }>(() => ({
    id,
    ...resolveInitial(id),
    error: null,
  }));

  const currentPost = state.id === id ? state.post : resolveInitial(id).post;
  const currentLoading = state.id === id ? state.loading : resolveInitial(id).loading;
  const currentError = state.id === id ? state.error : null;
  const currentNotFound = state.id === id ? state.notFound : resolveInitial(id).notFound;

  const requestSeq = useRef(0);

  const refetch = useCallback(async () => {
    if (!id) return;
    const seq = ++requestSeq.current;
    setState((prev) => ({
      id,
      post: prev.id === id ? prev.post : null,
      loading: true,
      error: null,
      notFound: false,
    }));
    const result = await loadPostDetail(id, true);
    if (requestSeq.current === seq) {
      setState({ id, ...result, loading: false });
    }
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const seq = ++requestSeq.current;
    void loadPostDetail(id, false).then((result) => {
      if (requestSeq.current === seq) {
        setState({ id, ...result, loading: false });
      }
    });
    return () => { requestSeq.current += 1; };
  }, [id]);

  return {
    post: currentPost,
    loading: currentLoading,
    error: currentError,
    notFound: currentNotFound,
    refetch,
  };
}
