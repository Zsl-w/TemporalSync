import { useState, useEffect, useCallback } from 'react';
import { getCollection } from '../lib/supabase';
import { normalizePost, parseStoredPosts, type BlogPost } from '../lib/blogPosts';

export type { BlogPost } from '../lib/blogPosts';

const CACHE_TTL = 5 * 60 * 1000;
type PostsResult = { posts: BlogPost[]; error: string | null };
let cache: { posts: BlogPost[]; updatedAt: number } | null = null;
let inFlightPromise: Promise<PostsResult> | null = null;

function getCachedPosts() {
  return cache && Date.now() - cache.updatedAt < CACHE_TTL ? cache.posts : null;
}

function readLocalPosts() {
  try {
    return parseStoredPosts(localStorage.getItem('ts-local-blogs'));
  } catch {
    return [];
  }
}

function loadPosts(force = false): Promise<PostsResult> {
  if (inFlightPromise) return inFlightPromise;
  const cached = force ? null : getCachedPosts();
  if (cached) return Promise.resolve({ posts: cached, error: null });

  inFlightPromise = (async () => {
    let remotePosts: BlogPost[] = [];
    let error: string | null = null;
    try {
      const data = await getCollection('blogs');
      remotePosts = data.map(normalizePost).filter((post): post is BlogPost => post !== null);
    } catch (e) {
      error = e instanceof Error ? e.message || 'Failed to load posts' : 'Failed to load posts';
    }

    const localPosts = readLocalPosts();
    const localIds = new Set(localPosts.map((post) => post.id));
    const posts = [...localPosts, ...remotePosts.filter((post) => !localIds.has(post.id))];
    posts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    if (error === null) cache = { posts, updatedAt: Date.now() };
    return { posts, error };
  })().finally(() => {
    inFlightPromise = null;
  });

  return inFlightPromise;
}

export function usePosts() {
  const [posts, setPosts] = useState<BlogPost[]>(() => getCachedPosts() ?? []);
  const [loading, setLoading] = useState(() => getCachedPosts() === null);
  const [error, setError] = useState<string | null>(null);

  const applyResult = useCallback((result: PostsResult) => {
    setPosts(result.posts);
    setError(result.error);
    setLoading(false);
  }, []);

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    applyResult(await loadPosts(true));
  }, [applyResult]);

  useEffect(() => {
    let active = true;
    void loadPosts().then((result) => {
      if (active) applyResult(result);
    });
    return () => { active = false; };
  }, [applyResult]);

  return { posts, loading, fetchPosts, error, refetch: fetchPosts };
}
