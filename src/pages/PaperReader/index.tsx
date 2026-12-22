import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { formatBibTeX, stitchSelectedText } from '../../../shared/reader-validation';
import { hashSourceText } from '../../../shared/text-protection';
import {
  BLOCKS_VERSION,
  buildContextExcerpt,
  detectHeadingOutline,
  extractDocumentLayout,
  extractOutline,
  openPdfFromBuffer,
  type PdfDocumentProxy,
} from '../../lib/pdfEngine';
import {
  findReferencesStart,
  getTranslatableBlocksForPage,
  recomputeContinuationLinks,
} from '../../lib/pdfLayout';
import {
  deleteAnnotation,
  deletePaper,
  getAiArtifacts,
  getHiFiPdfRecord,
  getPaperPdfBlob,
  listAnnotations,
  listPapers,
  saveAiArtifacts,
  saveAnnotation,
  saveHiFiPdfRecord,
  savePaper,
  updatePaperProgress,
} from '../../lib/readerDb';
import {
  buildBlockBatches,
  runResilientTranslationQueue,
  type ResilientTranslationTask,
} from '../../lib/translationQueue';
import {
  applyLayoutAuditResult,
  buildLayoutAuditPayload,
} from '../../lib/layoutAudit';
import {
  fetchRemotePdf,
  requestKeyedParagraphTranslationsDetailed,
  requestPageLayoutAudit,
  requestPaperChat,
  requestPaperGlossary,
  requestPaperGuide,
  requestPaperMindMap,
  requestSelectionExplain,
  requestSingleTranslation,
  resolvePaper,
} from '../../services/readerService';
import {
  clearCachedHiFiTicket,
  computeGlossaryFingerprint,
  translatePdfHiFi,
  type HiFiJobStatus,
  type HiFiTranslateScope,
} from '../../services/hifiService';
import {
  ReaderUnauthorizedError,
  fetchReaderAuthStatus,
  lockReader,
  subscribeReaderAuthChange,
} from '../../lib/readerAuth';
import { BilingualView } from './components/BilingualView';
import { CitationModal } from './components/CitationModal';
import { GlossaryModal } from './components/GlossaryModal';
import { HiFiBilingualView } from './components/HiFiBilingualView';
import { LeftDrawer } from './components/LeftDrawer';
import { PaperLibrary } from './components/PaperLibrary';
import { PdfViewport } from './components/PdfViewport';
import { ReaderLockScreen } from './components/ReaderLockScreen';
import { ReaderToolbar } from './components/ReaderToolbar';
import { RightAssistantPanel } from './components/RightAssistantPanel';
import type {
  AnnotationColor,
  AnnotationType,
  BilingualParagraph,
  BlockTranslationEntry,
  LeftDrawerTab,
  NormalizedRect,
  OutlineNode,
  PageTextBlock,
  PageTextData,
  PaperAiArtifacts,
  PaperAnnotation,
  PaperGlossary,
  ReaderViewMode,
  RightPanelTab,
  StoredPaper,
} from './types';

const MAX_LOCAL_PDF_BYTES = 50 * 1024 * 1024;
const CONTEXT_WINDOW_CHARS = 200;

function isAbortError(error: unknown): boolean {
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'AbortError';
  }
  return error instanceof Error && error.name === 'AbortError';
}

function buildBlocksContextMap(
  pages: PageTextData[],
): Map<string, { prevContext?: string; nextContext?: string }> {
  const byId = new Map<string, PageTextBlock>();
  for (const page of pages) {
    for (const block of page.blocks ?? []) {
      byId.set(block.id, block);
    }
  }

  const contextMap = new Map<string, { prevContext?: string; nextContext?: string }>();
  for (const block of byId.values()) {
    const prevBlock = block.continuationOfBlockId ? byId.get(block.continuationOfBlockId) : undefined;
    const nextBlock = block.continuedByBlockId ? byId.get(block.continuedByBlockId) : undefined;
    const prevContext = prevBlock?.text.trim().slice(-CONTEXT_WINDOW_CHARS).trim() || undefined;
    const nextContext = nextBlock?.text.trim().slice(0, CONTEXT_WINDOW_CHARS).trim() || undefined;
    if (prevContext || nextContext) {
      contextMap.set(block.id, {
        ...(prevContext ? { prevContext } : {}),
        ...(nextContext ? { nextContext } : {}),
      });
    }
  }
  return contextMap;
}

function isEntryMatchingBlock(
  entry: BlockTranslationEntry | undefined,
  block: PageTextBlock,
): entry is BlockTranslationEntry {
  if (!entry || entry.status !== 'done') return false;
  if (!entry.translation.trim()) return false;
  return entry.sourceHash === hashSourceText(block.text);
}

function remapTranslationsForAuditedPage(
  pageNumber: number,
  nextBlocks: PageTextBlock[],
  existingEntries: Record<string, BlockTranslationEntry>,
): Record<string, BlockTranslationEntry> {
  const prefix = `p${pageNumber}-`;
  const byHash = new Map<string, BlockTranslationEntry[]>();

  // Collect all prior entries belonging to this page keyed by sourceHash.
  for (const [id, entry] of Object.entries(existingEntries)) {
    if (!id.startsWith(prefix)) continue;
    const key = entry.sourceHash || hashSourceText(entry.source);
    const list = byHash.get(key) ?? [];
    list.push(entry);
    byHash.set(key, list);
  }

  // Prune all old keys for this page; only keep entries that match a post-audit block by sourceHash.
  const next: Record<string, BlockTranslationEntry> = {};
  for (const [id, entry] of Object.entries(existingEntries)) {
    if (!id.startsWith(prefix)) next[id] = entry;
  }

  for (const block of nextBlocks) {
    const hash = hashSourceText(block.text);
    const candidates = byHash.get(hash);
    if (!candidates?.length) continue;
    // Prefer exact same blockId if present, else take the first matching entry.
    const exactIdx = candidates.findIndex((c) => c.blockId === block.id);
    const picked = exactIdx >= 0 ? candidates.splice(exactIdx, 1)[0] : candidates.shift()!;
    next[block.id] = {
      ...picked,
      blockId: block.id,
      sourceHash: hash,
      source: block.text,
    };
  }
  return next;
}

function applyReferencesAcrossPages(
  pages: PageTextData[],
  refStart: { pageNumber: number; blockIndex: number } | null,
): PageTextData[] {
  if (!refStart) return pages;
  const appendixRe = /^(?:\d+(?:\.\d+)*\.?\s+|[A-Z]\.?\s+)?(?:appendix|supplementary(?:\s+(?:material|information|methods|data|text))?|supplemental(?:\s+(?:material|information|methods|data))?|supporting\s+information|extended\s+data|acknowledgments?|acknowledgements?|author\s+contributions?|funding|conflicts?\s+of\s+interest|competing\s+interests?|ethics\s+(?:statement|approval)|data\s+availability|附录|补充材料|致谢)\b/i;
  let inRefs = false;
  return pages.map((page) => {
    const blocks = page.blocks ?? [];
    if (!blocks.length) return page;
    let changed = false;
    const nextBlocks = blocks.map((b, idx) => {
      if (!inRefs) {
        if (page.pageNumber === refStart.pageNumber && idx === refStart.blockIndex) {
          inRefs = true;
        } else {
          return b;
        }
      }
      const trimmed = b.text.trim();
      const isAppendixHeading =
        b.role === 'appendix_heading'
        || (appendixRe.test(trimmed) && trimmed.length <= 100 && !/[.?!。！？]$/.test(trimmed));
      if (isAppendixHeading) {
        inRefs = false;
        if (b.role !== 'appendix_heading' || b.translatable !== true) {
          changed = true;
          return { ...b, role: 'appendix_heading' as const, translatable: true, protectReason: undefined };
        }
        return b;
      }
      if (
        b.role !== 'header_footer'
        && b.role !== 'formula'
        && b.role !== 'table_cell'
        && b.role !== 'figure_label'
      ) {
        if (b.role !== 'reference' || b.translatable !== false) {
          changed = true;
          return {
            ...b,
            role: 'reference' as const,
            translatable: false,
            protectReason: 'reference' as const,
          };
        }
      }
      return b;
    });
    return changed ? { ...page, blocks: nextBlocks } : page;
  });
}

function deriveTranslationsByBlockId(
  saved: PaperAiArtifacts,
  pages: PageTextData[],
): Record<string, BlockTranslationEntry> {
  const blockById = new Map<string, PageTextBlock>();
  for (const page of pages) {
    for (const block of page.blocks ?? []) {
      blockById.set(block.id, block);
    }
  }

  if (saved.translationsByBlockId) {
    const normalized: Record<string, BlockTranslationEntry> = {};
    for (const [id, entry] of Object.entries(saved.translationsByBlockId)) {
      const block = blockById.get(id);
      if (block && entry.sourceHash && entry.sourceHash !== hashSourceText(block.text)) {
        // Drop stale entries whose sourceHash no longer matches current layout block text.
        continue;
      }
      if (entry.status === 'translating' || entry.status === 'queued') {
        normalized[id] = {
          ...entry,
          status: entry.translation.trim() ? 'done' : 'idle',
        };
      } else {
        normalized[id] = entry;
      }
    }
    return normalized;
  }

  const derived: Record<string, BlockTranslationEntry> = {};
  for (const paragraphs of Object.values(saved.bilingualPages)) {
    for (const item of paragraphs) {
      if (!item.blockId) continue;
      const block = blockById.get(item.blockId);
      const source = item.source || block?.text || '';
      const hash = hashSourceText(source);
      if (block && hash !== hashSourceText(block.text)) continue;
      derived[item.blockId] = {
        blockId: item.blockId,
        sourceHash: hash,
        source,
        translation: item.translation,
        status: item.translation.trim() ? 'done' : 'idle',
        updatedAt: saved.updatedAt,
      };
    }
  }
  return derived;
}

