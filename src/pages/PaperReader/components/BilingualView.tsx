import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  Check,
  Copy,
  Languages,
  Loader2,
  Square,
} from 'lucide-react';
import type { PdfDocumentProxy } from '../../../lib/pdfEngine';
import type {
  BilingualParagraph,
  PageTextBlock,
  PageTextData,
  PaperGlossary,
} from '../types';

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
}

type MirrorZoom = 'fit' | '100' | '125' | '150';

const UNIFORM_ZH_FONT = '"PingFang SC", "Noto Sans SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';

const MirrorCanvas: React.FC<{
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  shouldRender: boolean;
  onDimensions?: (dims: { width: number; height: number }) => void;
}> = ({ pdfDoc, pageNumber, shouldRender, onDimensions }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!shouldRender) return;
    let cancelled = false;
    let renderTask: ReturnType<Awaited<ReturnType<PdfDocumentProxy['getPage']>>['render']> | null = null;

    (async () => {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled || !canvasRef.current) return;
      const base = page.getViewport({ scale: 1 });
      onDimensions?.({ width: base.width, height: base.height });

      const targetScale = Math.min(2.2, Math.max(1.5, 1100 / base.width));
      const viewport = page.getViewport({ scale: targetScale });
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderTask = page.render({ canvasContext: ctx, canvas, viewport });
      await renderTask.promise;
    })().catch(() => {
      // Ignore canceled renders on rapid scrolling or unmount.
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, shouldRender, onDimensions]);

  return <canvas ref={canvasRef} className="block h-full w-full" />;
};

