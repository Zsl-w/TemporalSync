export type PaperSourceType = 'local' | 'arxiv' | 'doi' | 'sample';

export type CitationStyle = 'bibtex' | 'apa' | 'ieee' | 'gbt7714';

export type ReaderAiMode = 'guide' | 'mindmap' | 'translate' | 'explain' | 'chat' | 'glossary' | 'layout_audit';

export interface LayoutAuditBlockInput {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  col?: number;
  fs: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  role: string;
  head: string;
  tail?: string;
  lines?: string[];
}

export interface LayoutAuditSplit {
  id: string;
  afterLine: number;
  roles: [string, string];
}

export interface LayoutAuditResult {
  merges: string[][];
  splits: LayoutAuditSplit[];
  roles: Record<string, string>;
  order: string[];
}

export interface GlossaryTerm {
  en: string;
  zh: string;
  acronym?: string;
}

export interface PaperGlossary {
  domain: string;
  terms: GlossaryTerm[];
}

export interface ResolvedPaperMetadata {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  abstract?: string;
  pdfUrl?: string;
  source: 'arxiv' | 'doi';
  bibtex: string;
}

export interface ReaderGuideSection {
  key: string;
  title: string;
  summary: string;
  bullets: string[];
  pages: number[];
}

export interface ReaderGuide {
  title: string;
  oneLiner: string;
  sections: ReaderGuideSection[];
  keyConcepts: { term: string; explanation: string; page?: number }[];
}

export interface MindMapNode {
  id: string;
  label: string;
  summary?: string;
  page?: number;
  children?: MindMapNode[];
}

export interface ReaderChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface TranslateParagraphItem {
  id: string;
  text: string;
  role?: string;
  prevContext?: string;
  nextContext?: string;
}

export interface ReaderAiInput {
  mode: ReaderAiMode;
  paperTitle: string;
  excerpt: string;
  selection: string;
  question: string;
  paragraphs: string[];
  items?: TranslateParagraphItem[];
  domain?: string;
  glossary?: GlossaryTerm[];
  auditBlocks?: LayoutAuditBlockInput[];
  pageNumber?: number;
  history: ReaderChatTurn[];
}

const ALLOWED_PDF_HOSTS = new Set([
  'arxiv.org',
  'export.arxiv.org',
  'journals.plos.org',
  'europepmc.org',
  'pmc.ncbi.nlm.nih.gov',
  'www.biorxiv.org',
  'www.medrxiv.org',
]);

const ARXIV_ID_RE = /^(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?)$/i;
const DOI_RE = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
const ALLOWED_MODES = new Set<ReaderAiMode>(['guide', 'mindmap', 'translate', 'explain', 'chat', 'glossary', 'layout_audit']);
const ALLOWED_LAYOUT_ROLES = new Set([
  'title', 'heading', 'heading1', 'heading2', 'heading3', 'abstract', 'body',
  'caption', 'footnote', 'appendix_heading', 'glossary', 'author',
  'header_footer', 'formula', 'table_cell', 'figure_label', 'reference', 'skip',
]);
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeObjectKey(key: string): boolean {
  return key.length > 0 && !FORBIDDEN_OBJECT_KEYS.has(key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return match ? match[1].trim() : trimmed;
}

function normalizeString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function normalizePageList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const pages: number[] = [];
  for (const item of value) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 1 && item <= 9999 && !pages.includes(item)) {
      pages.push(item);
    }
    if (pages.length >= 12) break;
  }
  return pages;
}

export function parsePaperIdentifier(raw: string): { kind: 'arxiv'; id: string } | { kind: 'doi'; id: string } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) throw new Error('Invalid paper identifier');

  let candidate = trimmed.replace(/^arxiv:\s*/i, '').replace(/^doi:\s*/i, '');

  if (/^https?:\/\//i.test(candidate)) {
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new Error('Invalid URL');
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'arxiv.org' || host === 'export.arxiv.org') {
      const pathMatch = parsed.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?$/i);
      if (!pathMatch) throw new Error('Invalid arXiv URL');
      candidate = pathMatch[1];
    } else if (host === 'doi.org' || host === 'dx.doi.org') {
      try {
        candidate = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      } catch {
        throw new Error('Invalid DOI URL encoding');
      }
    } else {
      throw new Error('Unsupported identifier URL host');
    }
  }

  candidate = candidate.replace(/\.pdf$/i, '').trim();
  if (ARXIV_ID_RE.test(candidate)) {
    return { kind: 'arxiv', id: candidate };
  }
  if (DOI_RE.test(candidate)) {
    return { kind: 'doi', id: candidate };
  }
  throw new Error('Enter a valid arXiv ID (e.g. 1706.03762) or DOI (e.g. 10.1371/journal.pone.0271845).');
}

