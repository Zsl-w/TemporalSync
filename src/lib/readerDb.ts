import { formatBibTeX } from '../../shared/reader-validation';
import type {
  PaperAiArtifacts,
  PaperAnnotation,
  PaperCollection,
  ReadingStatus,
  StoredPaper,
} from '../pages/PaperReader/types';

const DB_NAME = 'ts-reader-v1';
const DB_VERSION = 4;
const STORE_PAPERS = 'papers';
const STORE_COLLECTIONS = 'collections';
const STORE_PDF_BLOBS = 'pdfBlobs';
const STORE_HIFI_PDF_BLOBS = 'hifiPdfBlobs';
const STORE_ANNOTATIONS = 'annotations';
const STORE_ARTIFACTS = 'aiArtifacts';

interface StoredPdfBlobRecord {
  id: string;
  pdfBlob: Blob;
  updatedAt: string;
}

export interface StoredHiFiPdfRecord {
  id: string;
  pdfBlob: Blob;
  jobId: string;
  glossaryFingerprint: string;
  scope?: 'body' | 'full';
  updatedAt: string;
}

export interface PaperBadgeSummary {
  annotationCount: number;
  hasLocalHiFi: boolean;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22;
}

function normalizeDbError(err: unknown, fallback: string): Error {
  if (isQuotaError(err)) {
    const quotaErr = new Error('Storage quota exceeded. Delete unused papers to free space.');
    quotaErr.name = 'QuotaExceededError';
    return quotaErr;
  }
  if (err instanceof Error) return err;
  return new Error(fallback);
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const upgradeTx = request.transaction;

      const paperStore = db.objectStoreNames.contains(STORE_PAPERS)
        ? upgradeTx?.objectStore(STORE_PAPERS)
        : db.createObjectStore(STORE_PAPERS, { keyPath: 'id' });

      const blobStore = db.objectStoreNames.contains(STORE_PDF_BLOBS)
        ? upgradeTx?.objectStore(STORE_PDF_BLOBS)
        : db.createObjectStore(STORE_PDF_BLOBS, { keyPath: 'id' });

      if (!db.objectStoreNames.contains(STORE_ANNOTATIONS)) {
        const store = db.createObjectStore(STORE_ANNOTATIONS, { keyPath: 'id' });
        store.createIndex('by_paper', 'paperId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ARTIFACTS)) {
        db.createObjectStore(STORE_ARTIFACTS, { keyPath: 'paperId' });
      }
      if (!db.objectStoreNames.contains(STORE_HIFI_PDF_BLOBS)) {
        db.createObjectStore(STORE_HIFI_PDF_BLOBS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_COLLECTIONS)) {
        db.createObjectStore(STORE_COLLECTIONS, { keyPath: 'id' });
      }

      // Migrate v1 embedded pdfBlob fields into the dedicated pdfBlobs store.
      if (event.oldVersion < 2 && paperStore && blobStore) {
        const cursorReq = paperStore.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          const record = cursor.value as StoredPaper & { pdfBlob?: Blob };
          if (record && record.pdfBlob instanceof Blob) {
            const blobEntry: StoredPdfBlobRecord = {
              id: record.id,
              pdfBlob: record.pdfBlob,
              updatedAt: record.lastReadAt || new Date().toISOString(),
            };
            blobStore.put(blobEntry);
            const { pdfBlob: _omitted, ...metaOnly } = record;
            void _omitted;
            cursor.update(metaOnly);
          }
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (dbPromise) dbPromise = null;
      };
      db.onclose = () => {
        if (dbPromise) dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(normalizeDbError(request.error, 'Failed to open reader database.'));
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('Reader database upgrade is blocked by another open tab.'));
    };
  });

  return dbPromise;
}

function runTx<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction, resolve: (val: T) => void, reject: (err: unknown) => void) => void,
): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    let settled = false;
    const safeReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(normalizeDbError(err, 'Reader storage operation failed.'));
    };
    const safeResolve = (val: T) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const tx = db.transaction(storeNames, mode);
    tx.onabort = () => safeReject(tx.error ?? new Error('Reader storage transaction aborted.'));
    tx.onerror = () => safeReject(tx.error ?? new Error('Reader storage transaction failed.'));
    try {
      executor(tx, safeResolve, safeReject);
    } catch (err) {
      safeReject(err);
    }
  }));
}

function runWriteTx(
  storeNames: string[],
  executor: (tx: IDBTransaction) => void,
): Promise<void> {
  return runTx<void>(storeNames, 'readwrite', (tx, resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Reader storage transaction aborted.'));
    tx.onerror = () => reject(tx.error ?? new Error('Reader storage transaction failed.'));
    executor(tx);
  });
}

function sanitizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      const cleaned = item.trim();
      if (cleaned && !out.includes(cleaned)) out.push(cleaned);
    }
  }
  return out;
}

function deriveReadingStatus(paper: StoredPaper): ReadingStatus {
  if (paper.readingStatus === 'unread' || paper.readingStatus === 'reading' || paper.readingStatus === 'read') {
    return paper.readingStatus;
  }
  if (paper.pageCount > 0 && paper.lastPage >= paper.pageCount) return 'read';
  if (paper.lastPage > 1) return 'reading';
  return 'unread';
}

function normalizePaper(paper: StoredPaper): StoredPaper {
  const { pdfBlob: _omitted, ...rest } = paper;
  void _omitted;
  return {
    ...rest,
    authors: sanitizeStringArray(rest.authors),
    collectionIds: sanitizeStringArray(rest.collectionIds),
    tags: sanitizeStringArray(rest.tags),
    readingStatus: deriveReadingStatus(rest),
    starred: Boolean(rest.starred),
  };
}

function deletePaperAssets(tx: IDBTransaction, paperId: string): void {
  tx.objectStore(STORE_PDF_BLOBS).delete(paperId);
  tx.objectStore(STORE_HIFI_PDF_BLOBS).delete(paperId);
  tx.objectStore(STORE_ARTIFACTS).delete(paperId);
  const annStore = tx.objectStore(STORE_ANNOTATIONS);
  const index = annStore.index('by_paper');
  const cursorReq = index.openCursor(IDBKeyRange.only(paperId));
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (cursor) {
      cursor.delete();
      cursor.continue();
    }
  };
}

