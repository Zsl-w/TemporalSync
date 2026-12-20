import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Image as ImageIcon,
  Languages,
  Loader2,
  Maximize2,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import type { PdfDocumentProxy } from '../../../lib/pdfEngine';
import { cropVisualFromCanvas } from '../../../lib/canvasColorSampler';
import type {
  BlockTranslationEntry,
  PageTextBlock,
  PageTextData,
  PageVisualAnchor,
  StructuredDensity,
} from '../types';
import { MirrorCanvas, UNIFORM_ZH_FONT } from './MirrorPageSheet';

interface LightboxState {
  visual: PageVisualAnchor;
  src: string;
  caption?: string;
}

function visualKindLabel(visual: PageVisualAnchor): string {
  if (visual.label?.trim()) return visual.label.trim();
  if (visual.kind === 'table') return 'Table';
  if (visual.kind === 'formula') return 'Formula';
  return 'Figure';
}

interface PdfReferencePageProps {
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  pageData?: PageTextData;
  hoveredId: string | null;
  activeBlockId: string | null;
  onHoverBlock: (id: string | null) => void;
  onSelectBlockFromPdf: (block: PageTextBlock) => void;
  onVisualsCropped: (crops: Record<string, string>) => void;
  registerLeftPageRef: (page: number, el: HTMLDivElement | null) => void;
  registerLeftBlockRef: (blockId: string, el: HTMLButtonElement | null) => void;
}

const PdfReferencePage: React.FC<PdfReferencePageProps> = ({
  pdfDoc,
  pageNumber,
  pageData,
  hoveredId,
  activeBlockId,
  onHoverBlock,
  onSelectBlockFromPdf,
  onVisualsCropped,
  registerLeftPageRef,
  registerLeftBlockRef,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 3);
  const [pageRatio, setPageRatio] = useState<{ width: number; height: number }>({ width: 612, height: 792 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  const blocks = useMemo(() => (pageData?.blocks ?? []).filter((b) => b.role !== 'skip'), [pageData?.blocks]);
  const visuals = useMemo(() => pageData?.visuals ?? [], [pageData?.visuals]);

  useEffect(() => {
    registerLeftPageRef(pageNumber, containerRef.current);
    return () => registerLeftPageRef(pageNumber, null);
  }, [pageNumber, registerLeftPageRef]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || shouldRender) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShouldRender(true);
          observer.disconnect();
        }
      },
      { rootMargin: '700px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldRender]);

  const handleCanvasReady = useCallback((canvas: HTMLCanvasElement) => {
    canvasRef.current = canvas;
    setRenderTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || renderTick === 0 || visuals.length === 0) return;

    const crops: Record<string, string> = {};
    for (const visual of visuals) {
      const dataUrl = cropVisualFromCanvas(canvas, visual.rect);
      if (dataUrl) crops[visual.id] = dataUrl;
    }
    if (Object.keys(crops).length > 0) {
      onVisualsCropped(crops);
    }
  }, [renderTick, visuals, onVisualsCropped]);

  return (
    <div
      ref={containerRef}
      data-structured-pdf-page={pageNumber}
      className="relative w-full overflow-hidden rounded-xl border border-ts-hairline/80 bg-white shadow-sm"
      style={{ aspectRatio: `${pageRatio.width} / ${pageRatio.height}` }}
    >
      <MirrorCanvas
        pdfDoc={pdfDoc}
        pageNumber={pageNumber}
        shouldRender={shouldRender}
        onDimensions={setPageRatio}
        onCanvasReady={handleCanvasReady}
      />
      <div className="absolute inset-0 z-[2]">
        {blocks.map((block) => {
          const highlighted = hoveredId === block.id || activeBlockId === block.id;
          return (
            <button
              key={block.id}
              ref={(el) => registerLeftBlockRef(block.id, el)}
              type="button"
              aria-label={`PDF block ${block.index + 1} on page ${pageNumber}`}
              onMouseEnter={() => onHoverBlock(block.id)}
              onMouseLeave={() => onHoverBlock(null)}
              onClick={() => onSelectBlockFromPdf(block)}
              style={{
                left: `${block.rect.x * 100}%`,
                top: `${block.rect.y * 100}%`,
                width: `${block.rect.w * 100}%`,
                height: `${block.rect.h * 100}%`,
              }}
              className={[
                'absolute rounded-[3px] transition-colors focus-visible:outline-none',
                highlighted
                  ? 'bg-[var(--ts-accent)]/16 ring-2 ring-[var(--ts-accent)]'
                  : 'hover:bg-[var(--ts-accent)]/8',
              ].join(' ')}
            />
          );
        })}
      </div>
      <span className="pointer-events-none absolute bottom-2 left-2.5 z-[3] rounded-full bg-black/50 px-2 py-0.5 font-mono text-[10px] text-white">
        p.{pageNumber}
      </span>
    </div>
  );
};