export function isAllowedPdfUrl(raw: string): boolean {
  if (!raw || raw.length > 1000) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    return ALLOWED_PDF_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function parseReaderAiInput(body: unknown): ReaderAiInput {
  if (!isRecord(body)) throw new Error('Invalid request body');
  const mode = body.mode;
  if (typeof mode !== 'string' || !ALLOWED_MODES.has(mode as ReaderAiMode)) {
    throw new Error('Unsupported AI mode');
  }

  const paperTitle = normalizeString(body.paperTitle, 300) || 'Untitled Paper';
  const excerpt = normalizeString(body.excerpt, 14_000);
  const selection = normalizeString(body.selection, 4_000);
  const question = normalizeString(body.question, 1_000);

  const paragraphs: string[] = [];
  if (Array.isArray(body.paragraphs)) {
    for (const item of body.paragraphs.slice(0, 24)) {
      if (typeof item !== 'string') throw new Error('Invalid paragraph entry');
      const cleaned = item.trim().slice(0, 6_000);
      if (cleaned) paragraphs.push(cleaned);
    }
  }

  const items: TranslateParagraphItem[] = [];
  if (Array.isArray(body.items)) {
    for (const entry of body.items.slice(0, 24)) {
      if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.text !== 'string') {
        throw new Error('Invalid translate item');
      }
      const id = entry.id.trim().slice(0, 64);
      const text = entry.text.trim().slice(0, 8_000);
      const role = typeof entry.role === 'string' ? entry.role.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40) : '';
      const prevContext = typeof entry.prevContext === 'string' ? entry.prevContext.trim().slice(0, 240) : '';
      const nextContext = typeof entry.nextContext === 'string' ? entry.nextContext.trim().slice(0, 240) : '';
      if (id && text) {
        items.push({
          id,
          text,
          ...(role ? { role } : {}),
          ...(prevContext ? { prevContext } : {}),
          ...(nextContext ? { nextContext } : {}),
        });
      }
    }
  }

  const history: ReaderChatTurn[] = [];
  if (Array.isArray(body.history)) {
    for (const turn of body.history.slice(-6)) {
      if (!isRecord(turn)) continue;
      if ((turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string') {
        const content = turn.content.trim().slice(0, 1_200);
        if (content) history.push({ role: turn.role, content });
      }
    }
  }

  const domain = normalizeString(body.domain, 120);
  const glossary: GlossaryTerm[] = [];
  if (Array.isArray(body.glossary)) {
    for (const entry of body.glossary.slice(0, 40)) {
      if (!isRecord(entry) || typeof entry.en !== 'string' || typeof entry.zh !== 'string') continue;
      const en = entry.en.trim().slice(0, 120);
      const zh = entry.zh.trim().slice(0, 120);
      const acronym = typeof entry.acronym === 'string' ? entry.acronym.trim().slice(0, 32) : '';
      if (en && zh) glossary.push({ en, zh, ...(acronym ? { acronym } : {}) });
    }
  }

  const auditBlocks: LayoutAuditBlockInput[] = [];
  if (Array.isArray(body.auditBlocks)) {
    const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
      return Math.round(Math.min(max, Math.max(min, n)));
    };
    for (const entry of body.auditBlocks.slice(0, 80)) {
      if (!isRecord(entry) || typeof entry.id !== 'string') continue;
      const id = entry.id.trim().slice(0, 64);
      if (!id) continue;
      const head = normalizeString(entry.head, 160);
      const tail = normalizeString(entry.tail, 80);
      const role = normalizeString(entry.role, 32) || 'body';
      const color = normalizeString(entry.color, 16);
      const lines = Array.isArray(entry.lines)
        ? entry.lines
          .slice(0, 6)
          .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
          .map((l) => l.trim().slice(0, 120))
        : [];
      const col = typeof entry.col === 'number' && Number.isInteger(entry.col) && entry.col >= 0 && entry.col <= 8
        ? entry.col
        : undefined;
      auditBlocks.push({
        id,
        x: clampNum(entry.x, 0, 1000, 0),
        y: clampNum(entry.y, 0, 1000, 0),
        w: clampNum(entry.w, 1, 1000, 100),
        h: clampNum(entry.h, 1, 1000, 20),
        ...(col !== undefined ? { col } : {}),
        fs: clampNum(entry.fs, 1, 120, 12),
        ...(entry.bold === true ? { bold: true } : {}),
        ...(entry.italic === true ? { italic: true } : {}),
        ...(color ? { color } : {}),
        role,
        head,
        ...(tail ? { tail } : {}),
        ...(lines.length ? { lines } : {}),
      });
    }
  }
  const pageNumber = typeof body.pageNumber === 'number' && Number.isInteger(body.pageNumber) && body.pageNumber >= 1 && body.pageNumber <= 9999
    ? body.pageNumber
    : undefined;

  if (mode === 'guide' || mode === 'mindmap' || mode === 'glossary') {
    if (!excerpt) throw new Error('Paper excerpt is required');
  } else if (mode === 'translate') {
    if (!items.length && !paragraphs.length && !selection) throw new Error('Text to translate is required');
  } else if (mode === 'explain') {
    if (!selection) throw new Error('Selected text is required');
  } else if (mode === 'chat') {
    if (!question) throw new Error('Question is required');
  } else if (mode === 'layout_audit') {
    if (!auditBlocks.length) throw new Error('Audit blocks are required');
  }

  return {
    mode: mode as ReaderAiMode,
    paperTitle,
    excerpt,
    selection,
    question,
    paragraphs,
    ...(items.length ? { items } : {}),
    ...(domain ? { domain } : {}),
    ...(glossary.length ? { glossary } : {}),
    ...(auditBlocks.length ? { auditBlocks } : {}),
    ...(pageNumber !== undefined ? { pageNumber } : {}),
    history,
  };
}