export async function listPapers(): Promise<StoredPaper[]> {
  return runTx<StoredPaper[]>([STORE_PAPERS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PAPERS).getAll();
    req.onsuccess = () => {
      const rows = ((req.result as StoredPaper[]) ?? [])
        .map(normalizePaper)
        .filter((row) => !row.deletedAt);
      rows.sort((a, b) => new Date(b.lastReadAt).getTime() - new Date(a.lastReadAt).getTime());
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function listAllPapersForSync(): Promise<StoredPaper[]> {
  return runTx<StoredPaper[]>([STORE_PAPERS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PAPERS).getAll();
    req.onsuccess = () => {
      const rows = ((req.result as StoredPaper[]) ?? []).map((row) => {
        const normalized = normalizePaper(row);
        const { extractedPages: _pages, ...syncOnly } = normalized;
        void _pages;
        return syncOnly;
      });
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getPaper(id: string): Promise<StoredPaper | undefined> {
  return runTx<StoredPaper | undefined>([STORE_PAPERS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PAPERS).get(id);
    req.onsuccess = () => {
      const row = req.result as StoredPaper | undefined;
      resolve(row ? normalizePaper(row) : undefined);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getPaperPdfBlob(id: string): Promise<Blob | undefined> {
  return runTx<Blob | undefined>([STORE_PDF_BLOBS, STORE_PAPERS], 'readonly', (tx, resolve, reject) => {
    const blobReq = tx.objectStore(STORE_PDF_BLOBS).get(id);
    blobReq.onsuccess = () => {
      const record = blobReq.result as StoredPdfBlobRecord | undefined;
      if (record?.pdfBlob instanceof Blob) {
        resolve(record.pdfBlob);
        return;
      }
      // Fallback for any pre-migration record still carrying pdfBlob inline.
      const paperReq = tx.objectStore(STORE_PAPERS).get(id);
      paperReq.onsuccess = () => {
        const paper = paperReq.result as StoredPaper | undefined;
        resolve(paper?.pdfBlob instanceof Blob ? paper.pdfBlob : undefined);
      };
      paperReq.onerror = () => reject(paperReq.error);
    };
    blobReq.onerror = () => reject(blobReq.error);
  });
}

export async function savePaperPdfBlob(id: string, pdfBlob: Blob): Promise<void> {
  return runWriteTx([STORE_PDF_BLOBS], (tx) => {
    const blobRecord: StoredPdfBlobRecord = {
      id,
      pdfBlob,
      updatedAt: new Date().toISOString(),
    };
    tx.objectStore(STORE_PDF_BLOBS).put(blobRecord);
  });
}

export async function listLocalPdfIds(): Promise<Set<string>> {
  return runTx<Set<string>>([STORE_PDF_BLOBS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PDF_BLOBS).getAllKeys();
    req.onsuccess = () => {
      const ids = new Set<string>();
      for (const key of req.result ?? []) {
        if (typeof key === 'string') ids.add(key);
      }
      resolve(ids);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function savePaper(paper: StoredPaper): Promise<void> {
  const { pdfBlob, ...rawMeta } = paper;
  const now = new Date().toISOString();
  const meta: StoredPaper = {
    ...normalizePaper(rawMeta),
    updatedAt: rawMeta.updatedAt ?? now,
    ...(pdfBlob instanceof Blob ? { pdfSizeBytes: rawMeta.pdfSizeBytes ?? pdfBlob.size } : {}),
  };
  const stores = pdfBlob instanceof Blob ? [STORE_PAPERS, STORE_PDF_BLOBS] : [STORE_PAPERS];
  return runWriteTx(stores, (tx) => {
    tx.objectStore(STORE_PAPERS).put(meta);
    if (pdfBlob instanceof Blob) {
      const blobRecord: StoredPdfBlobRecord = {
        id: paper.id,
        pdfBlob,
        updatedAt: now,
      };
      tx.objectStore(STORE_PDF_BLOBS).put(blobRecord);
    }
  });
}

export async function updatePaperMeta(
  id: string,
  patch: Partial<Omit<StoredPaper, 'id' | 'pdfBlob'>>,
): Promise<StoredPaper | undefined> {
  let updated: StoredPaper | undefined;
  await runWriteTx([STORE_PAPERS], (tx) => {
    const store = tx.objectStore(STORE_PAPERS);
    const req = store.get(id);
    req.onsuccess = () => {
      const existing = req.result as StoredPaper | undefined;
      if (!existing) return;
      const now = new Date().toISOString();
      const merged = normalizePaper({
        ...existing,
        ...patch,
        id: existing.id,
        updatedAt: patch.updatedAt ?? now,
      });
      const citeFieldChanged = (
        patch.title !== undefined
        || patch.authors !== undefined
        || patch.year !== undefined
        || patch.venue !== undefined
        || patch.doi !== undefined
        || patch.arxivId !== undefined
      );
      if (citeFieldChanged && patch.bibtex === undefined) {
        merged.bibtex = formatBibTeX({
          title: merged.title,
          authors: merged.authors,
          ...(merged.year ? { year: merged.year } : {}),
          ...(merged.venue ? { venue: merged.venue } : {}),
          ...(merged.doi ? { doi: merged.doi } : {}),
          ...(merged.arxivId ? { arxivId: merged.arxivId } : {}),
        });
      }
      store.put(merged);
      updated = merged;
    };
  });
  return updated;
}

export async function batchUpdatePapers(
  ids: string[],
  updater: (paper: StoredPaper) => StoredPaper,
): Promise<StoredPaper[]> {
  if (!ids.length) return [];
  const updatedRows: StoredPaper[] = [];
  const now = new Date().toISOString();
  await runWriteTx([STORE_PAPERS], (tx) => {
    const store = tx.objectStore(STORE_PAPERS);
    for (const id of ids) {
      const req = store.get(id);
      req.onsuccess = () => {
        const existing = req.result as StoredPaper | undefined;
        if (!existing || existing.deletedAt) return;
        const next = normalizePaper({
          ...updater(normalizePaper(existing)),
          id: existing.id,
          updatedAt: now,
        });
        store.put(next);
        updatedRows.push(next);
      };
    }
  });
  return updatedRows;
}

export async function updatePaperProgress(id: string, lastPage: number): Promise<StoredPaper | undefined> {
  let updated: StoredPaper | undefined;
  await runWriteTx([STORE_PAPERS], (tx) => {
    const store = tx.objectStore(STORE_PAPERS);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredPaper | undefined;
      if (!existing || existing.deletedAt) return;
      const now = new Date().toISOString();
      const base = normalizePaper(existing);
      let nextStatus = base.readingStatus ?? 'unread';
      if (base.pageCount > 0 && lastPage >= base.pageCount) {
        nextStatus = 'read';
      } else if (nextStatus === 'unread' && lastPage >= 1) {
        nextStatus = 'reading';
      }
      const next: StoredPaper = {
        ...base,
        lastPage,
        readingStatus: nextStatus,
        lastReadAt: now,
        updatedAt: now,
      };
      store.put(next);
      updated = next;
    };
  });
  return updated;
}

export async function deletePaper(id: string): Promise<StoredPaper | undefined> {
  const deleted = await batchDeletePapers([id]);
  return deleted[0];
}

export async function batchDeletePapers(ids: string[]): Promise<StoredPaper[]> {
  if (!ids.length) return [];
  const tombstones: StoredPaper[] = [];
  const now = new Date().toISOString();
  await runWriteTx(
    [STORE_PAPERS, STORE_PDF_BLOBS, STORE_HIFI_PDF_BLOBS, STORE_ANNOTATIONS, STORE_ARTIFACTS],
    (tx) => {
      const paperStore = tx.objectStore(STORE_PAPERS);
      for (const id of ids) {
        const req = paperStore.get(id);
        req.onsuccess = () => {
          const existing = req.result as StoredPaper | undefined;
          if (existing) {
            const { extractedPages: _pages, pdfBlob: _blob, ...rest } = existing;
            void _pages;
            void _blob;
            const tombstone: StoredPaper = {
              ...normalizePaper(rest),
              hasCloudPdf: false,
              deletedAt: now,
              updatedAt: now,
            };
            paperStore.put(tombstone);
            tombstones.push(tombstone);
          }
        };
        deletePaperAssets(tx, id);
      }
    },
  );
  return tombstones;
}

export async function listCollections(): Promise<PaperCollection[]> {
  return runTx<PaperCollection[]>([STORE_COLLECTIONS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_COLLECTIONS).getAll();
    req.onsuccess = () => {
      const rows = ((req.result as PaperCollection[]) ?? []).filter((col) => !col.deletedAt);
      rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function listAllCollectionsForSync(): Promise<PaperCollection[]> {
  return runTx<PaperCollection[]>([STORE_COLLECTIONS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_COLLECTIONS).getAll();
    req.onsuccess = () => resolve((req.result as PaperCollection[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCollection(collection: PaperCollection): Promise<void> {
  return runWriteTx([STORE_COLLECTIONS], (tx) => {
    tx.objectStore(STORE_COLLECTIONS).put(collection);
  });
}

export async function softDeleteCollection(id: string): Promise<{
  tombstone?: PaperCollection;
  updatedPapers: StoredPaper[];
}> {
  let tombstone: PaperCollection | undefined;
  const updatedPapers: StoredPaper[] = [];
  const now = new Date().toISOString();

  await runWriteTx([STORE_COLLECTIONS, STORE_PAPERS], (tx) => {
    const colStore = tx.objectStore(STORE_COLLECTIONS);
    const colReq = colStore.get(id);
    colReq.onsuccess = () => {
      const existing = colReq.result as PaperCollection | undefined;
      if (!existing) return;
      tombstone = { ...existing, deletedAt: now, updatedAt: now };
      colStore.put(tombstone);
    };

    const paperStore = tx.objectStore(STORE_PAPERS);
    const cursorReq = paperStore.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      const paper = cursor.value as StoredPaper;
      if (paper && Array.isArray(paper.collectionIds) && paper.collectionIds.includes(id)) {
        const next = normalizePaper({
          ...paper,
          collectionIds: paper.collectionIds.filter((cid) => cid !== id),
          updatedAt: now,
        });
        cursor.update(next);
        updatedPapers.push(next);
      }
      cursor.continue();
    };
  });

  return { tombstone, updatedPapers };
}

export async function getPaperBadgesMap(): Promise<Record<string, PaperBadgeSummary>> {
  return runTx<Record<string, PaperBadgeSummary>>(
    [STORE_ANNOTATIONS, STORE_HIFI_PDF_BLOBS],
    'readonly',
    (tx, resolve, reject) => {
      const result: Record<string, PaperBadgeSummary> = {};
      let pending = 2;
      const done = () => {
        pending -= 1;
        if (pending === 0) resolve(result);
      };

      const ensure = (paperId: string): PaperBadgeSummary => {
        if (!result[paperId]) result[paperId] = { annotationCount: 0, hasLocalHiFi: false };
        return result[paperId];
      };

      const annCursor = tx.objectStore(STORE_ANNOTATIONS).index('by_paper').openKeyCursor();
      annCursor.onsuccess = () => {
        const cursor = annCursor.result;
        if (!cursor) {
          done();
          return;
        }
        if (typeof cursor.key === 'string') {
          ensure(cursor.key).annotationCount += 1;
        }
        cursor.continue();
      };
      annCursor.onerror = () => reject(annCursor.error);

      const hifiReq = tx.objectStore(STORE_HIFI_PDF_BLOBS).getAllKeys();
      hifiReq.onsuccess = () => {
        for (const key of hifiReq.result ?? []) {
          if (typeof key === 'string') ensure(key).hasLocalHiFi = true;
        }
        done();
      };
      hifiReq.onerror = () => reject(hifiReq.error);
    },
  );
}

export async function upsertFromSync(
  papersToWrite: StoredPaper[],
  collectionsToWrite: PaperCollection[],
): Promise<void> {
  if (!papersToWrite.length && !collectionsToWrite.length) return;
  const stores: string[] = [];
  if (papersToWrite.length) {
    stores.push(STORE_PAPERS, STORE_PDF_BLOBS, STORE_HIFI_PDF_BLOBS, STORE_ANNOTATIONS, STORE_ARTIFACTS);
  }
  if (collectionsToWrite.length) stores.push(STORE_COLLECTIONS);

  await runWriteTx(stores, (tx) => {
    if (collectionsToWrite.length) {
      const colStore = tx.objectStore(STORE_COLLECTIONS);
      for (const col of collectionsToWrite) colStore.put(col);
    }
    if (papersToWrite.length) {
      const paperStore = tx.objectStore(STORE_PAPERS);
      for (const incoming of papersToWrite) {
        const req = paperStore.get(incoming.id);
        req.onsuccess = () => {
          const existing = req.result as StoredPaper | undefined;
          if (incoming.deletedAt) {
            const { extractedPages: _pages, pdfBlob: _blob, ...rest } = incoming;
            void _pages;
            void _blob;
            paperStore.put({ ...normalizePaper(rest), hasCloudPdf: false });
            deletePaperAssets(tx, incoming.id);
            return;
          }
          const normalized = normalizePaper({
            ...incoming,
            ...(existing?.extractedPages?.length ? { extractedPages: existing.extractedPages } : {}),
            pdfBlob: undefined,
          });
          paperStore.put(normalized);
        };
      }
    }
  });
}

export async function listAnnotations(paperId: string): Promise<PaperAnnotation[]> {
  return runTx<PaperAnnotation[]>([STORE_ANNOTATIONS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_ANNOTATIONS).index('by_paper').getAll(IDBKeyRange.only(paperId));
    req.onsuccess = () => {
      const rows = (req.result as PaperAnnotation[]) ?? [];
      rows.sort((a, b) => a.page - b.page || a.createdAt.localeCompare(b.createdAt));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function replaceAnnotationsForPaper(
  paperId: string,
  annotations: PaperAnnotation[],
): Promise<void> {
  return runWriteTx([STORE_ANNOTATIONS], (tx) => {
    const store = tx.objectStore(STORE_ANNOTATIONS);
    const index = store.index('by_paper');
    const cursorReq = index.openCursor(IDBKeyRange.only(paperId));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      } else {
        for (const item of annotations) {
          store.put({ ...item, paperId });
        }
      }
    };
  });
}

export async function saveAnnotation(annotation: PaperAnnotation): Promise<void> {
  return runWriteTx([STORE_ANNOTATIONS], (tx) => {
    tx.objectStore(STORE_ANNOTATIONS).put(annotation);
  });
}

export async function deleteAnnotation(id: string): Promise<void> {
  return runWriteTx([STORE_ANNOTATIONS], (tx) => {
    tx.objectStore(STORE_ANNOTATIONS).delete(id);
  });
}

export async function getAiArtifacts(paperId: string): Promise<PaperAiArtifacts> {
  const existing = await runTx<PaperAiArtifacts | undefined>([STORE_ARTIFACTS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_ARTIFACTS).get(paperId);
    req.onsuccess = () => resolve(req.result as PaperAiArtifacts | undefined);
    req.onerror = () => reject(req.error);
  });
  return existing ?? {
    paperId,
    bilingualPages: {},
    chatMessages: [],
    updatedAt: new Date().toISOString(),
  };
}

export async function saveAiArtifacts(artifacts: PaperAiArtifacts): Promise<void> {
  return runWriteTx([STORE_ARTIFACTS], (tx) => {
    tx.objectStore(STORE_ARTIFACTS).put({
      ...artifacts,
      updatedAt: new Date().toISOString(),
    });
  });
}

export async function getHiFiPdfRecord(paperId: string): Promise<StoredHiFiPdfRecord | undefined> {
  return runTx<StoredHiFiPdfRecord | undefined>([STORE_HIFI_PDF_BLOBS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_HIFI_PDF_BLOBS).get(paperId);
    req.onsuccess = () => {
      const record = req.result as StoredHiFiPdfRecord | undefined;
      resolve(record && record.pdfBlob instanceof Blob ? record : undefined);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveHiFiPdfRecord(record: StoredHiFiPdfRecord): Promise<void> {
  return runWriteTx([STORE_HIFI_PDF_BLOBS], (tx) => {
    tx.objectStore(STORE_HIFI_PDF_BLOBS).put(record);
  });
}

export async function deleteHiFiPdfRecord(paperId: string): Promise<void> {
  return runWriteTx([STORE_HIFI_PDF_BLOBS], (tx) => {
    tx.objectStore(STORE_HIFI_PDF_BLOBS).delete(paperId);
  });
}
