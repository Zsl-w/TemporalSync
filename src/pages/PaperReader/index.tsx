import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { formatBibTeX, stitchSelectedText } from '../../../shared/reader-validation';
import {
  BLOCKS_VERSION,
  buildContextExcerpt,
  detectHeadingOutline,
  extractAllPagesWithDocumentGutter,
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
import { buildBlockBatches, runConcurrentTranslationQueue, type TranslationBatchTask } from '../../lib/translationQueue';
import {
  fetchRemotePdf,
  requestKeyedParagraphTranslations,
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
  LeftDrawerTab,
  NormalizedRect,
  OutlineNode,
  PageTextData,
  PaperAiArtifacts,
  PaperAnnotation,
  PaperGlossary,
  ReaderViewMode,
  RightPanelTab,
  StoredPaper,
} from './types';

const MAX_LOCAL_PDF_BYTES = 50 * 1024 * 1024;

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
  const cancelFullTranslateRef = useRef(false);
  const currentPageRef = useRef(1);
  const [isGlossaryOpen, setIsGlossaryOpen] = useState(false);
  const [isGeneratingGlossary, setIsGeneratingGlossary] = useState(false);
  const [bilingualError, setBilingualError] = useState<string | null>(null);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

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
    setImportError(null);
    setPanelError(null);
    setBilingualError(null);

    try {
      const buffer = await paper.pdfBlob.arrayBuffer();
      const doc = await openPdfFromBuffer(buffer);
      const [toc, savedAnnotations, savedArtifacts] = await Promise.all([
        extractOutline(doc),
        listAnnotations(paper.id),
        getAiArtifacts(paper.id),
      ]);

      setPdfDoc(doc);
      setActivePaper(paper);
      setAnnotations(savedAnnotations);
      setArtifacts(savedArtifacts);
      setCurrentPage(Math.min(Math.max(1, paper.lastPage || 1), doc.numPages));
      setOutline(toc);
      setPagesText(paper.extractedPages ?? []);
      setSearchParams({ paper: paper.id }, { replace: true });

      // Extract text & spatial blocks lazily in background if not yet cached (or older layout version)
      const needsBlocks = !paper.extractedPages?.length || paper.extractedPages[0]?.blocksVersion !== BLOCKS_VERSION;
      if (needsBlocks) {
        const extracted = await extractAllPagesWithDocumentGutter(doc);
        setPagesText(extracted);
        if (!toc.length) setOutline(detectHeadingOutline(extracted));
        await savePaper({ ...paper, pageCount: doc.numPages, extractedPages: extracted });
        if (Object.keys(savedArtifacts.bilingualPages).length > 0) {
          const cleared: PaperAiArtifacts = { ...savedArtifacts, bilingualPages: {} };
          setArtifacts(cleared);
          await saveAiArtifacts(cleared);
        }
      } else if (!toc.length) {
        setOutline(detectHeadingOutline(paper.extractedPages!));
      }
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Unable to open PDF document.');
    }
  }, [setSearchParams]);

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
    await deletePaper(id);
    if (activePaper?.id === id) {
      setActivePaper(null);
      setPdfDoc(null);
    }
    await refreshLibrary();
  };

  const handleBackToLibrary = async () => {
    const docToClose = pdfDoc;
    const paperToSave = activePaper;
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

  const handleTranslateSelection = (rawSelection: string) => {
    const text = paragraphStitching ? stitchSelectedText(rawSelection) : rawSelection.trim();
    setTranslateSource(text);
    setRightPanelTab('translate');
    setRightPanelOpen(true);
    if (autoTranslateOnSelect) {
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

  const runTranslationTasks = async (
    targetPages: number[],
    initialArtifacts: PaperAiArtifacts,
    trackFullProgress: boolean,
  ) => {
    if (!activePaper) return;
    const withGlossary = await ensurePaperGlossary(initialArtifacts);
    const glossaryOpt = withGlossary.glossary;

    const tasks: TranslationBatchTask[] = [];
    const pageBlockMap = new Map<number, ReturnType<typeof getTranslatableBlocksForPage>>();
    const pageAccum = new Map<number, Record<string, string>>();

    for (const p of targetPages) {
      const blocks = getTranslatableBlocksForPage(pagesText, outline, p);
      if (!blocks.length) continue;
      pageBlockMap.set(p, blocks);

      // Preserve existing translations on partial pages when resuming (only queue missing blocks)
      const existingAcc: Record<string, string> = {};
      if (trackFullProgress && initialArtifacts.bilingualPages[p]) {
        for (const item of initialArtifacts.bilingualPages[p]) {
          if (item.blockId && item.translation) existingAcc[item.blockId] = item.translation;
        }
      }
      pageAccum.set(p, existingAcc);

      const missingBlocks = trackFullProgress
        ? blocks.filter((b) => !existingAcc[b.id])
        : blocks;
      for (const batch of buildBlockBatches(missingBlocks, 5, 5_500)) {
        tasks.push({ pageNumber: p, items: batch });
      }
    }
    if (!tasks.length) return;

    const total = targetPages.length;
    let working = withGlossary;
    const activeSet = new Set(targetPages);
    setActiveTranslatingPages(new Set(activeSet));

    if (trackFullProgress) {
      const doneCount = targetPages.filter((p) => Boolean(working.bilingualPages[p])).length;
      setFullTranslateProgress({ done: doneCount, total });
    }

    await runConcurrentTranslationQueue({
      tasks,
      concurrency: 3,
      getPriorityPage: () => currentPageRef.current,
      isCancelled: () => cancelFullTranslateRef.current,
      translateBatch: (task) => requestKeyedParagraphTranslations(activePaper.title, task.items, {
        domain: glossaryOpt?.domain,
        glossary: glossaryOpt?.terms,
      }),
      onBatchDone: async (pageNumber, partialMap) => {
        const acc = pageAccum.get(pageNumber) ?? {};
        Object.assign(acc, partialMap);
        pageAccum.set(pageNumber, acc);

        const blocks = pageBlockMap.get(pageNumber) ?? [];
        const pairs = blocks.map((block, idx) => ({
          index: idx,
          blockId: block.id,
          source: block.text,
          translation: acc[block.id] ?? '',
        }));
        working = {
          ...working,
          bilingualPages: { ...working.bilingualPages, [pageNumber]: pairs },
        };
        await persistArtifacts(working);

        if (trackFullProgress) {
          const completedPages = targetPages.filter((p) => {
            const pBlocks = pageBlockMap.get(p) ?? [];
            const pTrans = working.bilingualPages[p];
            return pBlocks.length > 0 && pTrans?.every((item) => Boolean(item.translation));
          }).length;
          setFullTranslateProgress({ done: completedPages, total });
        }
      },
    });
  };

  const handleTranslateBilingualPage = async (pageNumber: number) => {
    if (!activePaper || !artifacts || isTranslatingPage !== null || fullTranslateProgress) return;
    cancelFullTranslateRef.current = false;
    setBilingualError(null);
    setIsTranslatingPage(pageNumber);
    try {
      await runTranslationTasks([pageNumber], artifacts, false);
    } catch (error) {
      setBilingualError(error instanceof Error ? error.message : 'Failed to translate page.');
    } finally {
      setIsTranslatingPage(null);
      setActiveTranslatingPages(new Set());
    }
  };

  const handleTranslateAllPages = async () => {
    if (!activePaper || !pdfDoc || !artifacts || fullTranslateProgress) return;
    cancelFullTranslateRef.current = false;
    setBilingualError(null);

    const allTargets = translatablePageNumbers.length
      ? translatablePageNumbers
      : Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1);
    const pendingPages = allTargets.filter((p) => {
      const blocks = getTranslatableBlocksForPage(pagesText, outline, p);
      const saved = artifacts.bilingualPages[p];
      if (!saved || saved.length < blocks.length) return true;
      return blocks.some((b) => !saved.find((item) => item.blockId === b.id)?.translation);
    });
    if (!pendingPages.length) return;

    try {
      await runTranslationTasks(pendingPages, artifacts, true);
    } catch (error) {
      setBilingualError(error instanceof Error ? error.message : 'Full-paper translation stopped.');
    } finally {
      setIsTranslatingPage(null);
      setActiveTranslatingPages(new Set());
      setFullTranslateProgress(null);
    }
  };

  const handleCancelFullTranslate = () => {
    cancelFullTranslateRef.current = true;
  };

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
                  onExplainSelection={handleExplainSelection}
                />
              ) : (
                <BilingualView
                  pdfDoc={pdfDoc}
                  pagesText={pagesText}
                  currentPage={currentPage}
                  jumpRequest={jumpRequest}
                  bilingualPages={artifacts?.bilingualPages ?? {}}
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