export function parseLayoutAuditJson(text: string): LayoutAuditResult {
  const cleaned = stripJsonFence(text);
  const parsed: unknown = JSON.parse(cleaned);
  if (!isRecord(parsed)) {
    return { merges: [], splits: [], roles: {}, order: [] };
  }

  const merges: string[][] = [];
  if (Array.isArray(parsed.merges)) {
    for (const group of parsed.merges.slice(0, 40)) {
      if (!Array.isArray(group)) continue;
      const ids = group
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim().slice(0, 64));
      if (ids.length >= 2) merges.push(Array.from(new Set(ids)));
    }
  }

  const splits: LayoutAuditSplit[] = [];
  if (Array.isArray(parsed.splits)) {
    for (const item of parsed.splits.slice(0, 40)) {
      if (!isRecord(item) || typeof item.id !== 'string') continue;
      const id = item.id.trim().slice(0, 64);
      const afterLine = typeof item.afterLine === 'number' && Number.isInteger(item.afterLine) && item.afterLine >= 1
        ? item.afterLine
        : 0;
      const rolesRaw = Array.isArray(item.roles) ? item.roles : [];
      const r0 = typeof rolesRaw[0] === 'string' ? rolesRaw[0].trim().slice(0, 32) : 'heading2';
      const r1 = typeof rolesRaw[1] === 'string' ? rolesRaw[1].trim().slice(0, 32) : 'body';
      if (isSafeObjectKey(id) && afterLine >= 1 && ALLOWED_LAYOUT_ROLES.has(r0) && ALLOWED_LAYOUT_ROLES.has(r1)) {
        splits.push({ id, afterLine, roles: [r0, r1] });
      }
    }
  }

  const roles: Record<string, string> = {};
  if (isRecord(parsed.roles)) {
    for (const [key, val] of Object.entries(parsed.roles).slice(0, 80)) {
      if (typeof val !== 'string') continue;
      const safeKey = key.trim().slice(0, 64);
      const safeRole = val.trim().slice(0, 32);
      if (isSafeObjectKey(safeKey) && ALLOWED_LAYOUT_ROLES.has(safeRole)) {
        roles[safeKey] = safeRole;
      }
    }
  }

  const order: string[] = [];
  if (Array.isArray(parsed.order)) {
    for (const id of parsed.order.slice(0, 80)) {
      if (typeof id !== 'string') continue;
      const safeId = id.trim().slice(0, 64);
      if (isSafeObjectKey(safeId) && !order.includes(safeId)) {
        order.push(safeId);
      }
    }
  }

  return { merges, splits, roles, order };
}

