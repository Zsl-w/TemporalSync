import {
  getPaperPdfBlob,
  listAllCollectionsForSync,
  listAllPapersForSync,
  listLocalPdfIds,
  updatePaperMeta,
  upsertFromSync,
} from '../lib/readerDb';
import { ReaderUnauthorizedError } from '../lib/readerAuth';
import type { PaperAnnotation, PaperCollection, StoredPaper } from '../pages/PaperReader/types';
import { HiFiUnavailableError, workerFetch } from './hifiService';

export interface LibrarySnapshot {
  papers: StoredPaper[];
  collections: PaperCollection[];
  serverTime?: string;
}

export interface MergedLibraryResult {
  mergedPapers: StoredPaper[];
  mergedCollections: PaperCollection[];
  toWriteLocalPapers: StoredPaper[];
  toWriteLocalCollections: PaperCollection[];
  toPushPapers: StoredPaper[];
  toPushCollections: PaperCollection[];
}

export type LibrarySyncOutcome =
  | { status: 'synced'; syncedAt: string }
  | { status: 'offline' }
  | { status: 'unauthorized' };

function parseTimeMs(iso?: string): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function stripForSync(paper: StoredPaper): StoredPaper {
  const { extractedPages: _pages, pdfBlob: _blob, annotationCount: _count, ...rest } = paper;
  void _pages;
  void _blob;
  void _count;
  return rest;
}

function mergeById<T extends { id: string; updatedAt?: string; deletedAt?: string }>(
  localItems: T[],
  remoteItems: T[],
  sanitizeRemote: (item: T) => T = (x) => x,
  sanitizeLocal: (item: T) => T = (x) => x,
): { merged: T[]; toWriteLocal: T[]; toPush: T[] } {
  const localMap = new Map<string, T>();
  const remoteMap = new Map<string, T>();
  for (const item of localItems) localMap.set(item.id, item);
  for (const item of remoteItems) remoteMap.set(item.id, item);

  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: T[] = [];
  const toWriteLocal: T[] = [];
  const toPush: T[] = [];

  for (const id of allIds) {
    const local = localMap.get(id);
    const remote = remoteMap.get(id);

    if (local && !remote) {
      merged.push(local);
      toPush.push(sanitizeLocal(local));
      continue;
    }
    if (!local && remote) {
      const cleaned = sanitizeRemote(remote);
      merged.push(cleaned);
      toWriteLocal.push(cleaned);
      continue;
    }
    if (!local || !remote) continue;

    const localMs = parseTimeMs(local.updatedAt ?? (local as { lastReadAt?: string }).lastReadAt);
    const remoteMs = parseTimeMs(remote.updatedAt ?? (remote as { lastReadAt?: string }).lastReadAt);

    if (remoteMs > localMs) {
      const cleaned = sanitizeRemote(remote);
      merged.push(cleaned);
      toWriteLocal.push(cleaned);
    } else if (localMs > remoteMs) {
      merged.push(local);
      toPush.push(sanitizeLocal(local));
    } else {
      // Tie-break: propagate deletion or keep remote cloud-pdf flag if known.
      if (remote.deletedAt && !local.deletedAt) {
        const cleaned = sanitizeRemote(remote);
        merged.push(cleaned);
        toWriteLocal.push(cleaned);
      } else if (local.deletedAt && !remote.deletedAt) {
        merged.push(local);
        toPush.push(sanitizeLocal(local));
      } else {
        const remotePdfFlag = (remote as { hasCloudPdf?: boolean }).hasCloudPdf;
        const localPdfFlag = (local as { hasCloudPdf?: boolean }).hasCloudPdf;
        if (remotePdfFlag && !localPdfFlag) {
          const updated = { ...local, hasCloudPdf: true } as T;
          merged.push(updated);
          toWriteLocal.push(updated);
        } else {
          merged.push(local);
        }
      }
    }
  }

  return { merged, toWriteLocal, toPush };
}

export function mergeLibrarySnapshots(
  localPapers: StoredPaper[],
  localCollections: PaperCollection[],
  remote: LibrarySnapshot,
): MergedLibraryResult {
  const papersResult = mergeById<StoredPaper>(
    localPapers,
    remote.papers ?? [],
    (p) => p,
    stripForSync,
  );
  const colsResult = mergeById<PaperCollection>(
    localCollections,
    remote.collections ?? [],
  );

  return {
    mergedPapers: papersResult.merged,
    mergedCollections: colsResult.merged,
    toWriteLocalPapers: papersResult.toWriteLocal,
    toWriteLocalCollections: colsResult.toWriteLocal,
    toPushPapers: papersResult.toPush,
    toPushCollections: colsResult.toPush,
  };
}

async function hasPdfMagic(blob: Blob): Promise<boolean> {
  const head = await blob.slice(0, 64).text();
  return head.trimStart().startsWith('%PDF-');
}

function isNetworkOrUnavailable(error: unknown): boolean {
  return error instanceof HiFiUnavailableError || error instanceof TypeError;
}

