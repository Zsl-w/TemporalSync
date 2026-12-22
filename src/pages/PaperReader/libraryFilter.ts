import { formatCitation } from '../../../shared/reader-validation';
import type { PaperBadgeSummary } from '../../lib/readerDb';
import type { CollectionColor, PaperCollection, ReadingStatus, StoredPaper } from './types';

export type LibraryViewKey =
  | 'all'
  | 'starred'
  | 'reading'
  | 'unread'
  | 'read'
  | 'hifi'
  | 'uncategorized'
  | `col:${string}`;

export type LibrarySortKey = 'lastRead' | 'createdAt' | 'year' | 'title' | 'progress';
export type LibrarySortDir = 'asc' | 'desc';

export const COLLECTION_COLOR_HEX: Record<CollectionColor, string> = {
  cobalt: '#2558D4',
  emerald: '#0D7A66',
  amber: '#D97706',
  rose: '#E11D48',
  violet: '#7C3AED',
  slate: '#64748B',
};

export const COLLECTION_COLOR_LIST: CollectionColor[] = [
  'cobalt',
  'emerald',
  'amber',
  'rose',
  'violet',
  'slate',
];

export const STATUS_LABELS: Record<ReadingStatus, string> = {
  unread: '未读',
  reading: '在读',
  read: '已读',
};

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export function getEffectiveStatus(paper: StoredPaper): ReadingStatus {
  if (paper.readingStatus === 'unread' || paper.readingStatus === 'reading' || paper.readingStatus === 'read') {
    return paper.readingStatus;
  }
  if (paper.pageCount > 0 && paper.lastPage >= paper.pageCount) return 'read';
  if (paper.lastPage > 1) return 'reading';
  return 'unread';
}

export function nextReadingStatus(current: ReadingStatus): ReadingStatus {
  if (current === 'unread') return 'reading';
  if (current === 'reading') return 'read';
  return 'unread';
}

export function hasHiFiBadge(paper: StoredPaper, badgesMap?: Record<string, PaperBadgeSummary>): boolean {
  return Boolean(paper.hasHiFiTranslation || paper.hifiJobId || badgesMap?.[paper.id]?.hasLocalHiFi);
}

export function getNoteCount(paper: StoredPaper, badgesMap?: Record<string, PaperBadgeSummary>): number {
  const localCount = badgesMap?.[paper.id]?.annotationCount ?? 0;
  return Math.max(localCount, paper.annotationCount ?? 0);
}

export function formatAuthorsShort(authors: string[]): string {
  if (!authors?.length) return '';
  if (authors.length > 2) return `${authors[0]} et al.`;
  return authors.join(', ');
}

export function formatVenueShort(venue?: string): string {
  if (!venue) return '';
  return venue.split(/[·|]/)[0].trim();
}

export function formatCompactDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

export interface LibraryFilterState {
  view: LibraryViewKey;
  tag: string | null;
  search: string;
  sortBy: LibrarySortKey;
  sortDir: LibrarySortDir;
}

export function filterAndSortPapers(
  papers: StoredPaper[],
  filter: LibraryFilterState,
  badgesMap?: Record<string, PaperBadgeSummary>,
): StoredPaper[] {
  const q = filter.search.trim().toLowerCase();

  const filtered = papers.filter((paper) => {
    const status = getEffectiveStatus(paper);
    const colIds = paper.collectionIds ?? [];
    const tags = paper.tags ?? [];

    if (filter.view === 'starred' && !paper.starred) return false;
    if ((filter.view === 'unread' || filter.view === 'reading' || filter.view === 'read') && status !== filter.view) {
      return false;
    }
    if (filter.view === 'hifi' && !hasHiFiBadge(paper, badgesMap)) return false;
    if (filter.view === 'uncategorized' && colIds.length > 0) return false;
    if (filter.view.startsWith('col:')) {
      const targetId = filter.view.slice(4);
      if (!colIds.includes(targetId)) return false;
    }
    if (filter.tag && !tags.includes(filter.tag)) return false;

    if (q) {
      const haystack = [
        paper.title,
        paper.authors.join(' '),
        paper.venue ?? '',
        paper.doi ?? '',
        paper.arxivId ?? '',
        tags.join(' '),
        paper.memo ?? '',
      ].join(' ').toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const factor = filter.sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    if (filter.sortBy === 'year') {
      return ((a.year ?? 0) - (b.year ?? 0)) * factor;
    }
    if (filter.sortBy === 'title') {
      return collator.compare(a.title, b.title) * factor;
    }
    if (filter.sortBy === 'progress') {
      const pa = a.pageCount > 0 ? a.lastPage / a.pageCount : 0;
      const pb = b.pageCount > 0 ? b.lastPage / b.pageCount : 0;
      return (pa - pb) * factor;
    }
    if (filter.sortBy === 'createdAt') {
      return (Date.parse(a.createdAt || '') - Date.parse(b.createdAt || '')) * factor;
    }
    return (Date.parse(a.lastReadAt || '') - Date.parse(b.lastReadAt || '')) * factor;
  });
}

export interface LibrarySidebarCounts {
  all: number;
  starred: number;
  reading: number;
  unread: number;
  read: number;
  hifi: number;
  uncategorized: number;
  byCollection: Record<string, number>;
  tags: { tag: string; count: number }[];
}

export function computeSidebarCounts(
  papers: StoredPaper[],
  collections: PaperCollection[],
  badgesMap?: Record<string, PaperBadgeSummary>,
): LibrarySidebarCounts {
  const counts: LibrarySidebarCounts = {
    all: papers.length,
    starred: 0,
    reading: 0,
    unread: 0,
    read: 0,
    hifi: 0,
    uncategorized: 0,
    byCollection: {},
    tags: [],
  };
  for (const col of collections) counts.byCollection[col.id] = 0;

  const tagMap = new Map<string, number>();
  for (const paper of papers) {
    if (paper.starred) counts.starred += 1;
    const status = getEffectiveStatus(paper);
    counts[status] += 1;
    if (hasHiFiBadge(paper, badgesMap)) counts.hifi += 1;

    const colIds = paper.collectionIds ?? [];
    if (colIds.length === 0) {
      counts.uncategorized += 1;
    } else {
      for (const cid of colIds) {
        if (cid in counts.byCollection) counts.byCollection[cid] += 1;
      }
    }

    for (const tag of paper.tags ?? []) {
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
    }
  }

  counts.tags = Array.from(tagMap.entries())
    .sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))
    .map(([tag, count]) => ({ tag, count }));

  return counts;
}

export function buildBatchBibTeX(papers: StoredPaper[]): string {
  return papers
    .map((paper) => formatCitation(paper, 'bibtex').trim())
    .filter(Boolean)
    .join('\n\n');
}