export function parseGuideJson(text: string): ReaderGuide {
  const parsed: unknown = JSON.parse(stripJsonFence(text));
  if (!isRecord(parsed)) throw new Error('Invalid guide JSON');

  const title = normalizeString(parsed.title, 300) || 'Paper Reading Guide';
  const oneLiner = normalizeString(parsed.oneLiner, 600);
  if (!oneLiner || !Array.isArray(parsed.sections) || !parsed.sections.length) {
    throw new Error('Incomplete guide payload');
  }

  const sections: ReaderGuideSection[] = parsed.sections.slice(0, 6).map((item, idx) => {
    if (!isRecord(item)) throw new Error('Invalid guide section');
    const secTitle = normalizeString(item.title, 120) || `Section ${idx + 1}`;
    const summary = normalizeString(item.summary, 1_500);
    if (!summary) throw new Error('Empty guide section summary');
    const bullets = Array.isArray(item.bullets)
      ? item.bullets.filter((b): b is string => typeof b === 'string' && b.trim().length > 0).map((b) => b.trim().slice(0, 400)).slice(0, 6)
      : [];
    return {
      key: normalizeString(item.key, 40) || `sec-${idx + 1}`,
      title: secTitle,
      summary,
      bullets,
      pages: normalizePageList(item.pages),
    };
  });

  const keyConcepts = Array.isArray(parsed.keyConcepts)
    ? parsed.keyConcepts
      .filter((c): c is Record<string, unknown> => isRecord(c) && typeof c.term === 'string' && typeof c.explanation === 'string')
      .slice(0, 8)
      .map((c) => ({
        term: (c.term as string).trim().slice(0, 120),
        explanation: (c.explanation as string).trim().slice(0, 400),
        ...(typeof c.page === 'number' && Number.isInteger(c.page) && c.page >= 1 ? { page: c.page } : {}),
      }))
    : [];

  return { title, oneLiner, sections, keyConcepts };
}

function sanitizeMindMapNode(raw: unknown, depth: number, counter: { value: number }): MindMapNode {
  if (!isRecord(raw) || typeof raw.label !== 'string' || !raw.label.trim()) {
    throw new Error('Invalid mind map node');
  }
  const node: MindMapNode = {
    id: normalizeString(raw.id, 60) || `node-${++counter.value}`,
    label: raw.label.trim().slice(0, 160),
    ...(typeof raw.summary === 'string' && raw.summary.trim() ? { summary: raw.summary.trim().slice(0, 320) } : {}),
    ...(typeof raw.page === 'number' && Number.isInteger(raw.page) && raw.page >= 1 && raw.page <= 9999 ? { page: raw.page } : {}),
  };
  if (depth < 4 && Array.isArray(raw.children) && raw.children.length > 0) {
    node.children = raw.children.slice(0, 10).map((child) => sanitizeMindMapNode(child, depth + 1, counter));
  }
  return node;
}

export function parseMindMapJson(text: string): MindMapNode {
  const parsed: unknown = JSON.parse(stripJsonFence(text));
  const root = isRecord(parsed) && isRecord(parsed.root) ? parsed.root : parsed;
  return sanitizeMindMapNode(root, 0, { value: 0 });
}

export function parseTranslationJson(text: string, expectedLength?: number): { translations: string[] } {
  const parsed: unknown = JSON.parse(stripJsonFence(text));
  if (!isRecord(parsed) || !Array.isArray(parsed.translations)) {
    throw new Error('Invalid translation payload');
  }
  const translations = parsed.translations.map((item) => {
    if (typeof item !== 'string') throw new Error('Invalid translated paragraph');
    return item.trim();
  });
  if (expectedLength !== undefined && translations.length !== expectedLength) {
    throw new Error('Translation count mismatch');
  }
  return { translations };
}

export function parseKeyedTranslationJson(
  text: string,
  expectedIds: string[],
): { translationsById: Record<string, string> } {
  const parsed: unknown = JSON.parse(stripJsonFence(text));
  if (!isRecord(parsed)) throw new Error('Invalid keyed translation payload');
  const rawTranslations = parsed.translations ?? parsed;

  const translationsById: Record<string, string> = {};
  if (isRecord(rawTranslations)) {
    for (const id of expectedIds) {
      const value = rawTranslations[id];
      if (typeof value === 'string' && value.trim()) {
        translationsById[id] = value.trim();
      }
    }
    return { translationsById };
  }

  if (Array.isArray(rawTranslations)) {
    for (let i = 0; i < expectedIds.length; i++) {
      const value = rawTranslations[i];
      if (typeof value === 'string' && value.trim()) {
        translationsById[expectedIds[i]] = value.trim();
      }
    }
    return { translationsById };
  }

  throw new Error('Invalid keyed translation payload');
}

