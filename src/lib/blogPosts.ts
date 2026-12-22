import { extractSafeCoverUrl, getReadTime } from '../../shared/markdown-text';

export interface BlogPostSummary {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  coverUrl: string | null;
  readTime: string;
  views?: number;
  userId: string;
  userName: string;
  createdAt: string;
  updatedAt: string;
}

export interface BlogPost extends BlogPostSummary {
  content: string;
}

const BLOG_ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;
const RESERVED_BLOG_IDS = new Set(['admin', 'media']);

function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function readTags(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : [];
}

function readViews(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

export function formatViewCount(views: number): string {
  const safe = Number.isFinite(views) && views > 0 ? Math.floor(views) : 0;
  if (safe < 1000) return String(safe);
  const compact = (safe / 1000).toFixed(1);
  return `${compact.endsWith('.0') ? compact.slice(0, -2) : compact}k`;
}

export function isValidBlogId(id: string): boolean {
  return BLOG_ID_PATTERN.test(id) && !RESERVED_BLOG_IDS.has(id);
}

export function isSafeCoverUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (!url) return null;
  if (!/^(?:https?:\/\/|\/)/i.test(url)) return null;
  if (/[\u0000-\u0020\u007f]/.test(url)) return null;
  if (/\\/.test(url) || /^\/\//.test(url)) return null;
  return url;
}

export function normalizePostSummary(value: unknown): BlogPostSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const doc = value as Record<string, unknown>;
  const id = readString(doc._id) || readString(doc.id);
  if (!id) return null;

  const createdAt = readString(doc.createdAt, new Date().toISOString());
  const readTime = typeof doc.readTime === 'string' && doc.readTime.trim()
    ? doc.readTime.trim()
    : '1 min read';
  const views = readViews(doc.views);

  return {
    id,
    title: readString(doc.title),
    summary: readString(doc.summary),
    tags: readTags(doc.tags),
    coverUrl: isSafeCoverUrl(doc.coverUrl),
    readTime,
    ...(views !== undefined ? { views } : {}),
    userId: readString(doc.userId),
    userName: readString(doc.userName, 'Anonymous'),
    createdAt,
    updatedAt: readString(doc.updatedAt, createdAt),
  };
}

export function normalizePost(value: unknown): BlogPost | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const doc = value as Record<string, unknown>;
  const id = readString(doc._id) || readString(doc.id);
  if (!id) return null;

  const content = readString(doc.content);
  const createdAt = readString(doc.createdAt, new Date().toISOString());
  const explicitReadTime = typeof doc.readTime === 'string' ? doc.readTime.trim() : '';
  const views = readViews(doc.views);

  return {
    id,
    title: readString(doc.title),
    summary: readString(doc.summary),
    tags: readTags(doc.tags),
    coverUrl: isSafeCoverUrl(doc.coverUrl) ?? extractSafeCoverUrl(content),
    readTime: explicitReadTime || getReadTime(content, false),
    ...(views !== undefined ? { views } : {}),
    content,
    userId: readString(doc.userId),
    userName: readString(doc.userName, 'Anonymous'),
    createdAt,
    updatedAt: readString(doc.updatedAt, createdAt),
  };
}

export function toBlogPostSummary(post: BlogPost): BlogPostSummary {
  return {
    id: post.id,
    title: post.title,
    summary: post.summary,
    tags: [...post.tags],
    coverUrl: post.coverUrl,
    readTime: post.readTime,
    ...(post.views !== undefined ? { views: post.views } : {}),
    userId: post.userId,
    userName: post.userName,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };
}

export function parseStoredPosts(raw: string | null): BlogPost[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map(normalizePost).filter((post): post is BlogPost => post !== null)
      : [];
  } catch {
    return [];
  }
}
