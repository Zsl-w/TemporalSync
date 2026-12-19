import 'dotenv/config';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createEdgeOneBlobBlogStore,
  createLocalFileBlogStore,
  detectImageTypeFromMagicBytes,
  type BlogStore,
} from '../shared/blog-store';
import { isSafeCoverUrl, isValidBlogId, normalizePost } from '../src/lib/blogPosts';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 15_000;
const SUPABASE_PAGE_SIZE = 100;

const MARKDOWN_IMAGE_PATTERN =
  /(!\[[^\]]*\]\()([ \t]*)(<[^>\r\n]+>|[^\s)]+)([ \t]*(?:"[^"]*"|'[^']*'|\([^)]*\))?[ \t]*)\)/g;
const HTML_IMG_TAG_PATTERN = /<img\b[^>]*>/gi;
const HTML_SRC_ATTR_PATTERN = /(\s+src\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i;

export type MigrationTarget = 'blob' | 'local';

export interface MigrateCliOptions {
  dryRun: boolean;
  target: MigrationTarget;
  storeName: string;
  projectId?: string;
  token?: string;
  localDir?: string;
  fromFile?: string;
  backupPath?: string;
  migrateImages: boolean;
}

export interface MigrationResult {
  totalPosts: number;
  migratedPosts: number;
  skippedPosts: number;
  imagesFound: number;
  imagesUploaded: number;
  imagesReused: number;
  imagesFailed: number;
  dryRun: boolean;
}

export interface RunBlogMigrationOptions {
  posts: unknown[];
  targetStore: BlogStore;
  dryRun?: boolean;
  migrateImages?: boolean;
  fetcher?: typeof fetch;
  onLog?: (msg: string) => void;
}

function isExternalHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/[\u0000-\u0020\u007f]/.test(trimmed)) return false;
  return true;
}

function unwrapAngleBrackets(raw: string): string {
  if (raw.startsWith('<') && raw.endsWith('>')) {
    return raw.slice(1, -1).trim();
  }
  return raw.trim();
}

function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<invalid-url>';
  }
}

export function parseCliArgs(
  argv: readonly string[],
  env: Record<string, string | undefined> = {},
): MigrateCliOptions {
  const options: MigrateCliOptions = {
    dryRun: false,
    target: 'blob',
    storeName: (env.BLOG_BLOB_STORE || '').trim() || 'blogs',
    projectId: (env.EDGEONE_PROJECT_ID || '').trim() || undefined,
    token: (env.EDGEONE_API_TOKEN || '').trim() || undefined,
    localDir: (env.LOCAL_BLOG_STORE_DIR || '').trim() || undefined,
    migrateImages: false,
  };

  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (arg === '--migrate-images') {
      options.migrateImages = true;
      continue;
    }
    if (arg.startsWith('--target=')) {
      const value = arg.slice('--target='.length).trim();
      if (value !== 'blob' && value !== 'local') {
        throw new Error(`Invalid --target value "${value}". Expected "blob" or "local".`);
      }
      options.target = value;
      continue;
    }
    if (arg.startsWith('--store=')) {
      const value = arg.slice('--store='.length).trim();
      if (!value) throw new Error('--store requires a non-empty store name.');
      options.storeName = value;
      continue;
    }
    if (arg.startsWith('--project-id=')) {
      const value = arg.slice('--project-id='.length).trim();
      if (!value) throw new Error('--project-id requires a non-empty value.');
      options.projectId = value;
      continue;
    }
    if (arg.startsWith('--token=')) {
      const value = arg.slice('--token='.length).trim();
      if (!value) throw new Error('--token requires a non-empty value.');
      options.token = value;
      continue;
    }
    if (arg.startsWith('--dir=')) {
      const value = arg.slice('--dir='.length).trim();
      if (!value) throw new Error('--dir requires a non-empty directory path.');
      options.localDir = value;
      continue;
    }
    if (arg.startsWith('--from-file=')) {
      const value = arg.slice('--from-file='.length).trim();
      if (!value) throw new Error('--from-file requires a file path.');
      options.fromFile = value;
      continue;
    }
    if (arg.startsWith('--backup=')) {
      const value = arg.slice('--backup='.length).trim();
      if (!value) throw new Error('--backup requires a file path.');
      options.backupPath = value;
      continue;
    }
    throw new Error(`Unknown CLI flag: ${arg}`);
  }

  return options;
}