interface VisualCardProps {
  visual: PageVisualAnchor;
  cropSrc?: string;
  captionNode?: React.ReactNode;
  captionText?: string;
  onOpenLightbox: (state: LightboxState) => void;
}

const VisualCard: React.FC<VisualCardProps> = ({
  visual,
  cropSrc,
  captionNode,
  captionText,
  onOpenLightbox,
}) => {
  const label = visualKindLabel(visual);
  const aspectRatio =
    visual.rect.w > 0 && visual.rect.h > 0
      ? `${visual.rect.w} / ${visual.rect.h * 1.294}`
      : '16 / 9';

  return (
    <figure className="my-5 overflow-hidden rounded-xl border border-ts-hairline/80 bg-white/95 p-2.5 shadow-sm dark:bg-slate-900/60">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ts-accent)]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ts-accent)]">
          <ImageIcon size={10} />
          <span>{label}</span>
        </span>
        {cropSrc && (
          <button
            type="button"
            onClick={() => onOpenLightbox({ visual, src: cropSrc, caption: captionText })}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] text-ts-muted transition-colors hover:bg-ts-surface-elevated hover:text-ts-ink"
          >
            <Maximize2 size={10} />
            <span>放大</span>
          </button>
        )}
      </div>

      {cropSrc ? (
        <button
          type="button"
          onClick={() => onOpenLightbox({ visual, src: cropSrc, caption: captionText })}
          className="group relative block w-full overflow-hidden rounded-lg bg-white text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ts-accent)]"
        >
          <img
            src={cropSrc}
            alt={captionText || label}
            className="mx-auto max-h-[420px] w-auto max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.01]"
          />
        </button>
      ) : (
        <div
          style={{ aspectRatio }}
          className="flex max-h-[260px] w-full animate-pulse items-center justify-center rounded-lg bg-ts-surface-elevated/70 font-mono text-[11px] text-ts-muted"
        >
          正在提取 {label}…
        </div>
      )}

      {captionNode && <figcaption className="mt-2.5 border-t border-ts-hairline/50 pt-2">{captionNode}</figcaption>}
    </figure>
  );
};

export interface StructuredBilingualViewProps {
  pdfDoc: PdfDocumentProxy;
  pagesText: PageTextData[];
  currentPage: number;
  jumpRequest: { page: number; nonce: number } | null;
  translationsByBlockId: Record<string, BlockTranslationEntry>;
  density: StructuredDensity;
  isTranslatingPage: number | null;
  activeTranslatingPages?: Set<number>;
  refStart?: { pageNumber: number; blockIndex: number } | null;
  hoveredId: string | null;
  activeBlockId: string | null;
  onHoverBlock: (id: string | null) => void;
  onSelectBlock: (block: PageTextBlock) => void;
  onVisiblePageChange: (page: number) => void;
  onTranslatePage: (pageNumber: number) => void;
  onRetryBlock?: (block: PageTextBlock) => void;
  onTranslateProtectedBlock?: (block: PageTextBlock) => void;
  onRestoreProtectedBlock?: (block: PageTextBlock) => void;
  onJumpToPdfPage: (pageNumber: number) => void;
}

type StreamItem =
  | { kind: 'block'; block: PageTextBlock; pairedVisual?: PageVisualAnchor }
  | { kind: 'visual'; visual: PageVisualAnchor };

