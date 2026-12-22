import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractArxivIdFromText,
  extractDoiFromText,
  isLikelyJunkTitle,
  mergeResolvedMetadata,
} from '../src/lib/pdfMetadata';
import {
  buildBatchBibTeX,
  computeSidebarCounts,
  filterAndSortPapers,
  formatAuthorsShort,
  formatVenueShort,
  nextReadingStatus,
} from '../src/pages/PaperReader/libraryFilter';
import type { PaperCollection, StoredPaper } from '../src/pages/PaperReader/types';
import { mergeLibrarySnapshots } from '../src/services/librarySyncService';

function makePaper(overrides: Partial<StoredPaper>): StoredPaper {
  return {
    id: 'p1',
    title: 'Sample Paper',
    authors: ['Alice Smith', 'Bob Jones', 'Carol Lee'],
    year: 2024,
    venue: 'Neurology · Vol 104(4)',
    source: 'local',
    pageCount: 10,
    lastPage: 1,
    lastReadAt: '2026-12-20T00:00:00.000Z',
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    bibtex: '@article{smith2024sample, title={Sample Paper}}',
    ...overrides,
  };
}

test('pdfMetadata extracts DOI and arXiv IDs cleanly from page text', () => {
  assert.equal(
    extractDoiFromText('Published online doi: 10.1212/WNL.0000000000210248.'),
    '10.1212/WNL.0000000000210248',
  );
  assert.equal(extractArxivIdFromText('Preprint arXiv:1706.03762v7 [cs.CL]'), '1706.03762v7');
  assert.equal(extractDoiFromText('No identifier here'), undefined);
});

test('pdfMetadata detects junk PDF titles such as filenames and codes', () => {
  assert.equal(isLikelyJunkTitle('WNL 2024 103798'), true);
  assert.equal(isLikelyJunkTitle('Microsoft Word - final.docx'), true);
  assert.equal(isLikelyJunkTitle('Untitled'), true);
  assert.equal(isLikelyJunkTitle('Conventional MRI-Based Structural Disconnection'), false);
});

test('pdfMetadata merges resolved metadata while preserving user library fields', () => {
  const original = makePaper({
    id: 'local-123',
    title: 'WNL 2024 103798',
    authors: [],
    starred: true,
    readingStatus: 'reading',
    collectionIds: ['col-ms'],
    tags: ['MS', 'MRI'],
    memo: 'Key reference',
    hifiJobId: 'a'.repeat(64),
    hasHiFiTranslation: true,
    hasCloudPdf: true,
  });
  const merged = mergeResolvedMetadata(original, {
    id: 'doi-10-1212',
    title: 'Conventional MRI-Based Structural Disconnection',
    authors: ['M. Rocca', 'M. Filippi'],
    year: 2025,
    venue: 'Neurology',
    doi: '10.1212/WNL.0000000000210248',
    source: 'doi',
    bibtex: '@article{rocca2025, title={Conventional MRI}}',
  });
  assert.equal(merged.id, 'local-123');
  assert.equal(merged.title, 'Conventional MRI-Based Structural Disconnection');
  assert.deepEqual(merged.authors, ['M. Rocca', 'M. Filippi']);
  assert.equal(merged.year, 2025);
  assert.equal(merged.starred, true);
  assert.equal(merged.readingStatus, 'reading');
  assert.deepEqual(merged.collectionIds, ['col-ms']);
  assert.deepEqual(merged.tags, ['MS', 'MRI']);
  assert.equal(merged.memo, 'Key reference');
  assert.equal(merged.hifiJobId, 'a'.repeat(64));
  assert.equal(merged.hasCloudPdf, true);
});