export async function pushPaperMeta(paper: StoredPaper): Promise<boolean> {
  try {
    const res = await workerFetch(
      `/v1/library/papers/${encodeURIComponent(paper.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stripForSync(paper)),
      },
      undefined,
      15_000,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function pushPaperDelete(id: string, deletedAt?: string): Promise<boolean> {
  try {
    const qs = deletedAt ? `?deletedAt=${encodeURIComponent(deletedAt)}` : '';
    const res = await workerFetch(
      `/v1/library/papers/${encodeURIComponent(id)}${qs}`,
      { method: 'DELETE' },
      undefined,
      15_000,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function uploadPaperPdf(paperId: string, pdfBlob: Blob): Promise<boolean> {
  try {
    const form = new FormData();
    form.append('pdf', pdfBlob, `${paperId.replace(/[^A-Za-z0-9._-]+/g, '_')}.pdf`);
    const res = await workerFetch(
      `/v1/library/papers/${encodeURIComponent(paperId)}/pdf`,
      { method: 'PUT', body: form },
      undefined,
      120_000,
    );
    if (!res.ok) return false;
    await updatePaperMeta(paperId, { hasCloudPdf: true, pdfSizeBytes: pdfBlob.size });
    return true;
  } catch {
    return false;
  }
}

export async function downloadPaperPdf(paperId: string, signal?: AbortSignal): Promise<Blob> {
  const res = await workerFetch(
    `/v1/library/papers/${encodeURIComponent(paperId)}/pdf`,
    { method: 'GET' },
    signal,
    120_000,
  );
  if (!res.ok) {
    throw new Error(`云端原 PDF 拉取失败（HTTP ${res.status}）。`);
  }
  const blob = await res.blob();
  if (!(await hasPdfMagic(blob))) {
    throw new Error('云端返回的文件不是有效的 PDF。');
  }
  return blob;
}

export async function pushCollection(collection: PaperCollection): Promise<boolean> {
  try {
    const res = await workerFetch(
      `/v1/library/collections/${encodeURIComponent(collection.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(collection),
      },
      undefined,
      15_000,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function pushCollectionDelete(id: string, deletedAt?: string): Promise<boolean> {
  try {
    const qs = deletedAt ? `?deletedAt=${encodeURIComponent(deletedAt)}` : '';
    const res = await workerFetch(
      `/v1/library/collections/${encodeURIComponent(id)}${qs}`,
      { method: 'DELETE' },
      undefined,
      15_000,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function pullPaperAnnotations(paperId: string): Promise<{
  annotations: PaperAnnotation[];
  updatedAt: string | null;
} | null> {
  try {
    const res = await workerFetch(
      `/v1/library/papers/${encodeURIComponent(paperId)}/annotations`,
      { method: 'GET' },
      undefined,
      15_000,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { annotations?: unknown; updatedAt?: unknown };
    return {
      annotations: Array.isArray(data.annotations) ? (data.annotations as PaperAnnotation[]) : [],
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
    };
  } catch {
    return null;
  }
}

export async function pushPaperAnnotations(
  paperId: string,
  annotations: PaperAnnotation[],
): Promise<boolean> {
  try {
    const res = await workerFetch(
      `/v1/library/papers/${encodeURIComponent(paperId)}/annotations`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          annotations,
          updatedAt: new Date().toISOString(),
        }),
      },
      undefined,
      20_000,
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function uploadMissingLocalPdfs(papers: StoredPaper[]): Promise<void> {
  const localIds = await listLocalPdfIds();
  const candidates = papers.filter((p) => !p.deletedAt && !p.hasCloudPdf && localIds.has(p.id));
  for (const paper of candidates.slice(0, 6)) {
    const blob = await getPaperPdfBlob(paper.id);
    if (blob) {
      await uploadPaperPdf(paper.id, blob);
    }
  }
}

export async function syncLibraryWithServer(options?: {
  signal?: AbortSignal;
  onPdfsUploaded?: () => void;
}): Promise<LibrarySyncOutcome> {
  try {
    const res = await workerFetch('/v1/library/snapshot', { method: 'GET' }, options?.signal, 15_000);
    if (!res.ok) return { status: 'offline' };
    const remote = (await res.json()) as LibrarySnapshot;

    const [localPapers, localCollections] = await Promise.all([
      listAllPapersForSync(),
      listAllCollectionsForSync(),
    ]);

    const merged = mergeLibrarySnapshots(localPapers, localCollections, remote);

    if (merged.toWriteLocalPapers.length || merged.toWriteLocalCollections.length) {
      await upsertFromSync(merged.toWriteLocalPapers, merged.toWriteLocalCollections);
    }

    if (merged.toPushPapers.length || merged.toPushCollections.length) {
      await workerFetch(
        '/v1/library/batch',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            papers: merged.toPushPapers,
            collections: merged.toPushCollections,
          }),
        },
        options?.signal,
        30_000,
      ).catch(() => {});
    }

    void uploadMissingLocalPdfs(merged.mergedPapers).then(() => {
      options?.onPdfsUploaded?.();
    }).catch(() => {});

    return {
      status: 'synced',
      syncedAt: remote.serverTime ?? new Date().toISOString(),
    };
  } catch (error) {
    if (error instanceof ReaderUnauthorizedError) return { status: 'unauthorized' };
    if (isNetworkOrUnavailable(error)) return { status: 'offline' };
    return { status: 'offline' };
  }
}
