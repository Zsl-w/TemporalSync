import type { ResolvedPaperMetadata } from '../../shared/reader-validation';
import type { StoredPaper } from '../pages/PaperReader/types';
import type { PdfDocumentProxy } from './pdfEngine';

export interface LocalPdfMetadataHints {
  title: string;
  authors: string[];
  doi?: string;
  arxivId?: string;
}

const DOI_TEXT_RE = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/gi;
const ARXIV_TEXT_RE = /\barXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?)\b/i;

const JUNK_TITLE_PATTERNS = [
  /^untitled/i,
  /^microsoft word/i,
  /^document\d*$/i,
  /^print$/i,
  /^arxiv\s*:/i,
  /^[a-z]{1,6}[\s_-]+\d{4}[\s_-]+\d{3,10}$/i, // e.g. WNL 2024 103798
  /^\d[\d\s._-]+$/,
  /\.pdf$/i,
];

function cleanDoiCandidate(raw: string): string {
  return raw.replace(/[.,;)\]]+$/g, '').trim();
}

export function extractDoiFromText(text: string): string | undefined {
  if (!text) return undefined;
  const matches = text.matchAll(DOI_TEXT_RE);
  for (const match of matches) {
    const candidate = cleanDoiCandidate(match[1] ?? '');
    if (candidate.length >= 8 && candidate.includes('/')) {
      return candidate;
    }
  }
  return undefined;
}

export function extractArxivIdFromText(text: string): string | undefined {
  if (!text) return undefined;
  const match = text.match(ARXIV_TEXT_RE);
  return match?.[1]?.trim() || undefined;
}

export function isLikelyJunkTitle(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 4) return true;
  return JUNK_TITLE_PATTERNS.some((re) => re.test(trimmed));
}

function cleanFilenameTitle(filename: string): string {
  return filename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Local Paper';
}

interface TextItemLike {
  str?: string;
  transform?: number[];
  height?: number;
}

function pickTitleFromPageOneItems(items: TextItemLike[]): string | undefined {
  const scored: { text: string; fontSize: number; y: number }[] = [];
  for (const item of items) {
    const str = (item.str ?? '').replace(/\s+/g, ' ').trim();
    if (!str || str.length < 2) continue;
    const height = Math.abs(item.height || 0);
    const scaleY = Array.isArray(item.transform) && item.transform.length >= 4
      ? Math.hypot(item.transform[2] || 0, item.transform[3] || 0)
      : 0;
    const fontSize = Math.max(height, scaleY);
    const y = Array.isArray(item.transform) ? (item.transform[5] || 0) : 0;
    if (fontSize >= 12) {
      scored.push({ text: str, fontSize, y });
    }
  }
  if (!scored.length) return undefined;

  const maxFontSize = scored.reduce((m, s) => Math.max(m, s.fontSize), 0);
  if (maxFontSize < 13.5) return undefined;

  const titleThreshold = maxFontSize * 0.86;
  const candidates = scored
    .filter((s) => s.fontSize >= titleThreshold)
    .sort((a, b) => b.y - a.y);

  const joined = candidates
    .slice(0, 18)
    .map((c) => c.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (joined.length >= 12 && joined.length <= 280 && !isLikelyJunkTitle(joined)) {
    return joined;
  }
  return undefined;
}

function splitAuthors(raw: string): string[] {
  return raw
    .split(/[,;&]|\band\b/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 80)
    .slice(0, 12);
}

export async function extractLocalPdfHints(
  doc: PdfDocumentProxy,
  filename: string,
): Promise<LocalPdfMetadataHints> {
  const fallbackTitle = cleanFilenameTitle(filename);
  let title = fallbackTitle;
  let authors: string[] = [];
  let doi: string | undefined;
  let arxivId: string | undefined;

  try {
    const meta = await doc.getMetadata();
    const info = (meta?.info ?? {}) as Record<string, unknown>;
    const rawTitle = typeof info.Title === 'string' ? info.Title.replace(/\s+/g, ' ').trim() : '';
    if (rawTitle && !isLikelyJunkTitle(rawTitle)) {
      title = rawTitle.slice(0, 280);
    }
    const rawAuthor = typeof info.Author === 'string' ? info.Author.trim() : '';
    if (rawAuthor && !/^anonymous|unknown$/i.test(rawAuthor)) {
      authors = splitAuthors(rawAuthor);
    }
    const subjectText = typeof info.Subject === 'string' ? info.Subject : '';
    doi = extractDoiFromText(subjectText);
    arxivId = extractArxivIdFromText(subjectText);
  } catch {
    // Metadata stream may be missing or malformed.
  }

  try {
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const items = content.items as TextItemLike[];
    const fullText = items.map((item) => item.str ?? '').join(' ');

    if (!doi) doi = extractDoiFromText(fullText);
    if (!arxivId) arxivId = extractArxivIdFromText(fullText);

    if (isLikelyJunkTitle(title) || title === fallbackTitle) {
      const guessedTitle = pickTitleFromPageOneItems(items);
      if (guessedTitle) title = guessedTitle;
    }
  } catch {
    // Ignore page-1 extraction failures; keep filename/metadata hints.
  }

  return {
    title,
    authors,
    ...(doi ? { doi } : {}),
    ...(arxivId ? { arxivId } : {}),
  };
}

export function mergeResolvedMetadata(
  paper: StoredPaper,
  resolved: ResolvedPaperMetadata,
): StoredPaper {
  return {
    ...paper,
    title: resolved.title || paper.title,
    authors: resolved.authors.length ? resolved.authors : paper.authors,
    ...(resolved.year ? { year: resolved.year } : paper.year ? { year: paper.year } : {}),
    ...(resolved.venue ? { venue: resolved.venue } : paper.venue ? { venue: paper.venue } : {}),
    ...(resolved.doi ? { doi: resolved.doi } : paper.doi ? { doi: paper.doi } : {}),
    ...(resolved.arxivId ? { arxivId: resolved.arxivId } : paper.arxivId ? { arxivId: paper.arxivId } : {}),
    ...(resolved.abstract ? { abstract: resolved.abstract } : paper.abstract ? { abstract: paper.abstract } : {}),
    bibtex: resolved.bibtex || paper.bibtex,
    updatedAt: new Date().toISOString(),
  };
}