export function extractExternalImageUrls(markdown: string): string[] {
  if (!markdown) return [];
  const seen = new Set<string>();
  const urls: string[] = [];

  const addIfExternal = (candidate: string | undefined) => {
    if (!candidate) return;
    const cleaned = unwrapAngleBrackets(candidate);
    if (!isExternalHttpUrl(cleaned) || seen.has(cleaned)) return;
    seen.add(cleaned);
    urls.push(cleaned);
  };

  for (const match of markdown.matchAll(MARKDOWN_IMAGE_PATTERN)) {
    addIfExternal(match[3]);
  }

  for (const tagMatch of markdown.matchAll(HTML_IMG_TAG_PATTERN)) {
    const srcMatch = tagMatch[0].match(HTML_SRC_ATTR_PATTERN);
    if (!srcMatch) continue;
    const src = srcMatch[2] ?? srcMatch[3] ?? srcMatch[4];
    addIfExternal(src);
  }

  return urls;
}

export function rewriteImageUrls(markdown: string, urlMap: ReadonlyMap<string, string>): string {
  if (!markdown || urlMap.size === 0) return markdown;

  const replacedMarkdown = markdown.replace(
    MARKDOWN_IMAGE_PATTERN,
    (fullMatch: string, prefix: string, leadingWs: string, rawDest: string, trailing: string) => {
      const cleaned = unwrapAngleBrackets(rawDest);
      const replacement = urlMap.get(cleaned);
      if (!replacement) return fullMatch;
      const wrapped = rawDest.startsWith('<') && rawDest.endsWith('>') ? `<${replacement}>` : replacement;
      return `${prefix}${leadingWs}${wrapped}${trailing})`;
    },
  );

  return replacedMarkdown.replace(HTML_IMG_TAG_PATTERN, (tag: string) =>
    tag.replace(
      HTML_SRC_ATTR_PATTERN,
      (attrMatch: string, prefix: string, doubleQuoted?: string, singleQuoted?: string, unquoted?: string) => {
        const original = doubleQuoted ?? singleQuoted ?? unquoted ?? '';
        const replacement = urlMap.get(original.trim());
        if (!replacement) return attrMatch;
        if (doubleQuoted !== undefined) return `${prefix}"${replacement}"`;
        if (singleQuoted !== undefined) return `${prefix}'${replacement}'`;
        return `${prefix}${replacement}`;
      },
    ),
  );
}