function mirrorEntriesToBilingualPages(
  base: Record<number, BilingualParagraph[]>,
  pages: PageTextData[],
  entries: Record<string, BlockTranslationEntry>,
  targetPageNumbers: Iterable<number>,
): Record<number, BilingualParagraph[]> {
  const pageMap = new Map<number, PageTextData>();
  for (const page of pages) {
    pageMap.set(page.pageNumber, page);
  }

  const next = { ...base };
  for (const pageNum of targetPageNumbers) {
    const blocks = pageMap.get(pageNum)?.blocks ?? [];
    const pairs: BilingualParagraph[] = [];
    let idx = 0;
    for (const block of blocks) {
      const entry = entries[block.id];
      if (!isEntryMatchingBlock(entry, block)) continue;
      pairs.push({
        index: idx,
        blockId: block.id,
        source: block.text,
        translation: entry.translation,
      });
      idx += 1;
    }
    if (pairs.length > 0) {
      next[pageNum] = pairs;
    } else {
      delete next[pageNum];
    }
  }
  return next;
}

const PaperReaderWorkspace: React.FC<{ onLock: () => void }> = ({ onLock }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const workbenchRef = useRef<HTMLDivElement>(null);

  // Library state
  const [papers, setPapers] = useState<StoredPaper[]>([]);
  const [isLoadingLibrary, setIsLoadingLibrary] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [citationTarget, setCitationTarget] = useState<StoredPaper | null>(null);

  // Active reading session
  const [activePaper, setActivePaper] = useState<StoredPaper | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentProxy | null>(null);
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [pagesText, setPagesText] = useState<PageTextData[]>([]);
  const [annotations, setAnnotations] = useState<PaperAnnotation[]>([]);
  const [artifacts, setArtifacts] = useState<PaperAiArtifacts | null>(null);

  // Viewport & panel controls
  const [currentPage, setCurrentPage] = useState(1);
  const [jumpRequest, setJumpRequest] = useState<{ page: number; nonce: number } | null>(null);
  const [scale, setScale] = useState(1.1);
  const [fitWidth, setFitWidth] = useState(true);
  const [viewMode, setViewMode] = useState<ReaderViewMode>('pdf');
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  ));
  const [leftDrawerTab, setLeftDrawerTab] = useState<LeftDrawerTab>('outline');
  const [rightPanelOpen, setRightPanelOpen] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  ));
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>('ai');
  const [rightPanelWidth, setRightPanelWidth] = useState(370);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // AI & translation interaction state
  const [panelError, setPanelError] = useState<string | null>(null);
  const [isGeneratingGuide, setIsGeneratingGuide] = useState(false);
  const [isGeneratingMindMap, setIsGeneratingMindMap] = useState(false);
  const [isChatPending, setIsChatPending] = useState(false);
  const [attachedSelection, setAttachedSelection] = useState('');
  const [translateSource, setTranslateSource] = useState('');
  const [translateResult, setTranslateResult] = useState('');
  const [isTranslatingText, setIsTranslatingText] = useState(false);
  const [autoTranslateOnSelect, setAutoTranslateOnSelect] = useState(true);
  const [paragraphStitching, setParagraphStitching] = useState(true);
  const [isTranslatingPage, setIsTranslatingPage] = useState<number | null>(null);
  const [activeTranslatingPages, setActiveTranslatingPages] = useState<Set<number>>(() => new Set());
  const [fullTranslateProgress, setFullTranslateProgress] = useState<{ done: number; total: number } | null>(null);
  const [translationsByBlockId, setTranslationsByBlockId] = useState<Record<string, BlockTranslationEntry>>({});
  const cancelFullTranslateRef = useRef(false);
  const translateAbortRef = useRef<AbortController | null>(null);
  const isTranslatingBlocksRef = useRef(false);
  const translationsByBlockIdRef = useRef<Record<string, BlockTranslationEntry>>({});
  const artifactsRef = useRef<PaperAiArtifacts | null>(null);
  const activePaperIdRef = useRef<string | null>(null);
  const sessionSeqRef = useRef(0);
  const pdfDocRef = useRef<PdfDocumentProxy | null>(null);
  const annotationsRef = useRef<PaperAnnotation[]>([]);
  const currentPageRef = useRef(1);
  const [isGlossaryOpen, setIsGlossaryOpen] = useState(false);
  const [isGeneratingGlossary, setIsGeneratingGlossary] = useState(false);
  const [bilingualError, setBilingualError] = useState<string | null>(null);

  // High-fidelity BabelDOC translated PDF state
  const [hifiPdfDoc, setHifiPdfDoc] = useState<PdfDocumentProxy | null>(null);
  const [hifiPdfBlob, setHifiPdfBlob] = useState<Blob | null>(null);
  const [hifiMeta, setHifiMeta] = useState<{ jobId: string; glossaryFingerprint: string; scope?: HiFiTranslateScope; updatedAt: string } | null>(null);
  const [hifiScope, setHifiScope] = useState<HiFiTranslateScope>('body');
  const [hifiJobProgress, setHifiJobProgress] = useState<HiFiJobStatus | null>(null);
  const [isHiFiTranslating, setIsHiFiTranslating] = useState(false);
  const [hifiError, setHifiError] = useState<string | null>(null);
  const hifiPdfDocRef = useRef<PdfDocumentProxy | null>(null);
  const hifiAbortRef = useRef<AbortController | null>(null);

  const isCurrentSession = useCallback((targetPaperId: string, sessionSeq: number): boolean => (
    sessionSeqRef.current === sessionSeq && activePaperIdRef.current === targetPaperId
  ), []);

  const scheduleDestroyDoc = useCallback((doc: PdfDocumentProxy | null) => {
    if (!doc) return;
    window.setTimeout(() => {
      void doc.loadingTask.destroy().catch(() => {});
    }, 0);
  }, []);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    artifactsRef.current = artifacts;
  }, [artifacts]);

  useEffect(() => {
    activePaperIdRef.current = activePaper?.id ?? null;
  }, [activePaper]);

  useEffect(() => {
    pdfDocRef.current = pdfDoc;
  }, [pdfDoc]);

  useEffect(() => {
    hifiPdfDocRef.current = hifiPdfDoc;
  }, [hifiPdfDoc]);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  const cancelActiveTranslation = useCallback(() => {
    cancelFullTranslateRef.current = true;
    const controller = translateAbortRef.current;
    translateAbortRef.current = null;
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
  }, []);

  const cancelActiveHiFi = useCallback(() => {
    const controller = hifiAbortRef.current;
    hifiAbortRef.current = null;
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
  }, []);

  useEffect(() => () => {
    sessionSeqRef.current += 1;
    cancelActiveTranslation();
    cancelActiveHiFi();
    const doc = pdfDocRef.current;
    pdfDocRef.current = null;
    if (doc) {
      void doc.loadingTask.destroy().catch(() => {});
    }
    const hifiDoc = hifiPdfDocRef.current;
    hifiPdfDocRef.current = null;
    if (hifiDoc) {
      void hifiDoc.loadingTask.destroy().catch(() => {});
    }
  }, [cancelActiveTranslation, cancelActiveHiFi]);

  const updateTranslationsMap = useCallback((
    updater: (prev: Record<string, BlockTranslationEntry>) => Record<string, BlockTranslationEntry>,
  ) => {
    const next = updater(translationsByBlockIdRef.current);
    translationsByBlockIdRef.current = next;
    setTranslationsByBlockId(next);
    return next;
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const list = await listPapers();
      setPapers(list);
      return list;
    } catch {
      return [];
    } finally {
      setIsLoadingLibrary(false);
    }
  }, []);

  const openStoredPaper = useCallback(async (paper: StoredPaper) => {
    const nextSeq = ++sessionSeqRef.current;
    cancelActiveTranslation();
    cancelActiveHiFi();
    const prevDoc = pdfDocRef.current;
    const prevHiFiDoc = hifiPdfDocRef.current;
    hifiPdfDocRef.current = null;
    setImportError(null);
    setPanelError(null);
    setBilingualError(null);
    setHifiError(null);
    setHifiJobProgress(null);
    setIsHiFiTranslating(false);
    setHifiPdfDoc(null);
    setHifiPdfBlob(null);
    setHifiMeta(null);
    setIsTranslatingPage(null);
    setActiveTranslatingPages(new Set());
    setFullTranslateProgress(null);
    setIsGeneratingGuide(false);
    setIsGeneratingMindMap(false);
    setIsChatPending(false);
    setIsTranslatingText(false);
    setIsGeneratingGlossary(false);

    let openedDoc: PdfDocumentProxy | null = null;
    let openedHiFiDoc: PdfDocumentProxy | null = null;
    try {
      const pdfBlob = paper.pdfBlob instanceof Blob ? paper.pdfBlob : await getPaperPdfBlob(paper.id);
      if (sessionSeqRef.current !== nextSeq) return;
      if (!pdfBlob) {
        throw new Error('Stored PDF file is missing. Please re-import this paper.');
      }
      const buffer = await pdfBlob.arrayBuffer();
      if (sessionSeqRef.current !== nextSeq) return;
      const doc = await openPdfFromBuffer(buffer);
      openedDoc = doc;
      if (sessionSeqRef.current !== nextSeq) {
        void doc.loadingTask.destroy().catch(() => {});
        return;
      }

      const [toc, savedAnnotations, savedArtifacts, savedHiFi] = await Promise.all([
        extractOutline(doc),
        listAnnotations(paper.id),
        getAiArtifacts(paper.id),
        getHiFiPdfRecord(paper.id).catch(() => undefined),
      ]);
      if (sessionSeqRef.current !== nextSeq) {
        void doc.loadingTask.destroy().catch(() => {});
        return;
      }

      const needsBlocks = !paper.extractedPages?.length || paper.extractedPages[0]?.blocksVersion !== BLOCKS_VERSION;
      const layoutVersionMismatch = savedArtifacts.layoutVersion !== BLOCKS_VERSION;
      const hasStaleTranslations =
        Object.keys(savedArtifacts.bilingualPages).length > 0
        || Object.keys(savedArtifacts.translationsByBlockId ?? {}).length > 0
        || layoutVersionMismatch;

      const initialPages = paper.extractedPages ?? [];
      let effectiveArtifacts = savedArtifacts;
      let initialTranslations: Record<string, BlockTranslationEntry>;

      if (needsBlocks || layoutVersionMismatch) {
        initialTranslations = {};
        if (hasStaleTranslations) {
          effectiveArtifacts = {
            ...savedArtifacts,
            bilingualPages: {},
            translationsByBlockId: {},
            layoutVersion: BLOCKS_VERSION,
          };
        }
      } else {
        initialTranslations = deriveTranslationsByBlockId(savedArtifacts, initialPages);
      }

      activePaperIdRef.current = paper.id;
      artifactsRef.current = effectiveArtifacts;
      translationsByBlockIdRef.current = initialTranslations;

      setPdfDoc(doc);
      pdfDocRef.current = doc;
      setActivePaper({ ...paper, pdfBlob: undefined });
      setAnnotations(savedAnnotations);
      setArtifacts(effectiveArtifacts);
      setTranslationsByBlockId(initialTranslations);
      setCurrentPage(Math.min(Math.max(1, paper.lastPage || 1), doc.numPages));
      setOutline(toc);
      setPagesText(initialPages);
      setSearchParams({ paper: paper.id }, { replace: true });

      if (prevDoc && prevDoc !== doc) {
        scheduleDestroyDoc(prevDoc);
      }
      if (prevHiFiDoc) {
        scheduleDestroyDoc(prevHiFiDoc);
      }

      // Open cached high-fidelity translated PDF in the background if available.
      if (savedHiFi) {
        void (async () => {
          try {
            const hifiBuffer = await savedHiFi.pdfBlob.arrayBuffer();
            if (!isCurrentSession(paper.id, nextSeq)) return;
            const hDoc = await openPdfFromBuffer(hifiBuffer);
            openedHiFiDoc = hDoc;
            if (!isCurrentSession(paper.id, nextSeq)) {
              void hDoc.loadingTask.destroy().catch(() => {});
              return;
            }
            hifiPdfDocRef.current = hDoc;
            setHifiPdfDoc(hDoc);
            setHifiPdfBlob(savedHiFi.pdfBlob);
            setHifiMeta({
              jobId: savedHiFi.jobId,
              glossaryFingerprint: savedHiFi.glossaryFingerprint,
              scope: savedHiFi.scope ?? 'full',
              updatedAt: savedHiFi.updatedAt,
            });
            setHifiScope(savedHiFi.scope ?? 'body');
          } catch {
            if (openedHiFiDoc && openedHiFiDoc !== hifiPdfDocRef.current) {
              void openedHiFiDoc.loadingTask.destroy().catch(() => {});
            }
          }
        })();
      }

      // Always clear stale layoutVersion artifacts unconditionally even if blocks are already current.
      if (!needsBlocks && layoutVersionMismatch && hasStaleTranslations) {
        await saveAiArtifacts(effectiveArtifacts);
        if (!isCurrentSession(paper.id, nextSeq)) return;
      }

      // Extract text & spatial blocks lazily if not yet cached or older layout version
      if (needsBlocks) {
        const extracted = await extractDocumentLayout(doc, toc);
        if (!isCurrentSession(paper.id, nextSeq)) return;

        setPagesText(extracted);
        if (!toc.length) setOutline(detectHeadingOutline(extracted));
        await savePaper({ ...paper, pdfBlob: undefined, pageCount: doc.numPages, extractedPages: extracted });
        if (!isCurrentSession(paper.id, nextSeq)) return;

        if (hasStaleTranslations) {
          const cleared: PaperAiArtifacts = {
            ...(artifactsRef.current?.paperId === paper.id ? artifactsRef.current : effectiveArtifacts),
            bilingualPages: {},
            translationsByBlockId: {},
            layoutVersion: BLOCKS_VERSION,
          };
          artifactsRef.current = cleared;
          translationsByBlockIdRef.current = {};
          setArtifacts(cleared);
          setTranslationsByBlockId({});
          await saveAiArtifacts(cleared);
        }
      } else if (!toc.length) {
        setOutline(detectHeadingOutline(paper.extractedPages!));
      }
    } catch (error) {
      if (openedDoc && openedDoc !== pdfDocRef.current) {
        void openedDoc.loadingTask.destroy().catch(() => {});
      }
      if (sessionSeqRef.current === nextSeq) {
        setImportError(error instanceof Error ? error.message : 'Unable to open PDF document.');
      }
    }
  }, [cancelActiveTranslation, cancelActiveHiFi, isCurrentSession, scheduleDestroyDoc, setSearchParams]);

  // Initial load + deep link support (?paper= or ?import=)
  useEffect(() => {
    let active = true;
    (async () => {
      const list = await refreshLibrary();
      if (!active) return;
      const paperId = searchParams.get('paper');
      if (paperId) {
        const target = list.find((p) => p.id === paperId);
        if (target) await openStoredPaper(target);
      }
    })();
    return () => { active = false; };
  }, []); // Run once on mount to hydrate IndexedDB

  const handleUploadFile = async (file: File) => {
    setImportError(null);
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setImportError('Please select a valid PDF file.');
      return;
    }
    if (file.size > MAX_LOCAL_PDF_BYTES) {
      setImportError('Local PDF files must be 50 MB or smaller.');
      return;
    }
    setIsImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      const doc = await openPdfFromBuffer(buffer);
      const now = new Date().toISOString();
      const cleanTitle = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Local Paper';
      const paper: StoredPaper = {
        id: `local-${crypto.randomUUID()}`,
        title: cleanTitle,
        authors: [],
        source: 'local',
        pageCount: doc.numPages,
        lastPage: 1,
        lastReadAt: now,
        createdAt: now,
        bibtex: formatBibTeX({ title: cleanTitle, authors: [] }),
        pdfBlob: file,
      };
      await doc.loadingTask.destroy();
      await savePaper(paper);
      await refreshLibrary();
      await openStoredPaper(paper);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Failed to parse local PDF.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportIdentifier = async (query: string) => {
    setImportError(null);
    setIsImporting(true);
    try {
      const meta = await resolvePaper(query);
      const existing = papers.find((p) => p.id === meta.id);
      if (existing) {
        await openStoredPaper(existing);
        return;
      }
      if (!meta.pdfUrl) {
        throw new Error(`Resolved "${meta.title}", but no open-access PDF URL was available. You can upload the PDF manually.`);
      }
      const pdfBlob = await fetchRemotePdf(meta.pdfUrl);
      const doc = await openPdfFromBuffer(await pdfBlob.arrayBuffer());
      const now = new Date().toISOString();
      const paper: StoredPaper = {
        id: meta.id,
        title: meta.title,
        authors: meta.authors,
        ...(meta.year ? { year: meta.year } : {}),
        ...(meta.venue ? { venue: meta.venue } : {}),
        ...(meta.doi ? { doi: meta.doi } : {}),
        ...(meta.arxivId ? { arxivId: meta.arxivId } : {}),
        ...(meta.abstract ? { abstract: meta.abstract } : {}),
        source: meta.source,
        pageCount: doc.numPages,
        lastPage: 1,
        lastReadAt: now,
        createdAt: now,
        bibtex: meta.bibtex,
        pdfBlob,
      };
      await doc.loadingTask.destroy();
      await savePaper(paper);
      await refreshLibrary();
      await openStoredPaper(paper);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Unable to import paper.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleDeletePaper = async (id: string) => {
    if (activePaper?.id === id) {
      sessionSeqRef.current += 1;
      cancelActiveTranslation();
      cancelActiveHiFi();
      const docToClose = pdfDocRef.current;
      pdfDocRef.current = null;
      const hifiDocToClose = hifiPdfDocRef.current;
      hifiPdfDocRef.current = null;
      activePaperIdRef.current = null;
      artifactsRef.current = null;
      translationsByBlockIdRef.current = {};
      setTranslationsByBlockId({});
      setArtifacts(null);
      setHifiPdfDoc(null);
      setHifiPdfBlob(null);
      setHifiMeta(null);
      setHifiJobProgress(null);
      setHifiError(null);
      setIsHiFiTranslating(false);
      setActivePaper(null);
      setPdfDoc(null);
      scheduleDestroyDoc(docToClose);
      scheduleDestroyDoc(hifiDocToClose);
    }
    await deletePaper(id);
    await refreshLibrary();
  };

  const handleBackToLibrary = async () => {
    sessionSeqRef.current += 1;
    cancelActiveTranslation();
    cancelActiveHiFi();
    const docToClose = pdfDocRef.current;
    pdfDocRef.current = null;
    const hifiDocToClose = hifiPdfDocRef.current;
    hifiPdfDocRef.current = null;
    const paperToSave = activePaper;
    activePaperIdRef.current = null;
    artifactsRef.current = null;
    setIsTranslatingPage(null);
    setActiveTranslatingPages(new Set());
    setFullTranslateProgress(null);
    setHifiPdfDoc(null);
    setHifiPdfBlob(null);
    setHifiMeta(null);
    setHifiJobProgress(null);
    setHifiError(null);
    setIsHiFiTranslating(false);
    translationsByBlockIdRef.current = {};
    setTranslationsByBlockId({});
    setArtifacts(null);
    // Unmount PDF consumers before tearing down the worker to avoid sendWithPromise on null transport.
    setPdfDoc(null);
    setActivePaper(null);
    setSearchParams({}, { replace: true });
    if (paperToSave) {
      await updatePaperProgress(paperToSave.id, currentPage);
      await refreshLibrary();
    }
    scheduleDestroyDoc(docToClose);
    scheduleDestroyDoc(hifiDocToClose);
  };

  const handleStartHiFiTranslate = useCallback(async (force = false) => {
    if (!activePaper || isHiFiTranslating) return;
    const paperId = activePaper.id;
    const paperTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    cancelActiveHiFi();
    const controller = new AbortController();
    hifiAbortRef.current = controller;
    setHifiError(null);
    setIsHiFiTranslating(true);
    setHifiJobProgress({ jobId: '', status: 'queued', progress: 0, stage: '正在上传 PDF 到 BabelDOC…' });

    let nextDoc: PdfDocumentProxy | null = null;
    try {
      const pdfBlob = await getPaperPdfBlob(paperId);
      if (!isCurrentSession(paperId, sessionSeq) || controller.signal.aborted) return;
      if (!pdfBlob) {
        throw new Error('找不到原始 PDF 文件，请重新导入论文。');
      }
      const result = await translatePdfHiFi({
        pdfBlob,
        filename: paperTitle || 'paper.pdf',
        glossary: artifactsRef.current?.glossary?.terms,
        scope: hifiScope,
        force,
        signal: controller.signal,
        onProgress: (status) => {
          if (isCurrentSession(paperId, sessionSeq)) {
            setHifiJobProgress(status);
          }
        },
      });
      if (!isCurrentSession(paperId, sessionSeq) || controller.signal.aborted) return;

      const buffer = await result.pdfBlob.arrayBuffer();
      if (!isCurrentSession(paperId, sessionSeq) || controller.signal.aborted) return;
      const opened = await openPdfFromBuffer(buffer);
      nextDoc = opened;
      if (!isCurrentSession(paperId, sessionSeq) || controller.signal.aborted) {
        void opened.loadingTask.destroy().catch(() => {});
        return;
      }

      const updatedAt = new Date().toISOString();
      await saveHiFiPdfRecord({
        id: paperId,
        pdfBlob: result.pdfBlob,
        jobId: result.jobId,
        glossaryFingerprint: result.glossaryFingerprint,
        scope: result.scope,
        updatedAt,
      }).catch(() => {
        // Keep in-memory translated PDF usable even if IndexedDB quota is full.
      });

      const prevDoc = hifiPdfDocRef.current;
      hifiPdfDocRef.current = opened;
      setHifiPdfDoc(opened);
      setHifiPdfBlob(result.pdfBlob);
      setHifiMeta({
        jobId: result.jobId,
        glossaryFingerprint: result.glossaryFingerprint,
        scope: result.scope,
        updatedAt,
      });
      setHifiJobProgress(null);
      if (prevDoc && prevDoc !== opened) {
        scheduleDestroyDoc(prevDoc);
      }
    } catch (error) {
      if (nextDoc && nextDoc !== hifiPdfDocRef.current) {
        void nextDoc.loadingTask.destroy().catch(() => {});
      }
      if (isAbortError(error) || controller.signal.aborted) return;
      if (error instanceof ReaderUnauthorizedError) {
        clearCachedHiFiTicket();
        onLock();
        return;
      }
      if (isCurrentSession(paperId, sessionSeq)) {
        setHifiError(error instanceof Error ? error.message : '高保真翻译失败，请稍后重试。');
        setHifiJobProgress(null);
      }
    } finally {
      if (hifiAbortRef.current === controller) {
        hifiAbortRef.current = null;
      }
      if (isCurrentSession(paperId, sessionSeq)) {
        setIsHiFiTranslating(false);
      }
    }
  }, [activePaper, isHiFiTranslating, hifiScope, cancelActiveHiFi, isCurrentSession, scheduleDestroyDoc, onLock]);

  const handleCancelHiFiTranslate = useCallback(() => {
    cancelActiveHiFi();
    setIsHiFiTranslating(false);
    setHifiJobProgress(null);
  }, [cancelActiveHiFi]);

  const hifiGlossaryChanged = useMemo(() => {
    if (!hifiMeta) return false;
    return computeGlossaryFingerprint(artifacts?.glossary?.terms) !== hifiMeta.glossaryFingerprint;
  }, [hifiMeta, artifacts?.glossary?.terms]);

  const handleVisiblePageChange = useCallback((page: number) => {
    setCurrentPage(page);
  }, []);

  // Persist reading progress periodically on page change
  useEffect(() => {
    if (!activePaper) return;
    const timer = window.setTimeout(() => {
      void updatePaperProgress(activePaper.id, currentPage);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [activePaper, currentPage]);

  const jumpToPage = useCallback((page: number) => {
    setCurrentPage(page);
    setJumpRequest((prev) => ({ page, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const jumpToPdfPage = useCallback((page: number) => {
    setViewMode('pdf');
    setCurrentPage(page);
    setJumpRequest((prev) => ({ page, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const isScannedPdf = useMemo(
    () => pagesText.length > 0 && pagesText.every((p) => (p.blocks?.length ?? 0) === 0),
    [pagesText],
  );
  const contextExcerpt = useMemo(() => buildContextExcerpt(pagesText), [pagesText]);
  const refStart = useMemo(() => findReferencesStart(pagesText, outline), [pagesText, outline]);
  const allBlocksContext = useMemo(() => buildBlocksContextMap(pagesText), [pagesText]);
  const translatablePageNumbers = useMemo(() => {
    if (!pdfDoc || isScannedPdf) return [];
    const pages: number[] = [];
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      if (getTranslatableBlocksForPage(pagesText, outline, pageNum).length > 0) {
        pages.push(pageNum);
      }
    }
    return pages;
  }, [pdfDoc, isScannedPdf, pagesText, outline]);

  const handleComputedFitScale = useCallback((computed: number) => {
    setScale(computed);
  }, []);

  const updateArtifactsForPaper = useCallback(async (
    targetPaperId: string,
    sessionSeq: number,
    updater: (prev: PaperAiArtifacts) => PaperAiArtifacts,
  ): Promise<PaperAiArtifacts | null> => {
    if (!isCurrentSession(targetPaperId, sessionSeq)) return null;
    const current = artifactsRef.current;
    if (!current || current.paperId !== targetPaperId) return null;
    const next = updater(current);
    artifactsRef.current = next;
    setArtifacts(next);
    await saveAiArtifacts(next);
    return next;
  }, [isCurrentSession]);

  const handleCreateAnnotation = async (payload: {
    page: number;
    type: AnnotationType;
    color: AnnotationColor;
    quote: string;
    rects: NormalizedRect[];
    openNotesTab?: boolean;
  }) => {
    if (!activePaper) return;
    const now = new Date().toISOString();
    const ann: PaperAnnotation = {
      id: `ann-${crypto.randomUUID()}`,
      paperId: activePaper.id,
      page: payload.page,
      type: payload.type,
      color: payload.color,
      quote: payload.quote,
      note: '',
      rects: payload.rects,
      createdAt: now,
      updatedAt: now,
    };
    setAnnotations((prev) => [...prev, ann].sort((a, b) => a.page - b.page));
    await saveAnnotation(ann);
    if (payload.openNotesTab) {
      setRightPanelTab('notes');
      setRightPanelOpen(true);
    }
  };

  const handleUpdateAnnotationNote = useCallback(async (id: string, note: string) => {
    const target = annotationsRef.current.find((a) => a.id === id);
    if (!target) return;
    const updated: PaperAnnotation = { ...target, note, updatedAt: new Date().toISOString() };
    setAnnotations((prev) => prev.map((a) => (a.id === id ? updated : a)));
    await saveAnnotation(updated);
  }, []);

  const handleDeleteAnnotation = async (id: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== id));
    await deleteAnnotation(id);
  };

  const handleRunTranslate = async (overrideSource?: string) => {
    if (!activePaper || isScannedPdf) return;
    const targetPaperId = activePaper.id;
    const targetTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    const raw = overrideSource ?? translateSource;
    const prepared = paragraphStitching ? stitchSelectedText(raw) : raw.trim();
    if (!prepared) return;
    setPanelError(null);
    setIsTranslatingText(true);
    try {
      const result = await requestSingleTranslation(targetTitle, prepared);
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setTranslateResult(result);
    } catch (error) {
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setPanelError(error instanceof Error ? error.message : 'Translation failed.');
    } finally {
      if (isCurrentSession(targetPaperId, sessionSeq)) {
        setIsTranslatingText(false);
      }
    }
  };

  const handleTranslateSelectionInline = async (rawSelection: string): Promise<string> => {
    if (!activePaper || isScannedPdf) return '';
    const targetPaperId = activePaper.id;
    const targetTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    const text = paragraphStitching ? stitchSelectedText(rawSelection) : rawSelection.trim();
    if (!text) return '';
    setTranslateSource(text);
    const result = await requestSingleTranslation(targetTitle, text);
    if (!isCurrentSession(targetPaperId, sessionSeq)) return '';
    setTranslateResult(result);
    return result;
  };

  const handleTranslateSelection = (rawSelection: string) => {
    const text = paragraphStitching ? stitchSelectedText(rawSelection) : rawSelection.trim();
    setTranslateSource(text);
    setRightPanelTab('translate');
    setRightPanelOpen(true);
    if (autoTranslateOnSelect && text !== translateSource) {
      void handleRunTranslate(text);
    }
  };

  const handleExplainSelection = async (rawSelection: string, page: number) => {
    if (!activePaper || !artifactsRef.current || isChatPending || isScannedPdf) return;
    const targetPaperId = activePaper.id;
    const targetTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    const text = stitchSelectedText(rawSelection);
    setRightPanelTab('ai');
    setRightPanelOpen(true);
    setPanelError(null);
    setIsChatPending(true);

    const userMsg = {
      id: `msg-${crypto.randomUUID()}`,
      role: 'user' as const,
      content: `Explain this passage from page ${page}:`,
      quote: text,
      createdAt: new Date().toISOString(),
    };
    await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({
      ...prev,
      chatMessages: [...prev.chatMessages, userMsg],
    }));

    try {
      const pageExcerpt = pagesText.find((p) => p.pageNumber === page)?.text || contextExcerpt;
      const answer = await requestSelectionExplain(targetTitle, text, `[Page ${page}]\n${pageExcerpt.slice(0, 6000)}`);
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      const aiMsg = {
        id: `msg-${crypto.randomUUID()}`,
        role: 'assistant' as const,
        content: answer,
        createdAt: new Date().toISOString(),
      };
      await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({
        ...prev,
        chatMessages: [...prev.chatMessages, aiMsg],
      }));
    } catch (error) {
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setPanelError(error instanceof Error ? error.message : 'Failed to explain selection.');
    } finally {
      if (isCurrentSession(targetPaperId, sessionSeq)) {
        setIsChatPending(false);
      }
    }
  };

  const handleSendChat = async (question: string) => {
    const currentArtifacts = artifactsRef.current;
    if (!activePaper || !currentArtifacts || isChatPending || isScannedPdf) return;
    const targetPaperId = activePaper.id;
    const targetTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    const currentSelection = attachedSelection;
    setPanelError(null);
    setIsChatPending(true);
    const history = currentArtifacts.chatMessages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-6)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    const userMsg = {
      id: `msg-${crypto.randomUUID()}`,
      role: 'user' as const,
      content: question,
      ...(currentSelection ? { quote: currentSelection } : {}),
      createdAt: new Date().toISOString(),
    };
    await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({
      ...prev,
      chatMessages: [...prev.chatMessages, userMsg],
    }));

    try {
      const answer = await requestPaperChat(
        targetTitle,
        question,
        contextExcerpt,
        currentSelection || undefined,
        history,
      );
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setAttachedSelection('');
      const aiMsg = {
        id: `msg-${crypto.randomUUID()}`,
        role: 'assistant' as const,
        content: answer,
        createdAt: new Date().toISOString(),
      };
      await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({
        ...prev,
        chatMessages: [...prev.chatMessages, aiMsg],
      }));
    } catch (error) {
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setPanelError(error instanceof Error ? error.message : 'AI Q&A failed.');
    } finally {
      if (isCurrentSession(targetPaperId, sessionSeq)) {
        setIsChatPending(false);
      }
    }
  };

  const handleGenerateGuide = async () => {
    if (!activePaper || !artifactsRef.current || isGeneratingGuide || isScannedPdf) return;
    const targetPaperId = activePaper.id;
    const targetTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    setPanelError(null);
    setIsGeneratingGuide(true);
    try {
      const guide = await requestPaperGuide(targetTitle, contextExcerpt);
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({ ...prev, guide }));
    } catch (error) {
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setPanelError(error instanceof Error ? error.message : 'Failed to generate AI guide.');
    } finally {
      if (isCurrentSession(targetPaperId, sessionSeq)) {
        setIsGeneratingGuide(false);
      }
    }
  };

  const handleGenerateMindMap = async () => {
    if (!activePaper || !artifactsRef.current || isGeneratingMindMap || isScannedPdf) return;
    const targetPaperId = activePaper.id;
    const targetTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    setPanelError(null);
    setIsGeneratingMindMap(true);
    try {
      const mindMap = await requestPaperMindMap(targetTitle, contextExcerpt);
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({ ...prev, mindMap }));
    } catch (error) {
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setPanelError(error instanceof Error ? error.message : 'Failed to generate mind map.');
    } finally {
      if (isCurrentSession(targetPaperId, sessionSeq)) {
        setIsGeneratingMindMap(false);
      }
    }
  };

  const ensurePaperGlossary = useCallback(async (
    targetPaper: StoredPaper,
    sessionSeq: number,
    signal?: AbortSignal,
  ): Promise<PaperAiArtifacts | null> => {
    if (!isCurrentSession(targetPaper.id, sessionSeq)) return null;
    const current = artifactsRef.current;
    if (!current || current.paperId !== targetPaper.id) return null;
    if (current.glossary?.terms.length || !contextExcerpt.trim()) return current;
    setIsGeneratingGlossary(true);
    try {
      const glossary = await requestPaperGlossary(targetPaper.title, contextExcerpt, signal);
      if (signal?.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) return null;
      return await updateArtifactsForPaper(targetPaper.id, sessionSeq, (prev) => ({ ...prev, glossary }));
    } catch {
      if (signal?.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) return null;
      return artifactsRef.current?.paperId === targetPaper.id ? artifactsRef.current : current;
    } finally {
      if (isCurrentSession(targetPaper.id, sessionSeq)) {
        setIsGeneratingGlossary(false);
      }
    }
  }, [contextExcerpt, isCurrentSession, updateArtifactsForPaper]);

  const handleRegenerateGlossary = async () => {
    if (!activePaper || !artifactsRef.current || isGeneratingGlossary || isScannedPdf) return;
    const targetPaperId = activePaper.id;
    const targetTitle = activePaper.title;
    const sessionSeq = sessionSeqRef.current;
    setIsGeneratingGlossary(true);
    try {
      const glossary = await requestPaperGlossary(targetTitle, contextExcerpt);
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({ ...prev, glossary }));
    } catch (error) {
      if (!isCurrentSession(targetPaperId, sessionSeq)) return;
      setBilingualError(error instanceof Error ? error.message : 'Failed to extract glossary.');
    } finally {
      if (isCurrentSession(targetPaperId, sessionSeq)) {
        setIsGeneratingGlossary(false);
      }
    }
  };

  const handleSaveGlossary = useCallback(async (nextGlossary: PaperGlossary) => {
    const targetPaperId = activePaperIdRef.current;
    const sessionSeq = sessionSeqRef.current;
    if (!targetPaperId || !artifactsRef.current) return;
    await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({ ...prev, glossary: nextGlossary }));
  }, [updateArtifactsForPaper]);

  const runBlockTranslationQueue = useCallback(async (params: {
    targetPaper: StoredPaper;
    sessionSeq: number;
    controller: AbortController;
    effectivePages: PageTextData[];
    tasks: ResilientTranslationTask[];
    blockLookup: Map<string, PageTextBlock>;
    concurrency?: number;
    manualOverride?: boolean;
    trackFullProgress?: boolean;
    targetPages?: number[];
    pageBlockMap?: Map<number, PageTextBlock[]>;
  }) => {
    const { targetPaper, sessionSeq, controller, effectivePages } = params;
    const targetPaperId = targetPaper.id;
    const targetPaperTitle = targetPaper.title;
    if (!params.tasks.length) return;

    const failedIds = new Set<string>();
    const touchedPages = new Set<number>(params.tasks.map((t) => t.pageNumber));
    const pageBlockMap = params.pageBlockMap ?? new Map<number, PageTextBlock[]>();

    const isStopped = () =>
      controller.signal.aborted || cancelFullTranslateRef.current || !isCurrentSession(targetPaperId, sessionSeq);

    const computeDonePages = (entries: Record<string, BlockTranslationEntry>): number => {
      if (!params.targetPages) return 0;
      return params.targetPages.filter((p) => {
        const blocks = pageBlockMap.get(p) ?? [];
        return blocks.length > 0 && blocks.every((b) => isEntryMatchingBlock(entries[b.id], b));
      }).length;
    };

    try {
      const withGlossary = await ensurePaperGlossary(targetPaper, sessionSeq, controller.signal);
      if (!withGlossary || isStopped()) return;
      const glossaryOpt = withGlossary.glossary;

      if (params.trackFullProgress && params.targetPages) {
        setFullTranslateProgress({
          done: computeDonePages(translationsByBlockIdRef.current),
          total: params.targetPages.length,
        });
      }

      await runResilientTranslationQueue({
        tasks: params.tasks,
        concurrency: params.concurrency ?? 3,
        getPriorityPage: () => currentPageRef.current,
        signal: controller.signal,
        isCancelled: isStopped,
        translateBatch: (items, signal) => requestKeyedParagraphTranslationsDetailed(targetPaperTitle, items, {
          domain: glossaryOpt?.domain,
          glossary: glossaryOpt?.terms,
          signal,
        }),
        onBlockStatus: (_pageNumber, blockIds, status, error) => {
          if (!isCurrentSession(targetPaperId, sessionSeq)) return;
          updateTranslationsMap((prev) => {
            const next = { ...prev };
            const now = new Date().toISOString();
            for (const blockId of blockIds) {
              const block = params.blockLookup.get(blockId);
              const existing = prev[blockId];
              const source = block?.text ?? existing?.source ?? '';
              if (status === 'translating') {
                next[blockId] = {
                  blockId,
                  sourceHash: hashSourceText(source),
                  source,
                  translation: existing?.sourceHash === hashSourceText(source) ? (existing?.translation ?? '') : '',
                  status: 'translating',
                  ...(existing?.manualOverride || params.manualOverride ? { manualOverride: true } : {}),
                  updatedAt: now,
                };
              } else if (status === 'error') {
                next[blockId] = {
                  blockId,
                  sourceHash: hashSourceText(source),
                  source,
                  translation: existing?.sourceHash === hashSourceText(source) ? (existing?.translation ?? '') : '',
                  status: 'error',
                  error: error ?? existing?.error ?? 'Translation failed',
                  ...(existing?.manualOverride || params.manualOverride ? { manualOverride: true } : {}),
                  updatedAt: now,
                };
              }
            }
            return next;
          });
        },
        onBatchDone: async (pageNumber, partialMap) => {
          if (isStopped()) return;
          const now = new Date().toISOString();
          const nextEntries = updateTranslationsMap((prev) => {
            const next = { ...prev };
            for (const [blockId, translation] of Object.entries(partialMap)) {
              const block = params.blockLookup.get(blockId);
              const existing = prev[blockId];
              const source = block?.text ?? existing?.source ?? '';
              const isManual = Boolean(params.manualOverride || existing?.manualOverride);
              failedIds.delete(blockId);
              next[blockId] = {
                blockId,
                sourceHash: hashSourceText(source),
                source,
                translation,
                status: 'done',
                ...(isManual ? { manualOverride: true } : {}),
                updatedAt: now,
              };
            }
            return next;
          });

          await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({
            ...prev,
            bilingualPages: mirrorEntriesToBilingualPages(prev.bilingualPages, effectivePages, nextEntries, [pageNumber]),
            translationsByBlockId: nextEntries,
            layoutVersion: BLOCKS_VERSION,
          }));

          if (params.trackFullProgress && params.targetPages && isCurrentSession(targetPaperId, sessionSeq)) {
            setFullTranslateProgress({
              done: computeDonePages(nextEntries),
              total: params.targetPages.length,
            });
          }
        },
        onBlockError: async (_pageNumber, blockId, errorMessage) => {
          if (isStopped()) return;
          failedIds.add(blockId);
          const now = new Date().toISOString();
          const nextEntries = updateTranslationsMap((prev) => {
            const block = params.blockLookup.get(blockId);
            const existing = prev[blockId];
            const source = block?.text ?? existing?.source ?? '';
            const isManual = Boolean(params.manualOverride || existing?.manualOverride);
            return {
              ...prev,
              [blockId]: {
                blockId,
                sourceHash: hashSourceText(source),
                source,
                translation: existing?.sourceHash === hashSourceText(source) ? (existing?.translation ?? '') : '',
                status: 'error',
                error: errorMessage,
                ...(isManual ? { manualOverride: true } : {}),
                updatedAt: now,
              },
            };
          });

          await updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({
            ...prev,
            translationsByBlockId: nextEntries,
            layoutVersion: BLOCKS_VERSION,
          }));
        },
      });

      if (failedIds.size > 0 && !isStopped()) {
        setBilingualError(`${failedIds.size} 个段落翻译失败，可点击“重试失败 (${failedIds.size})”或单独重试。`);
      }
    } catch (error) {
      if (!isAbortError(error) && isCurrentSession(targetPaperId, sessionSeq)) {
        setBilingualError(error instanceof Error ? error.message : 'Translation failed.');
      }
    } finally {
      if (isCurrentSession(targetPaperId, sessionSeq)) {
        const cur = translationsByBlockIdRef.current;
        const needsReset = Object.values(cur).some((e) => e.status === 'translating' || e.status === 'queued');
        if (needsReset) {
          const resetEntries = updateTranslationsMap((prev) => {
            const next = { ...prev };
            for (const [id, entry] of Object.entries(prev)) {
              if (entry.status === 'translating' || entry.status === 'queued') {
                next[id] = {
                  ...entry,
                  status: entry.translation.trim() ? 'done' : 'idle',
                };
              }
            }
            return next;
          });
          void updateArtifactsForPaper(targetPaperId, sessionSeq, (prev) => ({
            ...prev,
            bilingualPages: mirrorEntriesToBilingualPages(prev.bilingualPages, effectivePages, resetEntries, touchedPages),
            translationsByBlockId: resetEntries,
            layoutVersion: BLOCKS_VERSION,
          }));
        }
      }
    }
  }, [ensurePaperGlossary, isCurrentSession, updateArtifactsForPaper, updateTranslationsMap]);

  const ensurePagesLayoutAudited = useCallback(async (
    targetPages: number[],
    targetPaper: StoredPaper,
    sessionSeq: number,
    signal: AbortSignal,
  ): Promise<PageTextData[]> => {
    const basePages = pagesText;
    const toAudit = targetPages
      .map((p) => basePages.find((pg) => pg.pageNumber === p))
      .filter((pg): pg is PageTextData =>
        Boolean(
          pg &&
          !pg.hasStructTree &&
          !pg.aiAudited &&
          (pg.blocks?.length ?? 0) >= 2 &&
          getTranslatableBlocksForPage(basePages, outline, pg.pageNumber).length > 0,
        ),
      );
    if (!toAudit.length) return basePages;

    const updatedByPage = new Map<number, PageTextData>();
    const queue = [...toAudit];
    const workerCount = Math.min(3, queue.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (queue.length > 0) {
          const pg = queue.shift();
          if (!pg) break;
          if (signal.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) return;
          try {
            const payload = buildLayoutAuditPayload(pg);
            if (payload.length < 2) continue;
            const audit = await requestPageLayoutAudit(targetPaper.title, pg.pageNumber, payload, signal);
            if (signal.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) return;
            const audited = applyLayoutAuditResult(pg, audit);
            updatedByPage.set(pg.pageNumber, audited);
          } catch {
            if (signal.aborted) return;
            // Gracefully fall back to Layer 2 geometric layout on audit failure.
          }
        }
      }),
    );

    if (!updatedByPage.size || signal.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) {
      return basePages;
    }

    let nextPages = basePages.map((pg) => updatedByPage.get(pg.pageNumber) ?? pg);
    // Recompute document-level references boundary + appendix resumption + continuation links.
    const nextRefStart = findReferencesStart(nextPages, outline);
    nextPages = applyReferencesAcrossPages(nextPages, nextRefStart);
    recomputeContinuationLinks(nextPages, false);

    setPagesText(nextPages);

    // Remap existing translationsByBlockId for audited pages by sourceHash & prune stale keys.
    const auditedPageNumbers = Array.from(updatedByPage.keys());
    const remappedEntries = updateTranslationsMap((prev) => {
      let current = prev;
      for (const pageNum of auditedPageNumbers) {
        const pg = nextPages.find((p) => p.pageNumber === pageNum);
        current = remapTranslationsForAuditedPage(pageNum, pg?.blocks ?? [], current);
      }
      return current;
    });

    await updateArtifactsForPaper(targetPaper.id, sessionSeq, (prev) => ({
      ...prev,
      bilingualPages: mirrorEntriesToBilingualPages(prev.bilingualPages, nextPages, remappedEntries, auditedPageNumbers),
      translationsByBlockId: remappedEntries,
      layoutVersion: BLOCKS_VERSION,
    }));

    try {
      await savePaper({ ...targetPaper, pdfBlob: undefined, extractedPages: nextPages });
    } catch {
      // Ignore transient IndexedDB write failures.
    }
    return nextPages;
  }, [isCurrentSession, outline, pagesText, updateArtifactsForPaper, updateTranslationsMap]);

  const withTranslationLock = useCallback(async (
    setup: (targetPaper: StoredPaper, sessionSeq: number, controller: AbortController) => Promise<void>,
  ) => {
    const paper = activePaper;
    if (!paper || !artifactsRef.current || isTranslatingBlocksRef.current || isScannedPdf) return;
    const sessionSeq = sessionSeqRef.current;
    cancelFullTranslateRef.current = false;
    const controller = new AbortController();
    translateAbortRef.current = controller;
    isTranslatingBlocksRef.current = true;
    try {
      await setup(paper, sessionSeq, controller);
    } finally {
      if (translateAbortRef.current === controller) {
        translateAbortRef.current = null;
      }
      isTranslatingBlocksRef.current = false;
      if (isCurrentSession(paper.id, sessionSeq)) {
        setIsTranslatingPage(null);
        setActiveTranslatingPages(new Set());
        setFullTranslateProgress(null);
      }
    }
  }, [activePaper, isCurrentSession, isScannedPdf]);

  const runTranslationTasks = useCallback(async (
    targetPaper: StoredPaper,
    sessionSeq: number,
    controller: AbortController,
    targetPages: number[],
    trackFullProgress: boolean,
    forceRetranslate = false,
  ) => {
    if (controller.signal.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) return;
    const effectivePages = await ensurePagesLayoutAudited(targetPages, targetPaper, sessionSeq, controller.signal);
    if (controller.signal.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) return;
    const effectiveContext = buildBlocksContextMap(effectivePages);

    const tasks: ResilientTranslationTask[] = [];
    const blockLookup = new Map<string, PageTextBlock>();
    const pageBlockMap = new Map<number, PageTextBlock[]>();
    const currentEntries = translationsByBlockIdRef.current;

    for (const p of targetPages) {
      const blocks = getTranslatableBlocksForPage(effectivePages, outline, p);
      if (!blocks.length) continue;
      pageBlockMap.set(p, blocks);
      for (const b of blocks) blockLookup.set(b.id, b);

      const pendingBlocks = forceRetranslate
        ? blocks
        : blocks.filter((b) => !isEntryMatchingBlock(currentEntries[b.id], b));

      for (const batch of buildBlockBatches(pendingBlocks, 5, 3_200, effectiveContext)) {
        tasks.push({ pageNumber: p, items: batch });
      }
    }
    if (!tasks.length) return;

    setActiveTranslatingPages(new Set(targetPages));
    await runBlockTranslationQueue({
      targetPaper,
      sessionSeq,
      controller,
      effectivePages,
      tasks,
      blockLookup,
      concurrency: 3,
      trackFullProgress,
      targetPages,
      pageBlockMap,
    });
  }, [ensurePagesLayoutAudited, isCurrentSession, outline, runBlockTranslationQueue]);

  const handleTranslateBilingualPage = useCallback(async (pageNumber: number) => {
    if (isTranslatingPage !== null || fullTranslateProgress || isTranslatingBlocksRef.current) return;
    setBilingualError(null);
    await withTranslationLock(async (targetPaper, sessionSeq, controller) => {
      // Show Stop UI immediately before layout audit & glossary extraction.
      setIsTranslatingPage(pageNumber);
      await runTranslationTasks(targetPaper, sessionSeq, controller, [pageNumber], false, true);
    });
  }, [fullTranslateProgress, isTranslatingPage, runTranslationTasks, withTranslationLock]);

  const handleTranslateAllPages = useCallback(async () => {
    if (!pdfDoc || isTranslatingPage !== null || fullTranslateProgress || isTranslatingBlocksRef.current) return;
    setBilingualError(null);

    const allTargets = translatablePageNumbers.length
      ? translatablePageNumbers
      : Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1);
    const currentEntries = translationsByBlockIdRef.current;
    const pendingPages = allTargets.filter((p) => {
      const blocks = getTranslatableBlocksForPage(pagesText, outline, p);
      return blocks.some((b) => !isEntryMatchingBlock(currentEntries[b.id], b));
    });
    if (!pendingPages.length) return;

    await withTranslationLock(async (targetPaper, sessionSeq, controller) => {
      // Show Stop UI immediately before layout audit & glossary extraction.
      setFullTranslateProgress({ done: 0, total: pendingPages.length });
      await runTranslationTasks(targetPaper, sessionSeq, controller, pendingPages, true, false);
    });
  }, [pdfDoc, isTranslatingPage, fullTranslateProgress, translatablePageNumbers, pagesText, outline, runTranslationTasks, withTranslationLock]);

  const handleRetryBlock = useCallback(async (block: PageTextBlock) => {
    if (isTranslatingBlocksRef.current) return;
    setBilingualError(null);
    await withTranslationLock(async (targetPaper, sessionSeq, controller) => {
      setIsTranslatingPage(block.pageNumber);
      const targetPage = pagesText.find((pg) => pg.pageNumber === block.pageNumber);
      let effectivePages = pagesText;
      let resolvedBlock = block;

      if (targetPage && !targetPage.hasStructTree && !targetPage.aiAudited && (targetPage.blocks?.length ?? 0) >= 2) {
        effectivePages = await ensurePagesLayoutAudited([block.pageNumber], targetPaper, sessionSeq, controller.signal);
        if (controller.signal.aborted || !isCurrentSession(targetPaper.id, sessionSeq)) return;
        const auditedPage = effectivePages.find((pg) => pg.pageNumber === block.pageNumber);
        if (auditedPage?.blocks?.length) {
          const targetHash = hashSourceText(block.text);
          const byHash = auditedPage.blocks.find((b) => hashSourceText(b.text) === targetHash);
          const byId = auditedPage.blocks.find((b) => b.id === block.id);
          resolvedBlock = byHash ?? byId ?? block;
        }
      }

      const existing = translationsByBlockIdRef.current[resolvedBlock.id];
      const isManual = Boolean(existing?.manualOverride || resolvedBlock.translatable === false);
      const blockLookup = new Map<string, PageTextBlock>([[resolvedBlock.id, resolvedBlock]]);
      const effectiveContext = buildBlocksContextMap(effectivePages);
      const batches = buildBlockBatches([resolvedBlock], 1, 3_200, effectiveContext);
      const tasks: ResilientTranslationTask[] = batches.map((items) => ({
        pageNumber: resolvedBlock.pageNumber,
        items,
      }));
      await runBlockTranslationQueue({
        targetPaper,
        sessionSeq,
        controller,
        effectivePages,
        tasks,
        blockLookup,
        concurrency: 1,
        manualOverride: isManual,
      });
    });
  }, [ensurePagesLayoutAudited, isCurrentSession, pagesText, runBlockTranslationQueue, withTranslationLock]);

  const handleRetryFailedBlocks = useCallback(async () => {
    if (isTranslatingBlocksRef.current) return;
    const currentEntries = translationsByBlockIdRef.current;
    const failedByPage = new Map<number, PageTextBlock[]>();
    const blockLookup = new Map<string, PageTextBlock>();

    for (const page of pagesText) {
      for (const block of page.blocks ?? []) {
        if (block.translatable === false) continue;
        if (currentEntries[block.id]?.status === 'error') {
          const list = failedByPage.get(page.pageNumber) ?? [];
          list.push(block);
          failedByPage.set(page.pageNumber, list);
          blockLookup.set(block.id, block);
        }
      }
    }
    if (!blockLookup.size) return;

    setBilingualError(null);
    const failedPageNums = Array.from(failedByPage.keys());
    await withTranslationLock(async (targetPaper, sessionSeq, controller) => {
      setActiveTranslatingPages(new Set(failedPageNums));
      if (failedPageNums.length === 1) setIsTranslatingPage(failedPageNums[0]);
      else setFullTranslateProgress({ done: 0, total: failedPageNums.length });

      const tasks: ResilientTranslationTask[] = [];
      for (const [pageNumber, blocks] of failedByPage.entries()) {
        for (const batch of buildBlockBatches(blocks, 5, 3_200, allBlocksContext)) {
          tasks.push({ pageNumber, items: batch });
        }
      }
      await runBlockTranslationQueue({
        targetPaper,
        sessionSeq,
        controller,
        effectivePages: pagesText,
        tasks,
        blockLookup,
        concurrency: 3,
      });
    });
  }, [allBlocksContext, pagesText, runBlockTranslationQueue, withTranslationLock]);

  const handleCancelFullTranslate = useCallback(() => {
    cancelActiveTranslation();
  }, [cancelActiveTranslation]);

  const toggleFullscreen = async () => {
    if (!workbenchRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await workbenchRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Fullscreen may be blocked by browser policy.
    }
  };

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  if (isLoadingLibrary) {
    return (
      <div className="flex flex-1 items-center justify-center p-12">
        <div role="status" className="liquid-glass-thin inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm text-ts-body">
          <Loader2 aria-hidden="true" size={16} className="animate-spin text-[var(--ts-accent)]" />
          <span>Loading library…</span>
        </div>
      </div>
    );
  }

  return (
    <>
      {!activePaper || !pdfDoc ? (
        <PaperLibrary
          papers={papers}
          isImporting={isImporting}
          importError={importError}
          onUploadFile={handleUploadFile}
          onImportIdentifier={handleImportIdentifier}
          onOpenPaper={openStoredPaper}
          onCitePaper={(paper) => setCitationTarget(paper)}
          onDeletePaper={handleDeletePaper}
          onLock={onLock}
        />
      ) : (
        <div
          ref={workbenchRef}
          className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-2.5 px-2.5 pb-3 pt-8 sm:px-4 sm:pt-10"
          style={{ height: isFullscreen ? '100dvh' : 'calc(100dvh - 84px)' }}
        >
          <ReaderToolbar
            title={activePaper.title}
            currentPage={currentPage}
            pageCount={pdfDoc.numPages}
            scale={scale}
            fitWidth={fitWidth}
            viewMode={viewMode}
            leftDrawerOpen={leftDrawerOpen}
            isFullscreen={isFullscreen}
            onBack={handleBackToLibrary}
            onToggleLeftDrawer={() => setLeftDrawerOpen((v) => !v)}
            onSetScale={(nextScale, nextFit) => {
              setScale(nextScale);
              if (nextFit !== undefined) setFitWidth(nextFit);
            }}
            onJumpToPage={jumpToPage}
            onSetViewMode={(mode) => {
              setViewMode(mode);
              if ((mode === 'bilingual' || mode === 'hifi') && window.innerWidth < 1600) {
                setLeftDrawerOpen(false);
                setRightPanelOpen(false);
              }
            }}
            onOpenSearch={() => {
              setLeftDrawerOpen(true);
              setLeftDrawerTab('search');
            }}
            onOpenCite={() => setCitationTarget(activePaper)}
            onToggleFullscreen={toggleFullscreen}
          />

          {/* Mobile view vs assistant switcher */}
          <div className="liquid-segment flex items-center justify-between gap-1 rounded-full p-1 lg:hidden">
            <button
              type="button"
              onClick={() => setRightPanelOpen(false)}
              className={`liquid-pill flex-1 rounded-full py-1.5 text-[11px] font-medium ${
                !rightPanelOpen ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted'
              }`}
            >
              Reader
            </button>
            {(['ai', 'translate', 'mindmap', 'notes'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setRightPanelTab(tab);
                  setRightPanelOpen(true);
                }}
                className={`liquid-pill flex-1 rounded-full py-1.5 text-[11px] font-medium ${
                  rightPanelOpen && rightPanelTab === tab ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted'
                }`}
              >
                {tab === 'ai' ? 'AI' : tab === 'translate' ? 'Trans' : tab === 'mindmap' ? 'Map' : 'Notes'}
              </button>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2.5 lg:flex-row">
            {/* Mobile slide-over LeftDrawer below lg */}
            {leftDrawerOpen && (
              <div
                className="fixed inset-0 z-40 flex bg-black/40 p-2.5 backdrop-blur-sm lg:hidden"
                onClick={() => setLeftDrawerOpen(false)}
              >
                <div className="h-full" onClick={(e) => e.stopPropagation()}>
                  <LeftDrawer
                    pdfDoc={pdfDoc}
                    isOpen={leftDrawerOpen}
                    activeTab={leftDrawerTab}
                    onTabChange={setLeftDrawerTab}
                    onToggleOpen={setLeftDrawerOpen}
                    outline={outline}
                    pagesText={pagesText}
                    annotations={annotations}
                    currentPage={currentPage}
                    onJumpToPage={(page) => {
                      jumpToPage(page);
                      setLeftDrawerOpen(false);
                    }}
                  />
                </div>
              </div>
            )}

            <div className="hidden h-full lg:flex">
              <LeftDrawer
                pdfDoc={pdfDoc}
                isOpen={leftDrawerOpen}
                activeTab={leftDrawerTab}
                onTabChange={setLeftDrawerTab}
                onToggleOpen={setLeftDrawerOpen}
                outline={outline}
                pagesText={pagesText}
                annotations={annotations}
                currentPage={currentPage}
                onJumpToPage={jumpToPage}
              />
            </div>

            <div className={`${rightPanelOpen ? 'hidden lg:flex' : 'flex'} min-h-0 min-w-0 flex-1 flex-col gap-2`}>
              {isScannedPdf && viewMode === 'pdf' && (
                <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-ts-ink">
                  未检测到可提取的文本层（可能是扫描版或纯图片 PDF）。翻译与 AI 文本功能已禁用，请先进行 OCR 处理后再导入。
                </div>
              )}
              {viewMode === 'pdf' ? (
                <PdfViewport
                  pdfDoc={pdfDoc}
                  scale={scale}
                  fitWidth={fitWidth}
                  currentPage={currentPage}
                  jumpRequest={jumpRequest}
                  annotations={annotations}
                  onVisiblePageChange={handleVisiblePageChange}
                  onComputedFitScale={handleComputedFitScale}
                  onCreateAnnotation={handleCreateAnnotation}
                  onTranslateSelection={handleTranslateSelection}
                  onTranslateSelectionInline={handleTranslateSelectionInline}
                  onExplainSelection={handleExplainSelection}
                />
              ) : viewMode === 'hifi' ? (
                <HiFiBilingualView
                  originalPdfDoc={pdfDoc}
                  translatedPdfDoc={hifiPdfDoc}
                  translatedPdfBlob={hifiPdfBlob}
                  paperTitle={activePaper.title}
                  currentPage={currentPage}
                  jumpRequest={jumpRequest}
                  glossary={artifacts?.glossary}
                  glossaryChangedSinceBuild={hifiGlossaryChanged}
                  scope={hifiScope}
                  builtScope={hifiMeta?.scope}
                  jobProgress={hifiJobProgress}
                  isTranslating={isHiFiTranslating}
                  error={hifiError}
                  onVisiblePageChange={handleVisiblePageChange}
                  onChangeScope={setHifiScope}
                  onStartTranslate={(force) => { void handleStartHiFiTranslate(force); }}
                  onCancelTranslate={handleCancelHiFiTranslate}
                  onOpenGlossary={() => setIsGlossaryOpen(true)}
                  onSwitchToMirror={() => setViewMode('bilingual')}
                  onJumpToPdfPage={jumpToPdfPage}
                />
              ) : (
                <BilingualView
                  pdfDoc={pdfDoc}
                  pagesText={pagesText}
                  paperTitle={activePaper.title}
                  currentPage={currentPage}
                  jumpRequest={jumpRequest}
                  bilingualPages={artifacts?.bilingualPages ?? {}}
                  translationsByBlockId={translationsByBlockId}
                  glossary={artifacts?.glossary}
                  isTranslatingPage={isTranslatingPage}
                  activeTranslatingPages={activeTranslatingPages}
                  fullTranslateProgress={fullTranslateProgress}
                  translatablePageCount={translatablePageNumbers.length || pdfDoc.numPages}
                  refStart={refStart}
                  translateError={bilingualError}
                  isScannedPdf={isScannedPdf}
                  onVisiblePageChange={handleVisiblePageChange}
                  onTranslatePage={handleTranslateBilingualPage}
                  onTranslateAll={handleTranslateAllPages}
                  onCancelTranslateAll={handleCancelFullTranslate}
                  onRetryBlock={handleRetryBlock}
                  onRetryFailedBlocks={handleRetryFailedBlocks}
                  onOpenGlossary={() => setIsGlossaryOpen(true)}
                  onJumpToPdfPage={jumpToPdfPage}
                />
              )}
            </div>

            <RightAssistantPanel
              activeTab={rightPanelTab}
              isOpen={rightPanelOpen}
              width={rightPanelWidth}
              onWidthChange={setRightPanelWidth}
              onTabChange={setRightPanelTab}
              onToggleOpen={setRightPanelOpen}
              paperTitle={activePaper.title}
              guide={artifacts?.guide}
              isGeneratingGuide={isGeneratingGuide}
              onGenerateGuide={handleGenerateGuide}
              chatMessages={artifacts?.chatMessages ?? []}
              isChatPending={isChatPending}
              attachedSelection={attachedSelection}
              onClearAttachedSelection={() => setAttachedSelection('')}
              onSendChat={handleSendChat}
              translateSource={translateSource}
              onTranslateSourceChange={setTranslateSource}
              translateResult={translateResult}
              isTranslatingText={isTranslatingText}
              autoTranslateOnSelect={autoTranslateOnSelect}
              onToggleAutoTranslate={setAutoTranslateOnSelect}
              paragraphStitching={paragraphStitching}
              onToggleParagraphStitching={setParagraphStitching}
              onRunTranslate={handleRunTranslate}
              onClearTranslate={() => { setTranslateSource(''); setTranslateResult(''); }}
              mindMap={artifacts?.mindMap}
              isGeneratingMindMap={isGeneratingMindMap}
              onGenerateMindMap={handleGenerateMindMap}
              annotations={annotations}
              onUpdateAnnotationNote={handleUpdateAnnotationNote}
              onDeleteAnnotation={handleDeleteAnnotation}
              onJumpToPage={jumpToPage}
              panelError={panelError}
              isScannedPdf={isScannedPdf}
            />
          </div>
        </div>
      )}

      <CitationModal paper={citationTarget} onClose={() => setCitationTarget(null)} />
      <GlossaryModal
        isOpen={isGlossaryOpen}
        glossary={artifacts?.glossary}
        isGenerating={isGeneratingGlossary}
        onClose={() => setIsGlossaryOpen(false)}
        onSaveGlossary={handleSaveGlossary}
        onRegenerate={handleRegenerateGlossary}
      />
    </>
  );
};