test('libraryFilter computes counts, filters, sorts, and exports batch BibTeX', () => {
  const collections: PaperCollection[] = [
    { id: 'c1', name: 'MS', color: 'cobalt', createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    { id: 'c2', name: 'AI', color: 'emerald', createdAt: '2026-01-02', updatedAt: '2026-01-02' },
  ];
  const papers: StoredPaper[] = [
    makePaper({
      id: 'a',
      title: 'Zebra Network',
      year: 2025,
      readingStatus: 'reading',
      lastPage: 5,
      pageCount: 10,
      starred: true,
      collectionIds: ['c1'],
      tags: ['MRI', 'MS'],
      hasHiFiTranslation: true,
      lastReadAt: '2026-12-22T00:00:00.000Z',
    }),
    makePaper({
      id: 'b',
      title: 'Alpha Attention',
      year: 2017,
      readingStatus: 'unread',
      lastPage: 1,
      pageCount: 15,
      starred: false,
      collectionIds: [],
      tags: ['Transformer'],
      lastReadAt: '2026-12-10T00:00:00.000Z',
    }),
    makePaper({
      id: 'c',
      title: 'Middle MIND',
      year: 2023,
      readingStatus: 'read',
      lastPage: 16,
      pageCount: 16,
      starred: true,
      collectionIds: ['c1', 'c2'],
      tags: ['MRI'],
      lastReadAt: '2026-12-18T00:00:00.000Z',
    }),
  ];

  const counts = computeSidebarCounts(papers, collections);
  assert.equal(counts.all, 3);
  assert.equal(counts.starred, 2);
  assert.equal(counts.reading, 1);
  assert.equal(counts.unread, 1);
  assert.equal(counts.read, 1);
  assert.equal(counts.hifi, 1);
  assert.equal(counts.uncategorized, 1);
  assert.deepEqual(counts.byCollection, { c1: 2, c2: 1 });
  assert.deepEqual(counts.tags[0], { tag: 'MRI', count: 2 });

  const byCol = filterAndSortPapers(papers, {
    view: 'col:c1',
    tag: 'MRI',
    search: 'mind',
    sortBy: 'year',
    sortDir: 'desc',
  });
  assert.deepEqual(byCol.map((p) => p.id), ['c']);

  const byTitleAsc = filterAndSortPapers(papers, {
    view: 'all',
    tag: null,
    search: '',
    sortBy: 'title',
    sortDir: 'asc',
  });
  assert.deepEqual(byTitleAsc.map((p) => p.id), ['b', 'c', 'a']);

  assert.equal(formatAuthorsShort(['A', 'B', 'C']), 'A et al.');
  assert.equal(formatAuthorsShort(['A', 'B']), 'A, B');
  assert.equal(formatVenueShort('Neurology · Vol 104(4)'), 'Neurology');
  assert.equal(nextReadingStatus('unread'), 'reading');
  assert.equal(nextReadingStatus('reading'), 'read');
  assert.equal(nextReadingStatus('read'), 'unread');
  assert.ok(buildBatchBibTeX(papers).includes('@article{smith2024sample'));
});

test('mergeLibrarySnapshots applies LWW timestamps and propagates tombstones', () => {
  const localPapers: StoredPaper[] = [
    makePaper({ id: 'p-local-newer', title: 'Local Newer', updatedAt: '2026-12-22T10:00:00Z' }),
    makePaper({ id: 'p-remote-newer', title: 'Local Old', updatedAt: '2026-12-20T10:00:00Z' }),
    makePaper({ id: 'p-deleted-remote', title: 'Still Here', updatedAt: '2026-12-20T10:00:00Z' }),
    makePaper({ id: 'p-only-local', title: 'Only Local', updatedAt: '2026-12-21T10:00:00Z' }),
  ];
  const remotePapers: StoredPaper[] = [
    makePaper({ id: 'p-local-newer', title: 'Remote Old', updatedAt: '2026-12-21T10:00:00Z' }),
    makePaper({ id: 'p-remote-newer', title: 'Remote Newer', updatedAt: '2026-12-22T12:00:00Z' }),
    makePaper({
      id: 'p-deleted-remote',
      title: 'Still Here',
      updatedAt: '2026-12-22T12:00:00Z',
      deletedAt: '2026-12-22T12:00:00Z',
    }),
    makePaper({ id: 'p-only-remote', title: 'Only Remote', updatedAt: '2026-12-22T09:00:00Z' }),
  ];

  const result = mergeLibrarySnapshots(localPapers, [], {
    papers: remotePapers,
    collections: [],
  });

  assert.deepEqual(
    result.toPushPapers.map((p) => p.id).sort(),
    ['p-local-newer', 'p-only-local'],
  );
  assert.deepEqual(
    result.toWriteLocalPapers.map((p) => p.id).sort(),
    ['p-deleted-remote', 'p-only-remote', 'p-remote-newer'],
  );
  const deleted = result.mergedPapers.find((p) => p.id === 'p-deleted-remote');
  assert.equal(deleted?.deletedAt, '2026-12-22T12:00:00Z');
});
