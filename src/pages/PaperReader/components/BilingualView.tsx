import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  Check,
  Copy,
  Download,
  Languages,
  Loader2,
  RotateCcw,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import type { PdfDocumentProxy } from '../../../lib/pdfEngine';
import { downloadMarkdownFile, exportBilingualMarkdown } from '../../../lib/bilingualExport';
import type {
  BilingualDisplayMode,
  BilingualParagraph,
  BlockTranslationEntry,
  PageTextBlock,
  PageTextData,
  PaperGlossary,
  StructuredDensity,
} from '../types';
import { MirrorPageSheet } from './MirrorPageSheet';
import { StructuredBilingualView } from './StructuredBilingualView';

interface BilingualViewProps {
  pdfDoc: PdfDocumentProxy;
  pagesText: PageTextData[];
  currentPage: number;
  jumpRequest: { page: number; nonce: number } | null;
  bilingualPages: Record<number, BilingualParagraph[]>;
  glossary?: PaperGlossary;
  isTranslatingPage: number | null;
  activeTranslatingPages?: Set<number>;
  fullTranslateProgress: { done: number; total: number } | null;
  translatablePageCount?: number;
  refStart?: { pageNumber: number; blockIndex: number } | null;
  translateError: string | null;
  onVisiblePageChange: (page: number) => void;
  onTranslatePage: (pageNumber: number) => void;
  onTranslateAll: () => void;
  onCancelTranslateAll: () => void;
  onOpenGlossary: () => void;
  onJumpToPdfPage: (pageNumber: number) => void;
  // Wave-3 optional props with safe uncontrolled fallbacks
  displayMode?: BilingualDisplayMode;
  onDisplayModeChange?: (mode: BilingualDisplayMode) => void;
  density?: StructuredDensity;
  onDensityChange?: (density: StructuredDensity) => void;
  translationsByBlockId?: Record<string, BlockTranslationEntry>;
  onRetryBlock?: (block: PageTextBlock) => void;
  onRetryFailedBlocks?: () => void;
  onTranslateProtectedBlock?: (block: PageTextBlock) => void;
  onRestoreProtectedBlock?: (block: PageTextBlock) => void;
  paperTitle?: string;
}

type MirrorZoom = 'fit' | '100' | '125' | '150';