async function readResponseBytesWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Image exceeds ${maxBytes} bytes (Content-Length: ${declared})`);
    }
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new Error(`Image exceeds ${maxBytes} bytes`);
    }
    return new Uint8Array(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Image exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function downloadAndValidateImage(
  url: string,
  fetcher: typeof fetch,
): Promise<{ bytes: Uint8Array; contentType: string; ext: string }> {
  if (!isExternalHttpUrl(url)) {
    throw new Error('Only http/https image URLs are supported');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);

  try {
    const response = await fetcher(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const bytes = await readResponseBytesWithLimit(response, MAX_IMAGE_BYTES);
    if (bytes.byteLength === 0) {
      throw new Error('Empty image body');
    }
    const detected = detectImageTypeFromMagicBytes(bytes);
    if (!detected) {
      throw new Error('Unsupported or invalid image magic bytes');
    }
    return { bytes, contentType: detected.contentType, ext: detected.ext };
  } finally {
    clearTimeout(timer);
  }
}

export async function runBlogMigration(options: RunBlogMigrationOptions): Promise<MigrationResult> {
  const dryRun = options.dryRun === true;
  const migrateImages = options.migrateImages === true;
  const fetcher = options.fetcher ?? fetch;
  const log = options.onLog ?? (() => undefined);

  const result: MigrationResult = {
    totalPosts: options.posts.length,
    migratedPosts: 0,
    skippedPosts: 0,
    imagesFound: 0,
    imagesUploaded: 0,
    imagesReused: 0,
    imagesFailed: 0,
    dryRun,
  };

  const urlMap = new Map<string, string>();
  const discoveredUrls = new Set<string>();
  const failedUrls = new Set<string>();

  for (const rawPost of options.posts) {
    const normalized = normalizePost(rawPost);
    if (!normalized || !isValidBlogId(normalized.id)) {
      result.skippedPosts += 1;
      log(`[skip] Invalid post record or blog id.`);
      continue;
    }

    const rawRecord = rawPost as Record<string, unknown>;
    const explicitCoverUrl = isSafeCoverUrl(rawRecord.coverUrl);

    const candidateUrls = migrateImages ? extractExternalImageUrls(normalized.content) : [];
    if (migrateImages && explicitCoverUrl && isExternalHttpUrl(explicitCoverUrl) && !candidateUrls.includes(explicitCoverUrl)) {
      candidateUrls.push(explicitCoverUrl);
    }

    if (migrateImages) {
      for (const url of candidateUrls) {
        if (!discoveredUrls.has(url)) {
          discoveredUrls.add(url);
          result.imagesFound += 1;
        }
        if (dryRun || urlMap.has(url) || failedUrls.has(url)) {
          continue;
        }
        try {
          const downloaded = await downloadAndValidateImage(url, fetcher);
          const hash = createHash('sha256').update(downloaded.bytes).digest('hex').slice(0, 16);
          const key = `${hash}.${downloaded.ext}`;
          const existing = await options.targetStore.getMedia(key);
          if (existing) {
            result.imagesReused += 1;
            log(`[image] Reused existing media/${key}`);
          } else {
            await options.targetStore.putMedia(key, downloaded.bytes, downloaded.contentType);
            result.imagesUploaded += 1;
            log(`[image] Uploaded media/${key} (${downloaded.contentType}, ${downloaded.bytes.byteLength} B)`);
          }
          urlMap.set(url, `/api/blogs/media/${key}`);
        } catch (error) {
          failedUrls.add(url);
          result.imagesFailed += 1;
          const reason = error instanceof Error ? error.message : String(error);
          log(`[warn] Image migration failed for ${sanitizeUrlForLog(url)}: ${reason}; keeping original URL.`);
        }
      }
    }

    const rewrittenContent = migrateImages && urlMap.size > 0
      ? rewriteImageUrls(normalized.content, urlMap)
      : normalized.content;

    const rewrittenCoverUrl = explicitCoverUrl
      ? (migrateImages ? (urlMap.get(explicitCoverUrl) ?? explicitCoverUrl) : explicitCoverUrl)
      : undefined;

    const finalPost = normalizePost({
      ...rawRecord,
      id: normalized.id,
      title: normalized.title,
      summary: normalized.summary,
      tags: normalized.tags,
      content: rewrittenContent,
      coverUrl: rewrittenCoverUrl,
      readTime: undefined,
      userId: normalized.userId,
      userName: normalized.userName,
      createdAt: normalized.createdAt,
      updatedAt: normalized.updatedAt,
    });

    if (!finalPost || !isValidBlogId(finalPost.id)) {
      result.skippedPosts += 1;
      log(`[skip] Post failed normalization after rewrite.`);
      continue;
    }

    if (dryRun) {
      result.migratedPosts += 1;
      log(`[dry-run] Would save post "${finalPost.id}" (${finalPost.title || 'Untitled'})`);
      continue;
    }

    await options.targetStore.savePost(finalPost);
    result.migratedPosts += 1;
    log(`[post] Saved "${finalPost.id}" (${finalPost.title || 'Untitled'})`);
  }

  return result;
}

async function exportPostsFromSupabase(env: Record<string, string | undefined>): Promise<unknown[]> {
  const rawUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!rawUrl || !anonKey) {
    throw new Error(
      'Missing SUPABASE_URL (or VITE_SUPABASE_URL) and/or SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY). '
      + 'Set them in environment or pass --from-file=<path>.',
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL.');
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('SUPABASE_URL must use https:// or http://.');
  }

  const baseUrl = rawUrl.replace(/\/+$/, '');
  const allRows: unknown[] = [];
  let offset = 0;

  while (true) {
    const endpoint = `${baseUrl}/rest/v1/blogs`
      + '?select=id,title,summary,tags,content,userId,userName,createdAt,updatedAt'
      + `&order=createdAt.desc&limit=${SUPABASE_PAGE_SIZE}&offset=${offset}`;

    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Supabase REST export failed with HTTP ${response.status} at offset ${offset}.`);
    }

    const page: unknown = await response.json();
    if (!Array.isArray(page)) {
      throw new Error(`Supabase REST export returned a non-array response at offset ${offset}.`);
    }

    allRows.push(...page);
    if (page.length < SUPABASE_PAGE_SIZE) {
      break;
    }
    offset += SUPABASE_PAGE_SIZE;
  }

  return allRows;
}

