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
import { findReferencesStart, getTranslatableBlocksForPage } from '../../lib/pdfLayout';
import {
  deleteAnnotation,
  deletePaper,
  getAiArtifacts,
  listAnnotations,
  listPapers,
  saveAiArtifacts,
  saveAnnotation,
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
  fetchReaderAuthStatus,
  hasReaderUnlockHint,
  lockReader,
  subscribeReaderAuthChange,
} from '../../lib/readerAuth';
import { BilingualView } from './components/BilingualView';
import { CitationModal } from './components/CitationModal';
import { GlossaryModal } from './components/GlossaryModal';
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

function deriveTranslationsByBlockId(
  saved: PaperAiArtifacts,
  pages: PageTextData[],
): Record<string, BlockTranslationEntry> {
  if (saved.translationsByBlockId) {
    const normalized: Record<string, BlockTranslationEntry> = {};
    for (const [id, entry] of Object.entries(saved.translationsByBlockId)) {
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
  const blockById = new Map<string, PageTextBlock>();
  for (const page of pages) {
    for (const block of page.blocks ?? []) {
      blockById.set(block.id, block);
    }
  }

  for (const paragraphs of Object.values(saved.bilingualPages)) {
    for (const item of paragraphs) {
      if (!item.blockId) continue;
      const source = item.source || blockById.get(item.blockId)?.text || '';
      derived[item.blockId] = {
        blockId: item.blockId,
        sourceHash: hashSourceText(source),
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
      if (!entry?.translation?.trim()) continue;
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
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(true);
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
  const currentPageRef = useRef(1);
  const [isGlossaryOpen, setIsGlossaryOpen] = useState(false);
  const [isGeneratingGlossary, setIsGeneratingGlossary] = useState(false);
  const [bilingualError, setBilingualError] = useState<string | null>(null);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    artifactsRef.current = artifacts;
  }, [artifacts]);

  useEffect(() => {
    activePaperIdRef.current = activePaper?.id ?? null;
  }, [activePaper]);

  const cancelActiveTranslation = useCallback(() => {
    cancelFullTranslateRef.current = true;
    const controller = translateAbortRef.current;
    translateAbortRef.current = null;
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
  }, []);

  useEffect(() => () => {
    cancelActiveTranslation();
  }, [cancelActiveTranslation]);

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
    cancelActiveTranslation();
    setImportError(null);
    setPanelError(null);
    setBilingualError(null);
    setIsTranslatingPage(null);
    setActiveTranslatingPages(new Set());
    setFullTranslateProgress(null);

    try {
      const buffer = await paper.pdfBlob.arrayBuffer();
      const doc = await openPdfFromBuffer(buffer);
      const [toc, savedAnnotations, savedArtifacts] = await Promise.all([
        extractOutline(doc),
        listAnnotations(paper.id),
        getAiArtifacts(paper.id),
      ]);

      const needsBlocks = !paper.extractedPages?.length || paper.extractedPages[0]?.blocksVersion !== BLOCKS_VERSION;
      const initialPages = paper.extractedPages ?? [];
      const initialTranslations = needsBlocks ? {} : deriveTranslationsByBlockId(savedArtifacts, initialPages);

      activePaperIdRef.current = paper.id;
      artifactsRef.current = savedArtifacts;
      translationsByBlockIdRef.current = initialTranslations;

      setPdfDoc(doc);
      setActivePaper(paper);
      setAnnotations(savedAnnotations);
      setArtifacts(savedArtifacts);
      setTranslationsByBlockId(initialTranslations);
      setCurrentPage(Math.min(Math.max(1, paper.lastPage || 1), doc.numPages));
      setOutline(toc);
      setPagesText(initialPages);
      setSearchParams({ paper: paper.id }, { replace: true });

      // Extract text & spatial blocks lazily if not yet cached or older layout version
      if (needsBlocks) {
        const extracted = await extractDocumentLayout(doc, toc);
        if (activePaperIdRef.current !== paper.id) return;

        setPagesText(extracted);
        if (!toc.length) setOutline(detectHeadingOutline(extracted));
        await savePaper({ ...paper, pageCount: doc.numPages, extractedPages: extracted });

        const hasStaleTranslations =
          Object.keys(savedArtifacts.bilingualPages).length > 0
          || Object.keys(savedArtifacts.translationsByBlockId ?? {}).length > 0
          || savedArtifacts.layoutVersion !== BLOCKS_VERSION;
        if (hasStaleTranslations) {
          const cleared: PaperAiArtifacts = {
            ...savedArtifacts,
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
      setImportError(error instanceof Error ? error.message : 'Unable to open PDF document.');
    }
  }, [cancelActiveTranslation, setSearchParams]);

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
      cancelActiveTranslation();
      activePaperIdRef.current = null;
      translationsByBlockIdRef.current = {};
      setTranslationsByBlockId({});
      setActivePaper(null);
      setPdfDoc(null);
    }
    await deletePaper(id);
    await refreshLibrary();
  };

  const handleBackToLibrary = async () => {
    cancelActiveTranslation();
    const docToClose = pdfDoc;
    const paperToSave = activePaper;
    activePaperIdRef.current = null;
    setIsTranslatingPage(null);
    setActiveTranslatingPages(new Set());
    setFullTranslateProgress(null);
    translationsByBlockIdRef.current = {};
    setTranslationsByBlockId({});
    // Unmount PDF consumers before tearing down the worker to avoid sendWithPromise on null transport.
    setPdfDoc(null);
    setActivePaper(null);
    setSearchParams({}, { replace: true });
    if (paperToSave) {
      await updatePaperProgress(paperToSave.id, currentPage);
      await refreshLibrary();
    }
    window.setTimeout(() => {
      void docToClose?.loadingTask.destroy().catch(() => {});
    }, 0);
  };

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

  const contextExcerpt = useMemo(() => buildContextExcerpt(pagesText), [pagesText]);
  const refStart = useMemo(() => findReferencesStart(pagesText, outline), [pagesText, outline]);
  const allBlocksContext = useMemo(() => buildBlocksContextMap(pagesText), [pagesText]);
  const translatablePageNumbers = useMemo(() => {
    if (!pdfDoc) return [];
    const pages: number[] = [];
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      if (getTranslatableBlocksForPage(pagesText, outline, pageNum).length > 0) {
        pages.push(pageNum);
      }
    }
    return pages;
  }, [pdfDoc, pagesText, outline]);

  const persistArtifacts = useCallback(async (next: PaperAiArtifacts) => {
    artifactsRef.current = next;
    setArtifacts(next);
    await saveAiArtifacts(next);
  }, []);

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

  const handleUpdateAnnotationNote = async (id: string, note: string) => {
    const target = annotations.find((a) => a.id === id);
    if (!target) return;
    const updated: PaperAnnotation = { ...target, note, updatedAt: new Date().toISOString() };
    setAnnotations((prev) => prev.map((a) => (a.id === id ? updated : a)));
    await saveAnnotation(updated);
  };

  const handleDeleteAnnotation = async (id: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== id));
    await deleteAnnotation(id);
  };

  const handleRunTranslate = async (overrideSource?: string) => {
    if (!activePaper) return;
    const raw = overrideSource ?? translateSource;
    const prepared = paragraphStitching ? stitchSelectedText(raw) : raw.trim();
    if (!prepared) return;
    setPanelError(null);
    setIsTranslatingText(true);
    try {
      const result = await requestSingleTranslation(activePaper.title, prepared);
      setTranslateResult(result);
    } catch (error) {
      setPanelError(error instanceof Error ? error.message : 'Translation failed.');
    } finally {
      setIsTranslatingText(false);
    }
  };

  const handleTranslateSelectionInline = async (rawSelection: string): Promise<string> => {
    if (!activePaper) return '';
    const text = paragraphStitching ? stitchSelectedText(rawSelection) : rawSelection.trim();
    if (!text) return '';
    setTranslateSource(text);
    const result = await requestSingleTranslation(activePaper.title, text);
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
    if (!activePaper || !artifacts || isChatPending) return;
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
    const nextWithUser: PaperAiArtifacts = {
      ...artifacts,
      chatMessages: [...artifacts.chatMessages, userMsg],
    };
    setArtifacts(nextWithUser);

    try {
      const pageExcerpt = pagesText.find((p) => p.pageNumber === page)?.text || contextExcerpt;
      const answer = await requestSelectionExplain(activePaper.title, text, `[Page ${page}]\n${pageExcerpt.slice(0, 6000)}`);
      const aiMsg = {
        id: `msg-${crypto.randomUUID()}`,
        role: 'assistant' as const,
        content: answer,
        createdAt: new Date().toISOString(),
      };
      await persistArtifacts({ ...nextWithUser, chatMessages: [...nextWithUser.chatMessages, aiMsg] });
    } catch (error) {
      setPanelError(error instanceof Error ? error.message : 'Failed to explain selection.');
    } finally {
      setIsChatPending(false);
    }
  };

  const handleSendChat = async (question: string) => {
    if (!activePaper || !artifacts || isChatPending) return;
    setPanelError(null);
    setIsChatPending(true);
    const history = artifacts.chatMessages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-6)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    const userMsg = {
      id: `msg-${crypto.randomUUID()}`,
      role: 'user' as const,
      content: question,
      ...(attachedSelection ? { quote: attachedSelection } : {}),
      createdAt: new Date().toISOString(),
    };
    const nextWithUser: PaperAiArtifacts = {
      ...artifacts,
      chatMessages: [...artifacts.chatMessages, userMsg],
    };
    setArtifacts(nextWithUser);

    try {
      const answer = await requestPaperChat(
        activePaper.title,
        question,
        contextExcerpt,
        attachedSelection || undefined,
        history,
      );
      setAttachedSelection('');
      const aiMsg = {
        id: `msg-${crypto.randomUUID()}`,
        role: 'assistant' as const,
        content: answer,
        createdAt: new Date().toISOString(),
      };
      await persistArtifacts({ ...nextWithUser, chatMessages: [...nextWithUser.chatMessages, aiMsg] });
    } catch (error) {
      setPanelError(error instanceof Error ? error.message : 'AI Q&A failed.');
    } finally {
      setIsChatPending(false);
    }
  };

  const handleGenerateGuide = async () => {
    if (!activePaper || !artifacts || isGeneratingGuide) return;
    setPanelError(null);
    setIsGeneratingGuide(true);
    try {
      const guide = await requestPaperGuide(activePaper.title, contextExcerpt);
      await persistArtifacts({ ...artifacts, guide });
    } catch (error) {
      setPanelError(error instanceof Error ? error.message : 'Failed to generate AI guide.');
    } finally {
      setIsGeneratingGuide(false);
    }
  };

  const handleGenerateMindMap = async () => {
    if (!activePaper || !artifacts || isGeneratingMindMap) return;
    setPanelError(null);
    setIsGeneratingMindMap(true);
    try {
      const mindMap = await requestPaperMindMap(activePaper.title, contextExcerpt);
      await persistArtifacts({ ...artifacts, mindMap });
    } catch (error) {
      setPanelError(error instanceof Error ? error.message : 'Failed to generate mind map.');
    } finally {
      setIsGeneratingMindMap(false);
    }
  };

  const ensurePaperGlossary = async (baseArtifacts: PaperAiArtifacts): Promise<PaperAiArtifacts> => {
    if (!activePaper || baseArtifacts.glossary?.terms.length) return baseArtifacts;
    setIsGeneratingGlossary(true);
    try {
      const glossary = await requestPaperGlossary(activePaper.title, contextExcerpt);
      const next: PaperAiArtifacts = { ...baseArtifacts, glossary };
      await persistArtifacts(next);
      return next;
    } catch {
      return baseArtifacts;
    } finally {
      setIsGeneratingGlossary(false);
    }
  };

  const handleRegenerateGlossary = async () => {
    if (!activePaper || !artifacts || isGeneratingGlossary) return;
    setIsGeneratingGlossary(true);
    try {
      const glossary = await requestPaperGlossary(activePaper.title, contextExcerpt);
      await persistArtifacts({ ...artifacts, glossary });
    } catch (error) {
      setBilingualError(error instanceof Error ? error.message : 'Failed to extract glossary.');
    } finally {
      setIsGeneratingGlossary(false);
    }
  };

  const handleSaveGlossary = async (nextGlossary: PaperGlossary) => {
    if (!artifacts) return;
    await persistArtifacts({ ...artifacts, glossary: nextGlossary });
  };

  const runBlockTranslationQueue = useCallback(async (params: {
    tasks: ResilientTranslationTask[];
    blockLookup: Map<string, PageTextBlock>;
    concurrency?: number;
    manualOverride?: boolean;
    trackFullProgress?: boolean;
    targetPages?: number[];
    pageBlockMap?: Map<number, PageTextBlock[]>;
  }) => {
    const paper = activePaper;
    const baseArtifacts = artifactsRef.current;
    if (!paper || !baseArtifacts || !params.tasks.length) return;

    const targetPaperId = paper.id;
    const targetPaperTitle = paper.title;
    cancelFullTranslateRef.current = false;
    const controller = new AbortController();
    translateAbortRef.current = controller;
    isTranslatingBlocksRef.current = true;

    const failedIds = new Set<string>();
    const touchedPages = new Set<number>(params.tasks.map((t) => t.pageNumber));
    const pageBlockMap = params.pageBlockMap ?? new Map<number, PageTextBlock[]>();

    const computeDonePages = (entries: Record<string, BlockTranslationEntry>): number => {
      if (!params.targetPages) return 0;
      return params.targetPages.filter((p) => {
        const blocks = pageBlockMap.get(p) ?? [];
        return blocks.length > 0 && blocks.every((b) => entries[b.id]?.status === 'done' && Boolean(entries[b.id]?.translation?.trim()));
      }).length;
    };

    try {
      const withGlossary = await ensurePaperGlossary(baseArtifacts);
      if (controller.signal.aborted || cancelFullTranslateRef.current || activePaperIdRef.current !== targetPaperId) {
        return;
      }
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
        isCancelled: () => cancelFullTranslateRef.current || activePaperIdRef.current !== targetPaperId,
        translateBatch: (items, signal) => requestKeyedParagraphTranslationsDetailed(targetPaperTitle, items, {
          domain: glossaryOpt?.domain,
          glossary: glossaryOpt?.terms,
          signal,
        }),
        onBlockStatus: (_pageNumber, blockIds, status, error) => {
          if (activePaperIdRef.current !== targetPaperId) return;
          updateTranslationsMap((prev) => {
            const next = { ...prev };
            const now = new Date().toISOString();
            for (const blockId of blockIds) {
              const block = params.blockLookup.get(blockId);
              const existing = prev[blockId];
              const source = existing?.source || block?.text || '';
              if (status === 'translating') {
                next[blockId] = {
                  blockId,
                  sourceHash: existing?.sourceHash || hashSourceText(source),
                  source,
                  translation: existing?.translation ?? '',
                  status: 'translating',
                  ...(existing?.manualOverride || params.manualOverride ? { manualOverride: true } : {}),
                  updatedAt: now,
                };
              } else if (status === 'error') {
                next[blockId] = {
                  blockId,
                  sourceHash: existing?.sourceHash || hashSourceText(source),
                  source,
                  translation: existing?.translation ?? '',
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
          if (activePaperIdRef.current !== targetPaperId || controller.signal.aborted) return;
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

          const latestArtifacts = artifactsRef.current ?? withGlossary;
          const nextBilingualPages = mirrorEntriesToBilingualPages(
            latestArtifacts.bilingualPages,
            pagesText,
            nextEntries,
            [pageNumber],
          );
          await persistArtifacts({
            ...latestArtifacts,
            bilingualPages: nextBilingualPages,
            translationsByBlockId: nextEntries,
            layoutVersion: BLOCKS_VERSION,
          });

          if (params.trackFullProgress && params.targetPages) {
            setFullTranslateProgress({
              done: computeDonePages(nextEntries),
              total: params.targetPages.length,
            });
          }
        },
        onBlockError: async (_pageNumber, blockId, errorMessage) => {
          if (activePaperIdRef.current !== targetPaperId || controller.signal.aborted) return;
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
                translation: existing?.translation ?? '',
                status: 'error',
                error: errorMessage,
                ...(isManual ? { manualOverride: true } : {}),
                updatedAt: now,
              },
            };
          });

          const latestArtifacts = artifactsRef.current ?? withGlossary;
          await persistArtifacts({
            ...latestArtifacts,
            translationsByBlockId: nextEntries,
            layoutVersion: BLOCKS_VERSION,
          });
        },
      });

      if (failedIds.size > 0 && activePaperIdRef.current === targetPaperId && !controller.signal.aborted) {
        setBilingualError(`${failedIds.size} 个段落翻译失败，可点击“重试失败 (${failedIds.size})”或单独重试。`);
      }
    } catch (error) {
      if (!isAbortError(error) && activePaperIdRef.current === targetPaperId) {
        setBilingualError(error instanceof Error ? error.message : 'Translation failed.');
      }
    } finally {
      // Clear any lingering translating/queued state after completion or abort.
      if (activePaperIdRef.current === targetPaperId) {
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
          const latestArtifacts = artifactsRef.current;
          if (latestArtifacts) {
            const nextBilingual = mirrorEntriesToBilingualPages(
              latestArtifacts.bilingualPages,
              pagesText,
              resetEntries,
              touchedPages,
            );
            void persistArtifacts({
              ...latestArtifacts,
              bilingualPages: nextBilingual,
              translationsByBlockId: resetEntries,
              layoutVersion: BLOCKS_VERSION,
            });
          }
        }
      }
      if (translateAbortRef.current === controller) {
        translateAbortRef.current = null;
      }
      isTranslatingBlocksRef.current = false;
    }
  }, [activePaper, pagesText, persistArtifacts, updateTranslationsMap]);

  const ensurePagesLayoutAudited = useCallback(async (targetPages: number[]): Promise<PageTextData[]> => {
    const paper = activePaper;
    if (!paper) return pagesText;
    const toAudit = targetPages
      .map((p) => pagesText.find((pg) => pg.pageNumber === p))
      .filter((pg): pg is PageTextData =>
        Boolean(pg && !pg.hasStructTree && !pg.aiAudited && (pg.blocks?.length ?? 0) >= 2),
      );
    if (!toAudit.length) return pagesText;

    const updatedByPage = new Map<number, PageTextData>();
    const queue = [...toAudit];
    const workerCount = Math.min(3, queue.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (queue.length > 0) {
          const pg = queue.shift();
          if (!pg) break;
          if (activePaperIdRef.current !== paper.id) return;
          try {
            const payload = buildLayoutAuditPayload(pg);
            if (payload.length < 2) continue;
            const audit = await requestPageLayoutAudit(paper.title, pg.pageNumber, payload);
            if (activePaperIdRef.current !== paper.id) return;
            updatedByPage.set(pg.pageNumber, applyLayoutAuditResult(pg, audit));
          } catch {
            // Gracefully fall back to Layer 2 geometric layout on audit failure.
          }
        }
      }),
    );

    if (!updatedByPage.size || activePaperIdRef.current !== paper.id) return pagesText;
    const nextPages = pagesText.map((pg) => updatedByPage.get(pg.pageNumber) ?? pg);
    setPagesText(nextPages);
    try {
      await savePaper({ ...paper, extractedPages: nextPages });
    } catch {
      // Ignore transient IndexedDB write failures.
    }
    return nextPages;
  }, [activePaper, pagesText]);

  const runTranslationTasks = useCallback(async (
    targetPages: number[],
    trackFullProgress: boolean,
    forceRetranslate = false,
  ) => {
    if (!activePaper || !artifactsRef.current) return;
    const effectivePages = await ensurePagesLayoutAudited(targetPages);
    if (!activePaper || !artifactsRef.current) return;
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
        : blocks.filter((b) => {
          const entry = currentEntries[b.id];
          return !(entry?.status === 'done' && entry.translation.trim());
        });

      for (const batch of buildBlockBatches(pendingBlocks, 5, 3_200, effectiveContext)) {
        tasks.push({ pageNumber: p, items: batch });
      }
    }
    if (!tasks.length) return;

    setActiveTranslatingPages(new Set(targetPages));
    await runBlockTranslationQueue({
      tasks,
      blockLookup,
      concurrency: 3,
      trackFullProgress,
      targetPages,
      pageBlockMap,
    });
  }, [activePaper, outline, ensurePagesLayoutAudited, runBlockTranslationQueue]);

  const handleTranslateBilingualPage = useCallback(async (pageNumber: number) => {
    if (!activePaper || !artifactsRef.current || isTranslatingPage !== null || fullTranslateProgress || isTranslatingBlocksRef.current) return;
    setBilingualError(null);
    setIsTranslatingPage(pageNumber);
    try {
      await runTranslationTasks([pageNumber], false, true);
    } finally {
      setIsTranslatingPage(null);
      setActiveTranslatingPages(new Set());
    }
  }, [activePaper, isTranslatingPage, fullTranslateProgress, runTranslationTasks]);

  const handleTranslateAllPages = useCallback(async () => {
    if (!activePaper || !pdfDoc || !artifactsRef.current || isTranslatingPage !== null || fullTranslateProgress || isTranslatingBlocksRef.current) return;
    setBilingualError(null);

    const allTargets = translatablePageNumbers.length
      ? translatablePageNumbers
      : Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1);
    const currentEntries = translationsByBlockIdRef.current;
    const pendingPages = allTargets.filter((p) => {
      const blocks = getTranslatableBlocksForPage(pagesText, outline, p);
      return blocks.some((b) => {
        const entry = currentEntries[b.id];
        return !(entry?.status === 'done' && entry.translation.trim());
      });
    });
    if (!pendingPages.length) return;

    try {
      await runTranslationTasks(pendingPages, true, false);
    } finally {
      setIsTranslatingPage(null);
      setActiveTranslatingPages(new Set());
      setFullTranslateProgress(null);
    }
  }, [activePaper, pdfDoc, isTranslatingPage, fullTranslateProgress, translatablePageNumbers, pagesText, outline, runTranslationTasks]);

  const handleRetryBlock = useCallback(async (block: PageTextBlock) => {
    if (!activePaper || !artifactsRef.current || isTranslatingBlocksRef.current) return;
    setBilingualError(null);
    const existing = translationsByBlockIdRef.current[block.id];
    const isManual = Boolean(existing?.manualOverride || block.translatable === false);
    const blockLookup = new Map<string, PageTextBlock>([[block.id, block]]);
    const batches = buildBlockBatches([block], 1, 3_200, allBlocksContext);
    const tasks: ResilientTranslationTask[] = batches.map((items) => ({
      pageNumber: block.pageNumber,
      items,
    }));
    await runBlockTranslationQueue({
      tasks,
      blockLookup,
      concurrency: 1,
      manualOverride: isManual,
    });
  }, [activePaper, allBlocksContext, runBlockTranslationQueue]);

  const handleRetryFailedBlocks = useCallback(async () => {
    if (!activePaper || !artifactsRef.current || isTranslatingBlocksRef.current) return;
    const currentEntries = translationsByBlockIdRef.current;
    const failedByPage = new Map<number, PageTextBlock[]>();
    const blockLookup = new Map<string, PageTextBlock>();

    for (const page of pagesText) {
      for (const block of page.blocks ?? []) {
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
    const tasks: ResilientTranslationTask[] = [];
    for (const [pageNumber, blocks] of failedByPage.entries()) {
      for (const batch of buildBlockBatches(blocks, 5, 3_200, allBlocksContext)) {
        tasks.push({ pageNumber, items: batch });
      }
    }
    await runBlockTranslationQueue({
      tasks,
      blockLookup,
      concurrency: 3,
    });
  }, [activePaper, pagesText, allBlocksContext, runBlockTranslationQueue]);

  const handleTranslateProtectedBlock = useCallback(async (block: PageTextBlock) => {
    if (!activePaper || !artifactsRef.current || isTranslatingBlocksRef.current) return;
    setBilingualError(null);
    const blockLookup = new Map<string, PageTextBlock>([[block.id, block]]);
    const batches = buildBlockBatches([block], 1, 3_200, allBlocksContext);
    const tasks: ResilientTranslationTask[] = batches.map((items) => ({
      pageNumber: block.pageNumber,
      items,
    }));
    await runBlockTranslationQueue({
      tasks,
      blockLookup,
      concurrency: 1,
      manualOverride: true,
    });
  }, [activePaper, allBlocksContext, runBlockTranslationQueue]);

  const handleRestoreProtectedBlock = useCallback(async (block: PageTextBlock) => {
    const latestArtifacts = artifactsRef.current;
    if (!latestArtifacts) return;
    const nextEntries = updateTranslationsMap((prev) => {
      if (!(block.id in prev)) return prev;
      const next = { ...prev };
      delete next[block.id];
      return next;
    });
    const nextBilingual = mirrorEntriesToBilingualPages(
      latestArtifacts.bilingualPages,
      pagesText,
      nextEntries,
      [block.pageNumber],
    );
    await persistArtifacts({
      ...latestArtifacts,
      bilingualPages: nextBilingual,
      translationsByBlockId: nextEntries,
      layoutVersion: BLOCKS_VERSION,
    });
  }, [pagesText, persistArtifacts, updateTranslationsMap]);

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
              if (mode === 'bilingual' && window.innerWidth < 1600) {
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

            <div className={`${rightPanelOpen ? 'hidden lg:flex' : 'flex'} min-h-0 min-w-0 flex-1 flex-col`}>
              {viewMode === 'pdf' ? (
                <PdfViewport
                  pdfDoc={pdfDoc}
                  scale={scale}
                  fitWidth={fitWidth}
                  currentPage={currentPage}
                  jumpRequest={jumpRequest}
                  annotations={annotations}
                  onVisiblePageChange={handleVisiblePageChange}
                  onComputedFitScale={(computed) => setScale(computed)}
                  onCreateAnnotation={handleCreateAnnotation}
                  onTranslateSelection={handleTranslateSelection}
                  onTranslateSelectionInline={handleTranslateSelectionInline}
                  onExplainSelection={handleExplainSelection}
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
                  onVisiblePageChange={handleVisiblePageChange}
                  onTranslatePage={handleTranslateBilingualPage}
                  onTranslateAll={handleTranslateAllPages}
                  onCancelTranslateAll={handleCancelFullTranslate}
                  onRetryBlock={handleRetryBlock}
                  onRetryFailedBlocks={handleRetryFailedBlocks}
                  onTranslateProtectedBlock={handleTranslateProtectedBlock}
                  onRestoreProtectedBlock={handleRestoreProtectedBlock}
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
  const [authStatus, setAuthStatus] = useState<'checking' | 'locked' | 'authenticated'>('checking');
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const verify = async () => {
      try {
        const status = await fetchReaderAuthStatus();
        if (cancelled) return;
        setConfigured(status.configured);
        setAuthStatus(status.authenticated ? 'authenticated' : 'locked');
      } catch {
        if (!cancelled) setAuthStatus('locked');
      }
    };
    void verify();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return subscribeReaderAuthChange(() => {
      if (!hasReaderUnlockHint()) {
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
