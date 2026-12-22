import {
  normalizePost,
  normalizePostSummary,
  type BlogPost,
  type BlogPostSummary,
} from '../lib/blogPosts';

export class BlogApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'BlogApiError';
    this.status = status;
  }
}

export interface BlogPostInput {
  title: string;
  summary?: string;
  tags?: string[];
  content: string;
  createdAt?: string;
  userName?: string;
}

export interface BlogAdminAuthStatus {
  authenticated: boolean;
  configured: boolean;
}

export interface UploadedBlogMedia {
  key: string;
  url: string;
  contentType: string;
  size: number;
}

async function throwBlogApiError(response: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === 'string' && payload.error.trim()) {
      message = payload.error.trim();
    }
  } catch {
    // Keep fallback error message when body is not JSON.
  }
  throw new BlogApiError(message, response.status);
}

function parseBlogPost(payload: unknown): BlogPost {
  const post = normalizePost(payload);
  if (!post) {
    throw new BlogApiError('Invalid blog post response.', 502);
  }
  return post;
}

export async function fetchBlogSummaries(options?: { fresh?: boolean }): Promise<BlogPostSummary[]> {
  const fresh = Boolean(options?.fresh);
  const url = fresh ? '/api/blogs?fresh=1' : '/api/blogs';
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...(fresh ? { cache: 'no-store' as const } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Failed to fetch blog posts.');
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) {
    throw new BlogApiError('Invalid blog list response.', 502);
  }
  return payload
    .map(normalizePostSummary)
    .filter((summary): summary is BlogPostSummary => summary !== null);
}

export async function fetchBlogPost(id: string, options?: { fresh?: boolean }): Promise<BlogPost> {
  const fresh = Boolean(options?.fresh);
  const url = `/api/blogs/${encodeURIComponent(id)}${fresh ? '?fresh=1' : ''}`;
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...(fresh ? { cache: 'no-store' as const } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Failed to fetch blog post.');
  const payload: unknown = await response.json();
  return parseBlogPost(payload);
}

export async function getBlogAdminAuth(): Promise<BlogAdminAuthStatus> {
  const response = await fetch('/api/blogs/admin/auth', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Failed to check admin session.');
  const payload = (await response.json()) as { authenticated?: unknown; configured?: unknown };
  return {
    authenticated: Boolean(payload.authenticated),
    configured: Boolean(payload.configured),
  };
}

export async function loginBlogAdmin(passcode: string): Promise<void> {
  const response = await fetch('/api/blogs/admin/auth', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Admin login failed.');
}

export async function logoutBlogAdmin(): Promise<void> {
  const response = await fetch('/api/blogs/admin/auth', {
    method: 'DELETE',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Sign out failed.');
}

export async function createBlogPost(input: BlogPostInput): Promise<BlogPost> {
  const response = await fetch('/api/blogs', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Failed to publish blog post.');
  const payload: unknown = await response.json();
  return parseBlogPost(payload);
}

export async function updateBlogPost(id: string, input: BlogPostInput): Promise<BlogPost> {
  const response = await fetch(`/api/blogs/${encodeURIComponent(id)}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Failed to update blog post.');
  const payload: unknown = await response.json();
  return parseBlogPost(payload);
}

export async function deleteBlogPost(id: string): Promise<void> {
  const response = await fetch(`/api/blogs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Failed to delete blog post.');
}

export interface BlogPostViewResult {
  id: string;
  views: number;
  counted: boolean;
}

export async function recordBlogPostView(id: string): Promise<BlogPostViewResult | null> {
  try {
    const response = await fetch(`/api/blogs/${encodeURIComponent(id)}/view`, {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { id?: unknown; views?: unknown; counted?: unknown };
    if (typeof payload.id !== 'string' || typeof payload.views !== 'number' || !Number.isFinite(payload.views)) {
      return null;
    }
    return {
      id: payload.id,
      views: Math.max(0, Math.floor(payload.views)),
      counted: Boolean(payload.counted),
    };
  } catch {
    return null;
  }
}

export async function uploadBlogImage(file: File): Promise<UploadedBlogMedia> {
  const response = await fetch('/api/blogs/media', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': file.type },
    body: file,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) return throwBlogApiError(response, 'Failed to upload image.');
  const payload = (await response.json()) as Partial<UploadedBlogMedia>;
  if (
    typeof payload.key !== 'string'
    || typeof payload.url !== 'string'
    || typeof payload.contentType !== 'string'
    || typeof payload.size !== 'number'
  ) {
    throw new BlogApiError('Invalid image upload response.', 502);
  }
  return {
    key: payload.key,
    url: payload.url,
    contentType: payload.contentType,
    size: payload.size,
  };
}