async function loadPostsFromFile(filePath: string): Promise<unknown[]> {
  const resolved = path.resolve(filePath);
  const raw = await readFile(resolved, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Input file ${filePath} must contain a JSON array of blog posts.`);
  }
  return parsed;
}

async function writeBackupFile(filePath: string, posts: unknown[]): Promise<void> {
  const resolved = path.resolve(filePath);
  await mkdir(path.dirname(resolved), { recursive: true });
  await writeFile(resolved, JSON.stringify(posts, null, 2), 'utf8');
}

function createTargetStore(options: MigrateCliOptions): BlogStore {
  if (options.target === 'local') {
    const dir = options.localDir || path.join(process.cwd(), '.local-blog-store');
    return createLocalFileBlogStore(dir);
  }

  if (!options.projectId || !options.token) {
    throw new Error(
      'Missing EDGEONE_PROJECT_ID and/or EDGEONE_API_TOKEN for --target=blob. '
      + 'Set them in .env or pass --project-id=... --token=..., or use --target=local.',
    );
  }

  return createEdgeOneBlobBlogStore({
    storeName: options.storeName,
    projectId: options.projectId,
    token: options.token,
  });
}

function createNoopDryRunStore(): BlogStore {
  return {
    async listSummaries() { return []; },
    async getPost() { return null; },
    async savePost(post) { return post; },
    async deletePost() { return false; },
    async putMedia() { return undefined; },
    async getMedia() { return null; },
  };
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2), process.env);
  const log = (msg: string) => console.log(`[migrate-blogs] ${msg}`);

  const sourcePosts = options.fromFile
    ? await loadPostsFromFile(options.fromFile)
    : await exportPostsFromSupabase(process.env);

  log(`Loaded ${sourcePosts.length} post(s) from ${options.fromFile ? `file "${options.fromFile}"` : 'Supabase REST API'}.`);

  if (options.backupPath) {
    await writeBackupFile(options.backupPath, sourcePosts);
    log(`Wrote backup snapshot to "${options.backupPath}".`);
  }

  const targetStore = options.dryRun
    ? createNoopDryRunStore()
    : createTargetStore(options);

  if (!options.dryRun) {
    log(
      options.target === 'local'
        ? `Target: local file store (${options.localDir || '.local-blog-store'})`
        : `Target: EdgeOne Blob store "${options.storeName}"`,
    );
  }

  const result = await runBlogMigration({
    posts: sourcePosts,
    targetStore,
    dryRun: options.dryRun,
    migrateImages: options.migrateImages,
    onLog: log,
  });

  log(
    `Summary: total=${result.totalPosts}, migrated=${result.migratedPosts}, skipped=${result.skippedPosts}, `
    + `imagesFound=${result.imagesFound}, imagesUploaded=${result.imagesUploaded}, `
    + `imagesReused=${result.imagesReused}, imagesFailed=${result.imagesFailed}, dryRun=${result.dryRun}`,
  );
}

const isDirectRun = process.argv[1] !== undefined
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[migrate-blogs] Failed: ${message}`);
    process.exitCode = 1;
  });
}