export const StructuredBilingualView: React.FC<StructuredBilingualViewProps> = ({
  pdfDoc,
  pagesText,
  currentPage,
  jumpRequest,
  translationsByBlockId,
  density,
  isTranslatingPage,
  activeTranslatingPages,
  refStart,
  hoveredId,
  activeBlockId,
  onHoverBlock,
  onSelectBlock,
  onVisiblePageChange,
  onTranslatePage,
  onRetryBlock,
  onTranslateProtectedBlock,
  onRestoreProtectedBlock,
  onJumpToPdfPage,
}) => {
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const leftPageRefs = useRef(new Map<number, HTMLDivElement>());
  const rightPageRefs = useRef(new Map<number, HTMLElement>());
  const leftBlockRefs = useRef(new Map<string, HTMLButtonElement>());
  const rightBlockRefs = useRef(new Map<string, HTMLElement>());

  const [visualCrops, setVisualCrops] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [mobilePane, setMobilePane] = useState<'stream' | 'pdf'>('stream');

  const registerLeftPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) leftPageRefs.current.set(page, el);
    else leftPageRefs.current.delete(page);
  }, []);

  const registerRightPageRef = useCallback((page: number, el: HTMLElement | null) => {
    if (el) rightPageRefs.current.set(page, el);
    else rightPageRefs.current.delete(page);
  }, []);

  const registerLeftBlockRef = useCallback((blockId: string, el: HTMLButtonElement | null) => {
    if (el) leftBlockRefs.current.set(blockId, el);
    else leftBlockRefs.current.delete(blockId);
  }, []);

  const registerRightBlockRef = useCallback((blockId: string, el: HTMLElement | null) => {
    if (el) rightBlockRefs.current.set(blockId, el);
    else rightBlockRefs.current.delete(blockId);
  }, []);

  const handleVisualsCropped = useCallback((crops: Record<string, string>) => {
    setVisualCrops((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [id, src] of Object.entries(crops)) {
        if (prev[id] !== src) {
          next[id] = src;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const scrollContainerToElement = useCallback((container: HTMLElement | null, target: HTMLElement | null, offset = 16) => {
    if (!container || !target) return;
    const top = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - offset;
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, []);

  const scrollBothToPage = useCallback(
    (page: number) => {
      scrollContainerToElement(leftScrollRef.current, leftPageRefs.current.get(page) ?? null, 12);
      scrollContainerToElement(rightScrollRef.current, rightPageRefs.current.get(page) ?? null, 12);
    },
    [scrollContainerToElement],
  );

  useEffect(() => {
    if (!jumpRequest) return;
    scrollBothToPage(jumpRequest.page);
  }, [jumpRequest, scrollBothToPage]);

  useEffect(() => {
    const root = rightScrollRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        const topEntry = visible[0];
        if (topEntry) {
          const page = Number(topEntry.target.getAttribute('data-structured-page'));
          if (page >= 1) onVisiblePageChange(page);
        }
      },
      { root, threshold: [0.1, 0.35] },
    );
    for (const el of rightPageRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [pdfDoc.numPages, onVisiblePageChange]);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);

  const handleSelectBlockFromRight = useCallback(
    (block: PageTextBlock) => {
      onSelectBlock(block);
      const target = leftBlockRefs.current.get(block.id) ?? leftPageRefs.current.get(block.pageNumber) ?? null;
      scrollContainerToElement(leftScrollRef.current, target, 48);
    },
    [onSelectBlock, scrollContainerToElement],
  );

  const handleSelectBlockFromPdf = useCallback(
    (block: PageTextBlock) => {
      onSelectBlock(block);
      const target = rightBlockRefs.current.get(block.id) ?? rightPageRefs.current.get(block.pageNumber) ?? null;
      scrollContainerToElement(rightScrollRef.current, target, 48);
    },
    [onSelectBlock, scrollContainerToElement],
  );

  const pagesMap = useMemo(() => {
    const map = new Map<number, PageTextData>();
    for (const page of pagesText) map.set(page.pageNumber, page);
    return map;
  }, [pagesText]);

  const buildPageStream = useCallback(
    (pageNumber: number, pageData: PageTextData | undefined): StreamItem[] => {
      const rawBlocks = [...(pageData?.blocks ?? [])].sort((a, b) => a.index - b.index);
      const visuals = [...(pageData?.visuals ?? [])].sort((a, b) => a.rect.y - b.rect.y);

      const filteredBlocks = rawBlocks.filter((block) => {
        const role = block.role ?? 'body';
        const entry = translationsByBlockId[block.id];
        const hasManual = Boolean(entry?.manualOverride);
        if (role === 'skip' || role === 'header_footer') return false;
        if (
          block.translatable !== true
          && refStart
          && (pageNumber > refStart.pageNumber || (pageNumber === refStart.pageNumber && block.index >= refStart.blockIndex))
          && !hasManual
        ) {
          return false;
        }
        if (role === 'author') {
          return pageNumber === 1 || hasManual;
        }
        if (role === 'formula' || role === 'table_cell' || role === 'figure_label' || role === 'reference') {
          return hasManual;
        }
        if (block.translatable === false) {
          return hasManual;
        }
        return block.text.trim().length > 0;
      });

      const blockIdSet = new Set(filteredBlocks.map((b) => b.id));
      const visualByCaptionId = new Map<string, PageVisualAnchor>();
      const orphanVisuals: PageVisualAnchor[] = [];

      for (const visual of visuals) {
        if (visual.captionBlockId && blockIdSet.has(visual.captionBlockId) && !visualByCaptionId.has(visual.captionBlockId)) {
          visualByCaptionId.set(visual.captionBlockId, visual);
        } else {
          orphanVisuals.push(visual);
        }
      }

      const items: StreamItem[] = [];
      let orphanIdx = 0;

      for (const block of filteredBlocks) {
        while (orphanIdx < orphanVisuals.length && orphanVisuals[orphanIdx].rect.y < block.rect.y) {
          items.push({ kind: 'visual', visual: orphanVisuals[orphanIdx] });
          orphanIdx++;
        }
        items.push({
          kind: 'block',
          block,
          pairedVisual: visualByCaptionId.get(block.id),
        });
      }

      while (orphanIdx < orphanVisuals.length) {
        items.push({ kind: 'visual', visual: orphanVisuals[orphanIdx] });
        orphanIdx++;
      }

      return items;
    },
    [translationsByBlockId, refStart],
  );

  const renderBlockContent = (
    block: PageTextBlock,
    pageTranslating: boolean,
    isPairedCaption = false,
  ): React.ReactNode => {
    const entry = translationsByBlockId[block.id];
    const role = block.role ?? 'body';
    const zhText = entry?.translation?.trim() || '';
    const original = block.text.trim();
    const isTranslating =
      entry?.status === 'translating'
      || entry?.status === 'queued'
      || (!zhText && pageTranslating && block.translatable !== false && entry?.status !== 'error');
    const isError = entry?.status === 'error';
    const isManualOverride = Boolean(entry?.manualOverride);
    const highlighted = hoveredId === block.id || activeBlockId === block.id;
    const isContinuation = Boolean(block.continuationOfBlockId);

    const commonInteractiveProps = {
      ref: (el: HTMLElement | null) => registerRightBlockRef(block.id, el),
      onMouseEnter: () => onHoverBlock(block.id),
      onMouseLeave: () => onHoverBlock(null),
      onClick: () => handleSelectBlockFromRight(block),
    };

    const highlightClasses = highlighted
      ? 'bg-[var(--ts-accent)]/[0.08] ring-1 ring-[var(--ts-accent)]/45'
      : 'hover:bg-ts-surface-elevated/60';

    const showEnAbove = density === 'en-zh' && Boolean(zhText) && zhText !== original && role !== 'author';

    const statusBar = (isManualOverride || isError) && (
      <span className="ml-2 inline-flex items-center gap-1 align-middle font-mono text-[10px] font-normal">
        {isManualOverride && (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--ts-accent)]/10 px-1.5 py-px text-[var(--ts-accent)]">
            <span>手动单译</span>
            {onRestoreProtectedBlock && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRestoreProtectedBlock(block);
                }}
                title="还原原文"
                className="ml-0.5 inline-flex items-center hover:opacity-75"
              >
                <Undo2 size={9} />
              </button>
            )}
          </span>
        )}
      </span>
    );

    const bodyText = isTranslating ? (
      <div className="space-y-1.5 py-1" aria-label="Translating block">
        <div className="h-3 w-full animate-pulse rounded bg-ts-hairline/70" />
        <div className="h-3 w-5/6 animate-pulse rounded bg-ts-hairline/60" />
      </div>
    ) : isError ? (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-50/75 px-3 py-2 text-xs text-rose-800 dark:bg-rose-950/35 dark:text-rose-200">
        <span className="min-w-0 flex-1 truncate">{entry?.error || '翻译失败'}</span>
        {onRetryBlock && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRetryBlock(block);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-rose-700 ring-1 ring-rose-300 hover:bg-rose-50"
          >
            <RotateCcw size={10} />
            <span>Retry</span>
          </button>
        )}
      </div>
    ) : (
      <>
        {showEnAbove && (
          <p className="mb-1.5 text-[12.5px] font-normal leading-relaxed text-ts-muted">
            {original}
          </p>
        )}
        <span>
          {zhText || original}
          {!zhText && block.translatable !== false && (
            <span className="ml-1.5 inline-flex items-center rounded bg-ts-surface-elevated px-1.5 py-px font-mono text-[9px] font-normal text-ts-muted align-middle">
              原文
            </span>
          )}
          {statusBar}
        </span>
      </>
    );

    if (role === 'title') {
      return (
        <h1
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'cursor-pointer rounded-lg px-2 py-1.5 text-2xl font-bold leading-snug tracking-tight text-ts-ink transition-colors sm:text-[26px]',
            highlightClasses,
          ].join(' ')}
        >
          {bodyText}
        </h1>
      );
    }

    if (role === 'heading1' || role === 'heading' || role === 'appendix_heading') {
      return (
        <h2
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'mt-6 cursor-pointer rounded-lg px-2 py-1 text-xl font-semibold leading-snug tracking-tight text-ts-ink transition-colors',
            highlightClasses,
          ].join(' ')}
        >
          {bodyText}
        </h2>
      );
    }

    if (role === 'heading2') {
      return (
        <h3
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'mt-5 cursor-pointer rounded-lg px-2 py-1 text-[17px] font-semibold leading-snug text-ts-ink transition-colors',
            highlightClasses,
          ].join(' ')}
        >
          {bodyText}
        </h3>
      );
    }

    if (role === 'heading3') {
      return (
        <h4
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'mt-4 cursor-pointer rounded-lg px-2 py-1 text-[15px] font-semibold leading-snug text-ts-ink transition-colors',
            highlightClasses,
          ].join(' ')}
        >
          {bodyText}
        </h4>
      );
    }

    if (role === 'author') {
      return (
        <div
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'mt-1.5 cursor-pointer rounded-lg px-2 py-1 text-xs leading-relaxed text-ts-muted transition-colors',
            highlightClasses,
          ].join(' ')}
        >
          <span>{zhText || original}</span>
          {!isManualOverride && onTranslateProtectedBlock && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTranslateProtectedBlock(block);
              }}
              className="ml-2 inline-flex items-center gap-0.5 rounded-full border border-ts-hairline/70 px-1.5 py-px font-mono text-[9px] text-ts-muted hover:text-[var(--ts-accent)]"
            >
              <Languages size={9} />
              <span>译</span>
            </button>
          )}
        </div>
      );
    }

    if (role === 'abstract') {
      return (
        <div
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'my-4 cursor-pointer rounded-xl border border-[var(--ts-accent)]/20 bg-[var(--ts-accent)]/[0.04] px-4 py-3.5 text-[14.5px] leading-[1.8] text-ts-ink transition-colors',
            highlighted ? 'ring-2 ring-[var(--ts-accent)]/50' : 'hover:border-[var(--ts-accent)]/35',
          ].join(' ')}
        >
          <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ts-accent)]">
            摘要 · Abstract
          </div>
          {bodyText}
        </div>
      );
    }

    if (role === 'footnote') {
      return (
        <aside
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'mt-2.5 cursor-pointer rounded-r-md border-l-2 border-ts-hairline py-1 pl-3 pr-2 text-xs leading-relaxed text-ts-muted transition-colors',
            highlightClasses,
          ].join(' ')}
        >
          {bodyText}
        </aside>
      );
    }

    if (role === 'caption') {
      return (
        <div
          key={block.id}
          {...commonInteractiveProps}
          className={[
            'cursor-pointer rounded-lg px-2 py-1 text-[13px] leading-relaxed text-ts-body transition-colors',
            isPairedCaption ? '' : 'my-3 border-l-2 border-[var(--ts-accent)]/35 pl-3',
            highlightClasses,
          ].join(' ')}
        >
          {bodyText}
        </div>
      );
    }

    return (
      <p
        key={block.id}
        {...commonInteractiveProps}
        className={[
          'cursor-pointer rounded-lg px-2 py-1 text-[15px] leading-[1.85] text-ts-ink transition-colors',
          isContinuation ? 'mt-1' : 'mt-3.5',
          highlightClasses,
        ].join(' ')}
      >
        {bodyText}
      </p>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Mobile pane toggle */}
      <div className="flex items-center justify-center border-b border-ts-hairline/60 px-3 py-2 lg:hidden">
        <div className="liquid-segment inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMobilePane('stream')}
            className={[
              'liquid-pill px-3 py-1 text-xs font-medium',
              mobilePane === 'stream' ? 'liquid-pill-active' : '',
            ].join(' ')}
          >
            结构化译文
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('pdf')}
            className={[
              'liquid-pill px-3 py-1 text-xs font-medium',
              mobilePane === 'pdf' ? 'liquid-pill-active' : '',
            ].join(' ')}
          >
            原文 PDF (p.{currentPage})
          </button>
        </div>
      </div>

      {/* Main split desktop layout */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(380px,46%)_1fr]">
        {/* Left pane: continuous original PDF reference with bidirectional highlight */}
        <div
          ref={leftScrollRef}
          className={[
            'min-h-0 overflow-y-auto border-r border-ts-hairline/65 bg-ts-surface-elevated/35 p-3 sm:p-4',
            mobilePane === 'pdf' ? 'block' : 'h-0 overflow-hidden p-0 lg:block lg:h-auto lg:overflow-y-auto lg:p-4',
          ].join(' ')}
        >
          <div className="mx-auto max-w-[640px] space-y-4">
            {Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1).map((pageNum) => (
              <PdfReferencePage
                key={pageNum}
                pdfDoc={pdfDoc}
                pageNumber={pageNum}
                pageData={pagesMap.get(pageNum)}
                hoveredId={hoveredId}
                activeBlockId={activeBlockId}
                onHoverBlock={onHoverBlock}
                onSelectBlockFromPdf={handleSelectBlockFromPdf}
                onVisualsCropped={handleVisualsCropped}
                registerLeftPageRef={registerLeftPageRef}
                registerLeftBlockRef={registerLeftBlockRef}
              />
            ))}
          </div>
        </div>

        {/* Right pane: native reflowable academic Chinese reading stream */}
        <div
          ref={rightScrollRef}
          style={{ fontFamily: UNIFORM_ZH_FONT }}
          className={[
            'min-h-0 overflow-y-auto bg-ts-surface px-4 py-5 sm:px-8 sm:py-6',
            mobilePane === 'stream' ? 'block' : 'hidden lg:block',
          ].join(' ')}
        >
          <article className="mx-auto max-w-[760px] pb-16">
            {Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1).map((pageNum) => {
              const pageData = pagesMap.get(pageNum);
              const streamItems = buildPageStream(pageNum, pageData);
              const pageTranslating =
                isTranslatingPage === pageNum || Boolean(activeTranslatingPages?.has(pageNum));
              const hasAnyTranslation = (pageData?.blocks ?? []).some((b) =>
                Boolean(translationsByBlockId[b.id]?.translation?.trim()),
              );

              if (streamItems.length === 0 && pageNum > 1) return null;

              return (
                <section
                  key={pageNum}
                  ref={(el) => registerRightPageRef(pageNum, el)}
                  data-structured-page={pageNum}
                  aria-label={`Structured translation page ${pageNum}`}
                  className={pageNum > 1 ? 'mt-8 border-t border-ts-hairline/60 pt-5' : ''}
                >
                  {/* Subtle page anchor & quick actions */}
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onVisiblePageChange(pageNum);
                        scrollContainerToElement(leftScrollRef.current, leftPageRefs.current.get(pageNum) ?? null, 12);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/60 px-2.5 py-0.5 font-mono text-[10px] font-medium text-ts-muted transition-colors hover:border-[var(--ts-accent)]/40 hover:text-[var(--ts-accent)]"
                    >
                      <span>p.{pageNum}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onJumpToPdfPage(pageNum)}
                        className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-mono text-[10px] text-ts-muted transition-colors hover:bg-ts-surface-elevated hover:text-ts-ink"
                      >
                        <span>PDF</span>
                        <ArrowUpRight size={10} />
                      </button>
                      <button
                        type="button"
                        disabled={!pageData || pageTranslating}
                        onClick={() => onTranslatePage(pageNum)}
                        className="inline-flex items-center gap-1 rounded-full border border-ts-hairline/75 px-2.5 py-0.5 text-[11px] font-medium text-ts-ink transition-colors hover:bg-ts-surface-elevated disabled:opacity-50"
                      >
                        {pageTranslating ? (
                          <Loader2 size={10} className="animate-spin" />
                        ) : (
                          <Languages size={10} className="text-[var(--ts-accent)]" />
                        )}
                        <span>{hasAnyTranslation ? `重译 p.${pageNum}` : `翻译 p.${pageNum}`}</span>
                      </button>
                    </div>
                  </div>

                  {streamItems.length === 0 ? (
                    <p className="py-4 text-xs text-ts-muted">本页暂无可提取正文。</p>
                  ) : (
                    streamItems.map((item) => {
                      if (item.kind === 'visual') {
                        return (
                          <VisualCard
                            key={`vis-${item.visual.id}`}
                            visual={item.visual}
                            cropSrc={visualCrops[item.visual.id]}
                            onOpenLightbox={setLightbox}
                          />
                        );
                      }

                      if (item.pairedVisual) {
                        const captionEntry = translationsByBlockId[item.block.id];
                        const captionText = captionEntry?.translation?.trim() || item.block.text.trim();
                        return (
                          <VisualCard
                            key={`fig-${item.pairedVisual.id}`}
                            visual={item.pairedVisual}
                            cropSrc={visualCrops[item.pairedVisual.id]}
                            captionNode={renderBlockContent(item.block, pageTranslating, true)}
                            captionText={captionText}
                            onOpenLightbox={setLightbox}
                          />
                        );
                      }

                      return renderBlockContent(item.block, pageTranslating, false);
                    })
                  )}
                </section>
              );
            })}
          </article>
        </div>
      </div>

      {/* Lightbox zoom modal */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.caption || visualKindLabel(lightbox.visual)}
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm sm:p-8"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90vh] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-white/15 bg-slate-950/95 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-2.5 text-white">
              <span className="font-mono text-xs font-medium text-slate-200">
                {visualKindLabel(lightbox.visual)} · p.{lightbox.visual.pageNumber}
              </span>
              <button
                type="button"
                aria-label="Close lightbox"
                onClick={() => setLightbox(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-white p-4">
              <img
                src={lightbox.src}
                alt={lightbox.caption || visualKindLabel(lightbox.visual)}
                className="max-h-[72vh] w-auto max-w-full object-contain"
              />
            </div>
            {lightbox.caption && (
              <div className="max-h-28 overflow-y-auto border-t border-white/10 px-4 py-3 text-xs leading-relaxed text-slate-200">
                {lightbox.caption}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
