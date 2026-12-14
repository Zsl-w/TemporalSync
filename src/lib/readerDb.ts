import type {
  PaperAiArtifacts,
  PaperAnnotation,
  StoredPaper,
} from '../pages/PaperReader/types';

const DB_NAME = 'ts-reader-v1';
const DB_VERSION = 1;
const STORE_PAPERS = 'papers';
const STORE_ANNOTATIONS = 'annotations';
const STORE_ARTIFACTS = 'aiArtifacts';

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PAPERS)) {
        db.createObjectStore(STORE_PAPERS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ANNOTATIONS)) {
        const store = db.createObjectStore(STORE_ANNOTATIONS, { keyPath: 'id' });
        store.createIndex('by_paper', 'paperId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ARTIFACTS)) {
        db.createObjectStore(STORE_ARTIFACTS, { keyPath: 'paperId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open reader database.'));
  });
}

function runTx<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction, resolve: (val: T) => void, reject: (err: unknown) => void) => void,
): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    tx.onabort = () => reject(tx.error ?? new Error('Reader storage transaction aborted.'));
    executor(tx, resolve, reject);
  }));
}

export async function listPapers(): Promise<StoredPaper[]> {
  return runTx<StoredPaper[]>([STORE_PAPERS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PAPERS).getAll();
    req.onsuccess = () => {
      const rows = (req.result as StoredPaper[]) ?? [];
      rows.sort((a, b) => new Date(b.lastReadAt).getTime() - new Date(a.lastReadAt).getTime());
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getPaper(id: string): Promise<StoredPaper | undefined> {
  return runTx<StoredPaper | undefined>([STORE_PAPERS], 'readonly', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PAPERS).get(id);
    req.onsuccess = () => resolve(req.result as StoredPaper | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function savePaper(paper: StoredPaper): Promise<void> {
  return runTx<void>([STORE_PAPERS], 'readwrite', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_PAPERS).put(paper);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function updatePaperProgress(id: string, lastPage: number): Promise<void> {
  const existing = await getPaper(id);
  if (!existing) return;
  await savePaper({
    ...existing,
    lastPage,
    lastReadAt: new Date().toISOString(),
  });
}

export async function deletePaper(id: string): Promise<void> {
  return runTx<void>([STORE_PAPERS, STORE_ANNOTATIONS, STORE_ARTIFACTS], 'readwrite', (tx, resolve, reject) => {
    tx.objectStore(STORE_PAPERS).delete(id);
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
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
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
  return runTx<void>([STORE_ANNOTATIONS], 'readwrite', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_ANNOTATIONS).put(annotation);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function deleteAnnotation(id: string): Promise<void> {
  return runTx<void>([STORE_ANNOTATIONS], 'readwrite', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_ANNOTATIONS).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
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
  return runTx<void>([STORE_ARTIFACTS], 'readwrite', (tx, resolve, reject) => {
    const req = tx.objectStore(STORE_ARTIFACTS).put({
      ...artifacts,
      updatedAt: new Date().toISOString(),
    });
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