const BilingualPageRow: React.FC<{
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  pageData?: PageTextData;
  docMedianBodyFont: number;
  translated?: BilingualParagraph[];
  isTranslating: boolean;
  refStart?: { pageNumber: number; blockIndex: number } | null;
  hoveredId: string | null;
  activeBlockId: string | null;
  onHoverBlock: (id: string | null) => void;
  onSelectBlock: (block: PageTextBlock) => void;
  onTranslatePage: (pageNumber: number) => void;
  onJumpToPdfPage: (pageNumber: number) => void;
  registerPageRef: (page: number, el: HTMLDivElement | null) => void;
}> = ({
  pdfDoc,
  pageNumber,
  pageData,
  docMedianBodyFont,
  translated,
  isTranslating,
  refStart,
  hoveredId,
  activeBlockId,
  onHoverBlock,
  onSelectBlock,
  onTranslatePage,
  onJumpToPdfPage,
  registerPageRef,
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const rightSheetRef = useRef<HTMLDivElement>(null);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 2);
  const [pageRatio, setPageRatio] = useState<{ width: number; height: number }>({ width: 612, height: 792 });
  const [sheetHeight, setSheetHeight] = useState(720);

  const blocks: PageTextBlock[] = pageData?.blocks ?? [];

  useEffect(() => {
    registerPageRef(pageNumber, rowRef.current);
    return () => registerPageRef(pageNumber, null);
  }, [pageNumber, registerPageRef]);

  useEffect(() => {
    const el = rowRef.current;
    if (!el || shouldRender) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShouldRender(true);
          observer.disconnect();
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldRender]);

  useEffect(() => {
    const sheet = rightSheetRef.current;
    if (!sheet) return;
    const updateHeight = () => {
      if (sheet.clientHeight > 0) setSheetHeight(sheet.clientHeight);
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(sheet);
    return () => ro.disconnect();
  }, [pageRatio]);

  const isReferencesOnly = Boolean(
    refStart && (pageNumber > refStart.pageNumber || (pageNumber === refStart.pageNumber && refStart.blockIndex === 0)),
  );

  const isSuppressedBlock = useCallback((block: PageTextBlock): boolean => {
    if (block.role === 'skip') return true;
    if (refStart && (pageNumber > refStart.pageNumber || (pageNumber === refStart.pageNumber && block.index >= refStart.blockIndex))) {
      return true;
    }
    return false;
  }, [pageNumber, refStart]);

  const getTranslationForBlock = (block: PageTextBlock): string | undefined => {
    if (!translated || isSuppressedBlock(block)) return undefined;
    return translated.find((t) => t.blockId === block.id)?.translation ?? translated[block.index]?.translation;
  };

  // Compute ONE uniform document-wide body font size proportional to actual PDF sheet height.
  const bodyPx = useMemo(
    () => Number((sheetHeight * docMedianBodyFont * 0.95).toFixed(2)),
    [sheetHeight, docMedianBodyFont],
  );

  // Compute available whitespace below each block so translations expand cleanly without changing font size.
  const availableHeightByBlock = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < blocks.length; i++) {
      const cur = blocks[i];
      let maxBottom = 0.97;
      for (let j = 0; j < blocks.length; j++) {
        if (i === j) continue;
        const other = blocks[j];
        if (other.rect.y <= cur.rect.y + 0.002) continue;
        const horizOverlap = Math.min(cur.rect.x + cur.rect.w, other.rect.x + other.rect.w) - Math.max(cur.rect.x, other.rect.x);
        if (horizOverlap > 0.02) {
          maxBottom = Math.min(maxBottom, other.rect.y - 0.002);
        }
      }
      map.set(cur.id, Math.max(cur.rect.h, maxBottom - cur.rect.y));
    }
    return map;
  }, [blocks]);

  const fontSizeForRole = (role: PageTextBlock['role']): number => {
    if (role === 'title') return Number((bodyPx * 1.45).toFixed(2));
    if (role === 'heading') return Number((bodyPx * 1.14).toFixed(2));
    if (role === 'caption' || role === 'glossary') return Number((bodyPx * 0.90).toFixed(2));
    return bodyPx;
  };

  const interactiveBlocks = blocks.filter((b) => !isSuppressedBlock(b));

  return (
    <section
      ref={rowRef}
      data-bilingual-page={pageNumber}
      aria-label={`Bilingual page ${pageNumber}`}
      className="mx-auto w-full space-y-2"
    >
      {/* Compact per-page header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-[11px] font-medium text-ts-muted">
          <span className="font-mono font-semibold text-ts-ink">Page {pageNumber}</span>
          <span>·</span>
          <span className="font-mono text-[10px]">{interactiveBlocks.length} aligned blocks</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onJumpToPdfPage(pageNumber)}
            className="liquid-pill inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] text-ts-muted hover:text-ts-ink"
          >
            <span>Single PDF</span>
            <ArrowUpRight size={11} />
          </button>
          {isReferencesOnly ? (
            <span className="inline-flex h-7 items-center rounded-full border border-ts-hairline/75 px-2.5 font-mono text-[10px] text-ts-muted">
              References (skipped)
            </span>
          ) : (
            <button
              type="button"
              disabled={!pageData || interactiveBlocks.length === 0 || isTranslating}
              onClick={() => onTranslatePage(pageNumber)}
              className="liquid-pill inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-ts-ink disabled:opacity-50"
            >
              {isTranslating ? <Loader2 size={11} className="animate-spin" /> : <Languages size={11} className="text-[var(--ts-accent)]" />}
              <span>{translated ? `Re-translate p.${pageNumber}` : `Translate p.${pageNumber}`}</span>
            </button>
          )}
        </div>
      </div>

      {/* Side-by-side 1:1 layout-preserving sheets */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Left: Original PDF Sheet */}
        <div
          className="relative w-full overflow-hidden rounded-xl border border-ts-hairline/80 bg-white shadow-md"
          style={{ aspectRatio: `${pageRatio.width} / ${pageRatio.height}` }}
        >
          <MirrorCanvas
            pdfDoc={pdfDoc}
            pageNumber={pageNumber}
            shouldRender={shouldRender}
            onDimensions={setPageRatio}
          />
          <div className="absolute inset-0 z-[2]">
            {interactiveBlocks.map((block) => {
              const highlighted = hoveredId === block.id || activeBlockId === block.id;
              return (
                <button
                  key={block.id}
                  type="button"
                  aria-label={`Original paragraph ${block.index + 1} on page ${pageNumber}`}
                  onMouseEnter={() => onHoverBlock(block.id)}
                  onMouseLeave={() => onHoverBlock(null)}
                  onClick={() => onSelectBlock(block)}
                  style={{
                    left: `${block.rect.x * 100}%`,
                    top: `${block.rect.y * 100}%`,
                    width: `${block.rect.w * 100}%`,
                    height: `${block.rect.h * 100}%`,
                  }}
                  className={[
                    'absolute rounded-[3px] transition-colors focus-visible:outline-none',
                    highlighted
                      ? 'bg-[var(--ts-accent)]/15 ring-2 ring-[var(--ts-accent)]'
                      : 'hover:bg-[var(--ts-accent)]/10',
                  ].join(' ')}
                />
              );
            })}
          </div>
          <span className="pointer-events-none absolute bottom-2 left-2.5 z-[3] rounded-full bg-black/50 px-2 py-0.5 font-mono text-[10px] text-white">
            Original · p.{pageNumber}
          </span>
        </div>

        {/* Right: 1:1 Uniform-Typography Translated Mirror Sheet */}
        <div
          ref={rightSheetRef}
          className="relative w-full overflow-hidden rounded-xl border border-ts-hairline/80 bg-white shadow-md"
          style={{ aspectRatio: `${pageRatio.width} / ${pageRatio.height}` }}
        >
          {/* Underlying PDF canvas preserves 100% of figures, tables, formulas, headers & margins */}
          <MirrorCanvas
            pdfDoc={pdfDoc}
            pageNumber={pageNumber}
            shouldRender={shouldRender}
            onDimensions={setPageRatio}
          />

          <div className="absolute inset-0 z-[2]">
            {interactiveBlocks.map((block) => {
              const zhText = getTranslationForBlock(block);
              const highlighted = hoveredId === block.id || activeBlockId === block.id;
              const role = block.role ?? 'body';
              const isBodyLike = role === 'body' || role === 'abstract';
              const isHeadingLike = role === 'title' || role === 'heading';
              const fontSizePx = fontSizeForRole(role);
              const availableH = availableHeightByBlock.get(block.id) ?? block.rect.h;

              return (
                <div
                  key={block.id}
                  role="button"
                  tabIndex={0}
                  data-mirror-body={isBodyLike ? 'true' : undefined}
                  aria-label={`Translated paragraph ${block.index + 1} on page ${pageNumber}`}
                  onMouseEnter={() => onHoverBlock(block.id)}
                  onMouseLeave={() => onHoverBlock(null)}
                  onClick={() => onSelectBlock(block)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectBlock(block);
                    }
                  }}
                  style={{
                    left: `${block.rect.x * 100}%`,
                    top: `${block.rect.y * 100}%`,
                    width: `${block.rect.w * 100}%`,
                    minHeight: `${block.rect.h * 100}%`,
                    maxHeight: zhText ? `${availableH * 100}%` : `${block.rect.h * 100}%`,
                    fontFamily: UNIFORM_ZH_FONT,
                    fontSize: `${fontSizePx}px`,
                    lineHeight: 1.32,
                  }}
                  className={[
                    'absolute cursor-pointer rounded-[3px] transition-shadow',
                    zhText
                      ? 'overflow-y-auto bg-white px-[3px] py-[1px] text-slate-900 hover:z-20 hover:max-h-none hover:shadow-lg'
                      : isTranslating
                        ? 'animate-pulse bg-white/85'
                        : 'bg-transparent',
                    isHeadingLike && zhText ? 'font-semibold' : 'font-normal',
                    highlighted
                      ? 'z-[4] ring-2 ring-[var(--ts-accent)]'
                      : zhText
                        ? 'hover:ring-2 hover:ring-[var(--ts-accent)]'
                        : 'hover:bg-[var(--ts-accent)]/12 hover:ring-1 hover:ring-dashed hover:ring-[var(--ts-accent)]',
                  ].join(' ')}
                >
                  {zhText}
                </div>
              );
            })}
          </div>

          <span className="pointer-events-none absolute bottom-2 right-2.5 z-[3] rounded-full bg-black/50 px-2 py-0.5 font-mono text-[10px] text-white">
            Mirror · p.{pageNumber}
          </span>
        </div>
      </div>
    </section>
  );
};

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
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const [mirrorZoom, setMirrorZoom] = useState<MirrorZoom>('fit');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [activeBlock, setActiveBlock] = useState<PageTextBlock | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const registerPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(page, el);
    else pageRefs.current.delete(page);
  }, []);

  const scrollToPage = useCallback((page: number) => {
    const root = scrollRef.current;
    const target = pageRefs.current.get(page);
    if (!root || !target) return;
    const top = target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 12;
    root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!jumpRequest) return;
    scrollToPage(jumpRequest.page);
  }, [jumpRequest, scrollToPage]);

  useEffect(() => {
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
  }, [pdfDoc.numPages, onVisiblePageChange]);

  const activeBlockTranslation = activeBlock
    ? (bilingualPages[activeBlock.pageNumber]?.find((t) => t.blockId === activeBlock.id)?.translation
      ?? bilingualPages[activeBlock.pageNumber]?.[activeBlock.index]?.translation)
    : undefined;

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

  const targetTotal = translatablePageCount ?? pdfDoc.numPages;
  const translatedCount = Math.min(targetTotal, Object.keys(bilingualPages).length);
  const currentIsReferencesOnly = Boolean(
    refStart && (currentPage > refStart.pageNumber || (currentPage === refStart.pageNumber && refStart.blockIndex === 0)),
  );
  const termCount = glossary?.terms.length ?? 0;

  const zoomWidthStyle: React.CSSProperties = mirrorZoom === 'fit'
    ? { maxWidth: '1480px' }
    : { width: mirrorZoom === '100' ? '1180px' : mirrorZoom === '125' ? '1460px' : '1740px' };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-ts-hairline/65 bg-ts-surface-elevated/35">
      {/* Top sticky bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ts-hairline/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Jump to page"
            value={currentPage}
            onChange={(e) => {
              const targetPage = Number(e.target.value);
              onVisiblePageChange(targetPage);
              scrollToPage(targetPage);
            }}
            className="h-8 rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 px-3 font-mono text-xs text-ts-ink"
          >
            {Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1).map((num) => (
              <option key={num} value={num}>
                p.{num} / {pdfDoc.numPages} {bilingualPages[num] ? '· ✓' : ''}
              </option>
            ))}
          </select>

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

          <button
            type="button"
            onClick={onOpenGlossary}
            className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ts-ink"
          >
            <BookMarked size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
            <span>Terms ({termCount})</span>
          </button>

          <button
            type="button"
            onClick={() => onJumpToPdfPage(currentPage)}
            className="liquid-pill hidden h-8 items-center gap-1 rounded-full px-2.5 text-xs text-ts-muted hover:text-ts-ink md:inline-flex"
          >
            <span>Single PDF</span>
            <ArrowUpRight size={12} />
          </button>

          <span className="hidden font-mono text-[11px] text-ts-muted lg:inline">
            {translatedCount}/{targetTotal} pages translated
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {currentIsReferencesOnly ? (
            <span className="inline-flex min-h-8 items-center rounded-full border border-ts-hairline/75 px-3 font-mono text-[11px] text-ts-muted">
              References (skipped)
            </span>
          ) : (
            <button
              type="button"
              disabled={isTranslatingPage !== null || Boolean(fullTranslateProgress)}
              onClick={() => onTranslatePage(currentPage)}
              className="liquid-pill inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-ts-ink disabled:opacity-60"
            >
              {isTranslatingPage === currentPage && !fullTranslateProgress ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Languages size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
              )}
              <span>{bilingualPages[currentPage] ? `Re-translate p.${currentPage}` : `Translate p.${currentPage}`}</span>
            </button>
          )}

          {fullTranslateProgress ? (
            <button
              type="button"
              onClick={onCancelTranslateAll}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold"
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
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold disabled:opacity-60"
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
        <div role="alert" className="mx-3.5 mt-2.5 rounded-xl border border-rose-500/35 px-3 py-2 text-xs text-ts-ink">
          {translateError}
        </div>
      )}

      {/* Continuous multi-page 1:1 side-by-side spatial mirror */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto p-3 sm:p-4">
        <div className="mx-auto space-y-6" style={zoomWidthStyle}>
          {Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1).map((pageNum) => (
            <BilingualPageRow
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              pageData={pagesText.find((p) => p.pageNumber === pageNum)}
              docMedianBodyFont={docMedianBodyFont}
              translated={bilingualPages[pageNum]}
              isTranslating={isTranslatingPage === pageNum || Boolean(activeTranslatingPages?.has(pageNum))}
              refStart={refStart}
              hoveredId={hoveredId}
              activeBlockId={activeBlock?.id ?? null}
              onHoverBlock={setHoveredId}
              onSelectBlock={(block) => setActiveBlock((cur) => (cur?.id === block.id ? null : block))}
              onTranslatePage={onTranslatePage}
              onJumpToPdfPage={onJumpToPdfPage}
              registerPageRef={registerPageRef}
            />
          ))}
        </div>
      </div>

      {/* Compact 1-to-1 paragraph inspector when a block is clicked */}
      {activeBlock && (
        <div className="border-t border-ts-hairline/70 bg-ts-surface/90 px-4 py-2.5 backdrop-blur-md">
          <div className="mx-auto grid max-w-[1480px] grid-cols-1 gap-3 md:grid-cols-2">
            <div className="min-w-0">
              <div className="mb-1 flex items-center justify-between text-[10px] font-mono text-ts-muted">
                <span>EN · p.{activeBlock.pageNumber} ¶{activeBlock.index + 1}</span>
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
              <div className="mb-1 flex items-center justify-between text-[10px] font-mono text-ts-muted">
                <span>中文 · p.{activeBlock.pageNumber} ¶{activeBlock.index + 1}</span>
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
              </div>
              <p className="max-h-24 overflow-y-auto text-xs leading-relaxed text-ts-ink">
                {activeBlockTranslation || `Not translated yet. Click "Translate p.${activeBlock.pageNumber}" to generate Chinese.`}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
