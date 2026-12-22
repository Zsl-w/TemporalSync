import type {
  PaperAiArtifacts,
  PaperAnnotation,
  StoredPaper,
} from '../pages/PaperReader/types';

const DB_NAME = 'ts-reader-v1';
const DB_VERSION = 3;
const STORE_PAPERS = 'papers';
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

function stripPdfBlob(paper: StoredPaper): StoredPaper {
  if (!('pdfBlob' in paper) || paper.pdfBlob === undefined) return paper;
  const { pdfBlob: _omitted, ...rest } = paper;
  void _omitted;
  return rest;
}

export async function listPapers(): Promise<StoredPaper[]> {
  return runTx<StoredPaper[]>([STORE_PAPERS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PAPERS).getAll();
    req.onsuccess = () => {
      const rows = ((req.result as StoredPaper[]) ?? []).map(stripPdfBlob);
      rows.sort((a, b) => new Date(b.lastReadAt).getTime() - new Date(a.lastReadAt).getTime());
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
      resolve(row ? stripPdfBlob(row) : undefined);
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

export async function savePaper(paper: StoredPaper): Promise<void> {
  const { pdfBlob, ...meta } = paper;
  const stores = pdfBlob instanceof Blob ? [STORE_PAPERS, STORE_PDF_BLOBS] : [STORE_PAPERS];
  return runWriteTx(stores, (tx) => {
    tx.objectStore(STORE_PAPERS).put(meta);
    if (pdfBlob instanceof Blob) {
      const blobRecord: StoredPdfBlobRecord = {
        id: paper.id,
        pdfBlob,
        updatedAt: new Date().toISOString(),
      };
      tx.objectStore(STORE_PDF_BLOBS).put(blobRecord);
    }
  });
}

export async function updatePaperProgress(id: string, lastPage: number): Promise<void> {
  return runWriteTx([STORE_PAPERS], (tx) => {
    const store = tx.objectStore(STORE_PAPERS);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredPaper | undefined;
      if (!existing) return;
      const now = new Date().toISOString();
      store.put({
        ...existing,
        lastPage,
        lastReadAt: now,
        updatedAt: now,
      });
    };
  });
}

export async function deletePaper(id: string): Promise<void> {
  return runWriteTx([STORE_PAPERS, STORE_PDF_BLOBS, STORE_HIFI_PDF_BLOBS, STORE_ANNOTATIONS, STORE_ARTIFACTS], (tx) => {
    tx.objectStore(STORE_PAPERS).delete(id);
    tx.objectStore(STORE_PDF_BLOBS).delete(id);
    tx.objectStore(STORE_HIFI_PDF_BLOBS).delete(id);
    tx.objectStore(STORE_ARTIFACTS).delete(id);
    const annStore = tx.objectStore(STORE_ANNOTATIONS);
    const index = annStore.index('by_paper');
    const cursorReq = index.openCursor(IDBKeyRange.only(id));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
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