export const BilingualView: React.FC<BilingualViewProps> = ({
  pdfDoc,
  pagesText,
  currentPage,
  jumpRequest,
  bilingualPages,
  glossary,
  isTranslatingPage,
  activeTranslatingPages,
  fullTranslateProgress,
  translatablePageCount,
  refStart,
  translateError,
  onVisiblePageChange,
  onTranslatePage,
  onTranslateAll,
  onCancelTranslateAll,
  onOpenGlossary,
  onJumpToPdfPage,
  displayMode,
  onDisplayModeChange,
  density,
  onDensityChange,
  translationsByBlockId,
  onRetryBlock,
  onRetryFailedBlocks,
  onTranslateProtectedBlock,
  onRestoreProtectedBlock,
  paperTitle,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());

  const [internalMode, setInternalMode] = useState<BilingualDisplayMode>('mirror');
  const [internalDensity, setInternalDensity] = useState<StructuredDensity>('zh-only');
  const [mirrorZoom, setMirrorZoom] = useState<MirrorZoom>('fit');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [activeBlock, setActiveBlock] = useState<PageTextBlock | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeMode = displayMode ?? internalMode;
  const activeDensity = density ?? internalDensity;

  const setMode = useCallback(
    (mode: BilingualDisplayMode) => {
      if (onDisplayModeChange) onDisplayModeChange(mode);
      else setInternalMode(mode);
    },
    [onDisplayModeChange],
  );

  const setDensity = useCallback(
    (next: StructuredDensity) => {
      if (onDensityChange) onDensityChange(next);
      else setInternalDensity(next);
    },
    [onDensityChange],
  );

  // Strict blockId-keyed translation map (NEVER falls back to array index).
  const effectiveTranslationsByBlockId = useMemo<Record<string, BlockTranslationEntry>>(() => {
    if (translationsByBlockId) return translationsByBlockId;
    const derived: Record<string, BlockTranslationEntry> = {};
    for (const paragraphs of Object.values(bilingualPages)) {
      for (const item of paragraphs) {
        if (!item.blockId) continue;
        derived[item.blockId] = {
          blockId: item.blockId,
          sourceHash: '',
          source: item.source,
          translation: item.translation,
          status: item.translation.trim() ? 'done' : 'idle',
          updatedAt: '',
        };
      }
    }
    return derived;
  }, [translationsByBlockId, bilingualPages]);

  const registerPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(page, el);
    else pageRefs.current.delete(page);
  }, []);

  const scrollToMirrorPage = useCallback((page: number) => {
    const root = scrollRef.current;
    const target = pageRefs.current.get(page);
    if (!root || !target) return;
    const top = target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 12;
    root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, []);

  const [localJumpRequest, setLocalJumpRequest] = useState<{ page: number; nonce: number } | null>(null);
  const effectiveJumpRequest = localJumpRequest ?? jumpRequest;

  useEffect(() => {
    if (activeMode !== 'mirror' || !effectiveJumpRequest) return;
    scrollToMirrorPage(effectiveJumpRequest.page);
  }, [activeMode, effectiveJumpRequest, scrollToMirrorPage]);

  useEffect(() => {
    if (activeMode !== 'mirror') return;
    const root = scrollRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        const topEntry = visible[0];
        if (topEntry) {
          const page = Number(topEntry.target.getAttribute('data-bilingual-page'));
          if (page >= 1) onVisiblePageChange(page);
        }
      },
      { root, threshold: [0.15, 0.45] },
    );
    for (const el of pageRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [activeMode, pdfDoc.numPages, onVisiblePageChange]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Ignore clipboard restrictions.
    }
  };

  const docMedianBodyFont = useMemo(() => {
    const allBody = pagesText
      .flatMap((p) => p.blocks ?? [])
      .filter((b) => b.role === 'body' || b.role === 'abstract' || (!b.role && b.text.length >= 40));
    const longProse = allBody.filter((b) => b.text.length >= 160);
    const source = longProse.length >= 3 ? longProse : allBody;
    const bodySizes = source.map((b) => b.fontSize).sort((a, b) => a - b);
    return bodySizes.length ? bodySizes[Math.floor(bodySizes.length / 2)] : 0.0115;
  }, [pagesText]);

  const translatedPageNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const [pageKey, list] of Object.entries(bilingualPages)) {
      if (list && list.length > 0) set.add(Number(pageKey));
    }
    for (const page of pagesText) {
      if ((page.blocks ?? []).some((b) => Boolean(effectiveTranslationsByBlockId[b.id]?.translation?.trim()))) {
        set.add(page.pageNumber);
      }
    }
    return set;
  }, [bilingualPages, pagesText, effectiveTranslationsByBlockId]);

  const failedCount = useMemo(() => {
    let count = 0;
    for (const entry of Object.values(effectiveTranslationsByBlockId)) {
      if (entry.status === 'error') count++;
    }
    return count;
  }, [effectiveTranslationsByBlockId]);

  const targetTotal = translatablePageCount ?? pdfDoc.numPages;
  const translatedCount = Math.min(targetTotal, translatedPageNumbers.size);
  const currentPageData = pagesText.find((p) => p.pageNumber === currentPage);
  const currentHasTranslatable = Boolean(
    currentPageData?.blocks?.some(
      (b) => b.role !== 'skip' && b.role !== 'header_footer' && b.translatable === true,
    ),
  );
  const currentHasReferences = Boolean(currentPageData?.blocks?.some((b) => b.role === 'reference'));
  const currentIsReferencesOnly = !currentHasTranslatable && (
    currentHasReferences
    || Boolean(refStart && (currentPage > refStart.pageNumber || (currentPage === refStart.pageNumber && refStart.blockIndex === 0)))
  );
  const termCount = glossary?.terms.length ?? 0;

  const activeEntry = activeBlock ? effectiveTranslationsByBlockId[activeBlock.id] : undefined;
  const activeBlockTranslation = activeEntry?.translation?.trim() || undefined;
  const activeIsProtected = Boolean(activeBlock && activeBlock.translatable === false && !activeEntry?.manualOverride);

  const handleExportMarkdown = useCallback(() => {
    const title = paperTitle?.trim() || 'Paper Translation';
    const md = exportBilingualMarkdown(title, pagesText, effectiveTranslationsByBlockId, activeDensity);
    const suffix = activeDensity === 'en-zh' ? 'en-zh' : 'zh';
    downloadMarkdownFile(`${title}-${suffix}.md`, md);
  }, [paperTitle, pagesText, effectiveTranslationsByBlockId, activeDensity]);

  const zoomWidthStyle: React.CSSProperties = mirrorZoom === 'fit'
    ? { maxWidth: '1480px' }
    : { width: mirrorZoom === '100' ? '1180px' : mirrorZoom === '125' ? '1460px' : '1740px' };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-ts-hairline/65 bg-ts-surface-elevated/35">
      {/* Top sticky control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ts-hairline/70 bg-ts-surface/75 px-3 py-2 backdrop-blur-md">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* Segmented display mode switch */}
          <div className="liquid-segment inline-flex items-center gap-0.5" role="tablist" aria-label="Bilingual view mode">
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'mirror'}
              onClick={() => setMode('mirror')}
              className={[
                'liquid-pill h-7 px-2.5 text-[11px] font-medium whitespace-nowrap',
                activeMode === 'mirror' ? 'liquid-pill-active' : '',
              ].join(' ')}
            >
              原位镜像
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'structured'}
              onClick={() => setMode('structured')}
              className={[
                'liquid-pill h-7 px-2.5 text-[11px] font-medium whitespace-nowrap',
                activeMode === 'structured' ? 'liquid-pill-active' : '',
              ].join(' ')}
            >
              结构化双语
            </button>
          </div>

          {activeMode === 'structured' && (
            <>
              <div className="liquid-segment inline-flex items-center gap-0.5" role="group" aria-label="Structured density">
                <button
                  type="button"
                  onClick={() => setDensity('zh-only')}
                  className={[
                    'liquid-pill h-7 px-2.5 text-[11px] font-medium whitespace-nowrap',
                    activeDensity === 'zh-only' ? 'liquid-pill-active' : '',
                  ].join(' ')}
                >
                  纯译文
                </button>
                <button
                  type="button"
                  onClick={() => setDensity('en-zh')}
                  className={[
                    'liquid-pill h-7 px-2.5 text-[11px] font-medium whitespace-nowrap',
                    activeDensity === 'en-zh' ? 'liquid-pill-active' : '',
                  ].join(' ')}
                >
                  英中对照
                </button>
              </div>

              <button
                type="button"
                onClick={handleExportMarkdown}
                className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full border border-ts-hairline/75 px-2.5 text-[11px] font-medium text-ts-ink whitespace-nowrap"
              >
                <Download size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
                <span>导出 Markdown</span>
              </button>
            </>
          )}

          <select
            aria-label="Jump to page"
            value={currentPage}
            onChange={(e) => {
              const targetPage = Number(e.target.value);
              onVisiblePageChange(targetPage);
              if (activeMode === 'mirror') {
                scrollToMirrorPage(targetPage);
              } else {
                setLocalJumpRequest({ page: targetPage, nonce: Date.now() });
              }
            }}
            className="h-8 rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 px-2.5 font-mono text-xs text-ts-ink"
          >
            {Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1).map((num) => (
              <option key={num} value={num}>
                p.{num} / {pdfDoc.numPages} {translatedPageNumbers.has(num) ? '· ✓' : ''}
              </option>
            ))}
          </select>

          {activeMode === 'mirror' && (
            <select
              aria-label="Mirror zoom"
              value={mirrorZoom}
              onChange={(e) => setMirrorZoom(e.target.value as MirrorZoom)}
              className="h-8 rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 px-2.5 font-mono text-xs text-ts-ink"
            >
              <option value="fit">Fit Width</option>
              <option value="100">100%</option>
              <option value="125">125%</option>
              <option value="150">150%</option>
            </select>
          )}

          <button
            type="button"
            onClick={onOpenGlossary}
            className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ts-ink whitespace-nowrap"
          >
            <BookMarked size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
            <span>Terms ({termCount})</span>
          </button>

          <button
            type="button"
            onClick={() => onJumpToPdfPage(currentPage)}
            className="liquid-pill hidden h-8 items-center gap-1 rounded-full px-2.5 text-xs text-ts-muted hover:text-ts-ink whitespace-nowrap md:inline-flex"
          >
            <span>Single PDF</span>
            <ArrowUpRight size={12} />
          </button>

          <span className="hidden font-mono text-[11px] text-ts-muted whitespace-nowrap xl:inline">
            {translatedCount}/{targetTotal} pages translated
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {failedCount > 0 && (
            <button
              type="button"
              disabled={!onRetryFailedBlocks}
              onClick={() => onRetryFailedBlocks?.()}
              className="inline-flex min-h-8 items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-500/15 disabled:opacity-60 dark:text-rose-300"
            >
              <RotateCcw size={11} aria-hidden="true" />
              <span>重试失败 ({failedCount})</span>
            </button>
          )}

          {currentIsReferencesOnly ? (
            <span className="inline-flex min-h-8 items-center rounded-full border border-ts-hairline/75 px-3 font-mono text-[11px] text-ts-muted">
              References (skipped)
            </span>
          ) : (
            <button
              type="button"
              disabled={isTranslatingPage !== null || Boolean(fullTranslateProgress)}
              onClick={() => onTranslatePage(currentPage)}
              className="liquid-pill inline-flex min-h-8 items-center gap-1.5 rounded-full border border-ts-hairline/75 px-3 text-xs font-medium text-ts-ink whitespace-nowrap disabled:opacity-60"
            >
              {isTranslatingPage === currentPage && !fullTranslateProgress ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Languages size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
              )}
              <span>{translatedPageNumbers.has(currentPage) ? `Re-translate p.${currentPage}` : `Translate p.${currentPage}`}</span>
            </button>
          )}

          {fullTranslateProgress ? (
            <button
              type="button"
              onClick={onCancelTranslateAll}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap"
            >
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              <span>Stop ({fullTranslateProgress.done}/{fullTranslateProgress.total})</span>
              <Square size={10} className="fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isTranslatingPage !== null}
              onClick={onTranslateAll}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap disabled:opacity-60"
            >
              <Languages size={13} aria-hidden="true" />
              <span>{translatedCount >= targetTotal ? 'All Translated' : 'Translate All'}</span>
            </button>
          )}
        </div>
      </div>

      {fullTranslateProgress && (
        <div
          className="h-1 w-full overflow-hidden bg-ts-hairline/40"
          role="progressbar"
          aria-valuenow={fullTranslateProgress.done}
          aria-valuemax={fullTranslateProgress.total}
        >
          <div
            className="h-full bg-[var(--ts-accent)] transition-all duration-300"
            style={{ width: `${Math.round((fullTranslateProgress.done / Math.max(1, fullTranslateProgress.total)) * 100)}%` }}
          />
        </div>
      )}

      {translateError && (
        <div role="alert" className="mx-3.5 mt-2.5 rounded-xl border border-rose-500/35 bg-rose-500/5 px-3 py-2 text-xs text-ts-ink">
          {translateError}
        </div>
      )}

      {/* Main content area: Mirror OR Structured Bilingual */}
      {activeMode === 'mirror' ? (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto p-3 sm:p-4">
          <div className="mx-auto space-y-6" style={zoomWidthStyle}>
            {Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1).map((pageNum) => (
              <MirrorPageSheet
                key={pageNum}
                pdfDoc={pdfDoc}
                pageNumber={pageNum}
                pageData={pagesText.find((p) => p.pageNumber === pageNum)}
                docMedianBodyFont={docMedianBodyFont}
                translationsByBlockId={effectiveTranslationsByBlockId}
                isTranslatingPage={
                  isTranslatingPage === pageNum || Boolean(activeTranslatingPages?.has(pageNum))
                }
                refStart={refStart}
                hoveredId={hoveredId}
                activeBlockId={activeBlock?.id ?? null}
                onHoverBlock={setHoveredId}
                onSelectBlock={(block) => setActiveBlock((cur) => (cur?.id === block.id ? null : block))}
                onTranslatePage={onTranslatePage}
                onRetryBlock={onRetryBlock}
                onTranslateProtectedBlock={onTranslateProtectedBlock}
                onRestoreProtectedBlock={onRestoreProtectedBlock}
                onJumpToPdfPage={onJumpToPdfPage}
                registerPageRef={registerPageRef}
              />
            ))}
          </div>
        </div>
      ) : (
        <StructuredBilingualView
          pdfDoc={pdfDoc}
          pagesText={pagesText}
          currentPage={currentPage}
          jumpRequest={effectiveJumpRequest}
          translationsByBlockId={effectiveTranslationsByBlockId}
          density={activeDensity}
          isTranslatingPage={isTranslatingPage}
          activeTranslatingPages={activeTranslatingPages}
          refStart={refStart}
          hoveredId={hoveredId}
          activeBlockId={activeBlock?.id ?? null}
          onHoverBlock={setHoveredId}
          onSelectBlock={(block) => setActiveBlock((cur) => (cur?.id === block.id ? null : block))}
          onVisiblePageChange={onVisiblePageChange}
          onTranslatePage={onTranslatePage}
          onRetryBlock={onRetryBlock}
          onTranslateProtectedBlock={onTranslateProtectedBlock}
          onRestoreProtectedBlock={onRestoreProtectedBlock}
          onJumpToPdfPage={onJumpToPdfPage}
        />
      )}

      {/* Bottom 1-to-1 paragraph inspector when a block is clicked */}
      {activeBlock && (
        <div className="border-t border-ts-hairline/70 bg-ts-surface/92 px-3 py-2.5 backdrop-blur-md sm:px-4">
          <div className="mx-auto grid max-w-[1480px] grid-cols-1 gap-3 md:grid-cols-2">
            <div className="min-w-0">
              <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[10px] text-ts-muted">
                <span>
                  EN · p.{activeBlock.pageNumber} ¶{activeBlock.index + 1}
                  {activeBlock.role ? ` · ${activeBlock.role}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('insp-en', activeBlock.text)}
                  className="inline-flex items-center gap-1 hover:text-ts-ink"
                >
                  {copiedKey === 'insp-en' ? <Check size={11} className="text-[var(--ts-accent-2)]" /> : <Copy size={11} />}
                  <span>Copy</span>
                </button>
              </div>
              <p className="max-h-24 overflow-y-auto text-xs leading-relaxed text-ts-body">{activeBlock.text}</p>
            </div>
            <div className="min-w-0 border-t border-ts-hairline/60 pt-2 md:border-l md:border-t-0 md:pl-3 md:pt-0">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-ts-muted">
                <div className="flex items-center gap-1.5">
                  <span>中文 · p.{activeBlock.pageNumber} ¶{activeBlock.index + 1}</span>
                  {activeEntry?.manualOverride && (
                    <span className="rounded-full bg-[var(--ts-accent)]/10 px-1.5 py-px text-[9px] text-[var(--ts-accent)]">
                      手动单译
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {activeEntry?.manualOverride && onRestoreProtectedBlock && (
                    <button
                      type="button"
                      onClick={() => onRestoreProtectedBlock(activeBlock)}
                      className="inline-flex items-center gap-1 text-ts-muted hover:text-ts-ink"
                    >
                      <Undo2 size={11} />
                      <span>还原原文</span>
                    </button>
                  )}
                  {(activeIsProtected ? onTranslateProtectedBlock : onRetryBlock) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeIsProtected) onTranslateProtectedBlock?.(activeBlock);
                        else onRetryBlock?.(activeBlock);
                      }}
                      className="inline-flex items-center gap-1 text-[var(--ts-accent)] hover:opacity-80"
                    >
                      <RotateCcw size={11} />
                      <span>{activeBlockTranslation ? '重译该段' : '翻译该段'}</span>
                    </button>
                  )}
                  {activeBlockTranslation && (
                    <button
                      type="button"
                      onClick={() => handleCopy('insp-zh', activeBlockTranslation)}
                      className="inline-flex items-center gap-1 hover:text-ts-ink"
                    >
                      {copiedKey === 'insp-zh' ? <Check size={11} className="text-[var(--ts-accent-2)]" /> : <Copy size={11} />}
                      <span>Copy</span>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Close block inspector"
                    onClick={() => setActiveBlock(null)}
                    className="rounded p-0.5 hover:bg-ts-surface-elevated hover:text-ts-ink"
                  >
                    <X size={11} />
                  </button>
                </div>
              </div>
              <p className="max-h-24 overflow-y-auto text-xs leading-relaxed text-ts-ink">
                {activeEntry?.status === 'error'
                  ? `翻译失败：${activeEntry.error || '请点击“重译该段”重试。'}`
                  : activeBlockTranslation
                    || (activeIsProtected
                      ? '该区域已原样保留。点击“翻译该段”可单独翻译。'
                      : `尚未翻译。点击“Translate p.${activeBlock.pageNumber}”生成中文。`)}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