export function parseGlossaryJson(text: string): PaperGlossary {
  const parsed: unknown = JSON.parse(stripJsonFence(text));
  if (!isRecord(parsed)) throw new Error('Invalid glossary payload');
  const domain = normalizeString(parsed.domain, 120) || 'Scientific Literature';
  const rawTerms = Array.isArray(parsed.terms) ? parsed.terms : [];
  const terms: GlossaryTerm[] = [];
  for (const item of rawTerms.slice(0, 35)) {
    if (!isRecord(item) || typeof item.en !== 'string' || typeof item.zh !== 'string') continue;
    const en = item.en.trim().slice(0, 120);
    const zh = item.zh.trim().slice(0, 120);
    const acronym = typeof item.acronym === 'string' ? item.acronym.trim().slice(0, 32) : '';
    if (en && zh) terms.push({ en, zh, ...(acronym ? { acronym } : {}) });
  }
  return { domain, terms };
}

function escapeBibValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/[{}]/g, '').trim();
}

export function formatBibTeX(meta: {
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
}): string {
  const firstAuthor = meta.authors[0]?.split(/\s+/).pop()?.replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'paper';
  const year = meta.year ?? new Date().getFullYear();
  const titleWord = meta.title.split(/\s+/).find((w) => w.length > 3)?.replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'work';
  const key = `${firstAuthor}${year}${titleWord}`;
  const authorField = meta.authors.length ? meta.authors.map(escapeBibValue).join(' and ') : 'Unknown Author';
  const entryType = meta.arxivId && !meta.venue ? 'misc' : 'article';
  const lines = [
    `@${entryType}{${key},`,
    `  title = {${escapeBibValue(meta.title)}},`,
    `  author = {${authorField}},`,
    `  year = {${year}},`,
  ];
  if (meta.venue) lines.push(`  journal = {${escapeBibValue(meta.venue)}},`);
  if (meta.doi) lines.push(`  doi = {${escapeBibValue(meta.doi)}},`);
  if (meta.arxivId) {
    lines.push(`  eprint = {${escapeBibValue(meta.arxivId)}},`);
    lines.push(`  archivePrefix = {arXiv},`);
  }
  lines.push('}');
  return lines.join('\n');
}

export function formatCitation(
  meta: {
    title: string;
    authors: string[];
    year?: number;
    venue?: string;
    doi?: string;
    arxivId?: string;
    bibtex?: string;
  },
  style: CitationStyle,
): string {
  if (style === 'bibtex') return meta.bibtex?.trim() || formatBibTeX(meta);
  const authors = meta.authors.length ? meta.authors : ['Unknown Author'];
  const year = meta.year ?? 'n.d.';
  const venue = meta.venue || (meta.arxivId ? `arXiv:${meta.arxivId}` : 'Preprint');
  const locator = meta.doi ? `https://doi.org/${meta.doi}` : meta.arxivId ? `https://arxiv.org/abs/${meta.arxivId}` : '';

  if (style === 'apa') {
    const authorText = authors.length > 6
      ? `${authors.slice(0, 6).join(', ')}, ... ${authors[authors.length - 1]}`
      : authors.join(', ');
    return `${authorText} (${year}). ${meta.title}. ${venue}.${locator ? ` ${locator}` : ''}`;
  }
  if (style === 'ieee') {
    const authorText = authors.length > 3 ? `${authors[0]} et al.` : authors.join(', ');
    return `${authorText}, "${meta.title}," ${venue}, ${year}.${meta.doi ? ` doi: ${meta.doi}.` : ''}`;
  }
  // GB/T 7714
  const authorText = authors.length > 3 ? `${authors.slice(0, 3).join(', ')}, et al.` : authors.join(', ');
  return `${authorText}. ${meta.title}[J]. ${venue}, ${year}.${meta.doi ? ` DOI:${meta.doi}.` : ''}`;
}

export function stitchSelectedText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/([A-Za-z])-\s*\n\s*([A-Za-z])/g, '$1$2')
    .replace(/\n{2,}/g, '\u0000')
    .replace(/[ \t]*\n[ \t]*/g, ' ')
    .replace(/\u0000/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