export const PaperReader: React.FC = () => {
  const [authStatus, setAuthStatus] = useState<'checking' | 'locked' | 'network_error' | 'authenticated'>('checking');
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);

  const verifyAuth = useCallback(async () => {
    setAuthStatus('checking');
    setAuthErrorMessage(null);
    try {
      const status = await fetchReaderAuthStatus();
      setConfigured(status.configured);
      setAuthStatus(status.authenticated ? 'authenticated' : 'locked');
    } catch (error) {
      setAuthErrorMessage(
        error instanceof Error ? error.message : 'Unable to reach Paper Reader authorization service.',
      );
      setAuthStatus('network_error');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const status = await fetchReaderAuthStatus();
        if (cancelled) return;
        setConfigured(status.configured);
        setAuthStatus(status.authenticated ? 'authenticated' : 'locked');
      } catch (error) {
        if (cancelled) return;
        setAuthErrorMessage(
          error instanceof Error ? error.message : 'Unable to reach Paper Reader authorization service.',
        );
        setAuthStatus('network_error');
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return subscribeReaderAuthChange(({ unlocked }) => {
      if (!unlocked) {
        setAuthStatus((prev) => (prev === 'authenticated' ? 'locked' : prev));
      }
    });
  }, []);

  const handleLock = useCallback(() => {
    void lockReader().finally(() => setAuthStatus('locked'));
  }, []);

  if (authStatus === 'checking') {
    return (
      <div className="flex flex-1 items-center justify-center p-12">
        <div role="status" className="liquid-glass-thin inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm text-ts-body">
          <Loader2 aria-hidden="true" size={17} className="animate-spin text-ts-primary-ink" />
          Checking access…
        </div>
      </div>
    );
  }

  if (authStatus === 'network_error') {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div role="alert" className="liquid-card w-full max-w-md rounded-3xl p-6 text-center">
          <h1 className="font-editorial text-xl font-medium text-ts-ink">Connection error</h1>
          <p className="mt-2 text-sm text-ts-muted">
            {authErrorMessage || 'Could not verify Paper Reader access right now. Check your network connection and retry.'}
          </p>
          <button
            type="button"
            onClick={() => void verifyAuth()}
            className="liquid-btn-primary mt-5 inline-flex min-h-10 items-center justify-center rounded-full px-5 text-sm font-semibold"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (authStatus === 'locked') {
    return (
      <ReaderLockScreen
        configured={configured}
        onUnlocked={() => setAuthStatus('authenticated')}
      />
    );
  }

  return <PaperReaderWorkspace onLock={handleLock} />;
};
