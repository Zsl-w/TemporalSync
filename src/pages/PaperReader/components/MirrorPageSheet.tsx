import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Languages,
  Loader2,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import type { PdfDocumentProxy } from '../../../lib/pdfEngine';
import { sampleRectBackground, type SampledColors } from '../../../lib/canvasColorSampler';
import { AcademicText } from './AcademicText';
import type {
  BlockRole,
  BlockTranslationEntry,
  PageTextBlock,
  PageTextData,
  PageVisualAnchor,
} from '../types';

export const ACADEMIC_SERIF_ZH_FONT =
  '"Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", "SimSun", "Times New Roman", Georgia, serif';

export const ACADEMIC_HEADING_ZH_FONT =
  '"PingFang SC", "Noto Sans SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';

export const UNIFORM_ZH_FONT = ACADEMIC_SERIF_ZH_FONT;

const DEFAULT_SAMPLE: SampledColors = {
  bgColor: '#ffffff',
  textColor: '#141414',
  isDark: false,
};

const MIN_ADAPTIVE_SCALE = 0.62;
const MAX_ADAPTIVE_SCALE = 1.0;
const MIN_LINE_HEIGHT = 1.12;
const MAX_LINE_HEIGHT = 1.38;

const BOLD_ROLES = new Set<BlockRole>([
  'title',
  'heading',
  'heading1',
  'heading2',
  'heading3',
  'appendix_heading',
]);

function roleFontMultiplier(role: PageTextBlock['role']): number {
  switch (role) {
    case 'title':
      return 1.4;
    case 'heading1':
    case 'heading':
    case 'appendix_heading':
      return 1.2;
    case 'heading2':
      return 1.12;
    case 'heading3':
      return 1.06;
    case 'caption':
    case 'footnote':
    case 'glossary':
      return 0.88;
    case 'abstract':
    case 'body':
    default:
      return 1.0;
  }
}

function lineHeightForScale(scale: number): number {
  const ratio = (scale - MIN_ADAPTIVE_SCALE) / (MAX_ADAPTIVE_SCALE - MIN_ADAPTIVE_SCALE);
  const clamped = Math.min(1, Math.max(0, ratio));
  return Number((MIN_LINE_HEIGHT + clamped * (MAX_LINE_HEIGHT - MIN_LINE_HEIGHT)).toFixed(3));
}

function protectReasonLabel(reason: PageTextBlock['protectReason']): string {
  switch (reason) {
    case 'formula':
      return '公式已保护';
    case 'table':
      return '表格已保护';
    case 'figure_label':
      return '图注标签';
    case 'author':
      return '作者信息';
    case 'reference':
      return '参考文献';
    case 'metadata':
      return '元数据';
    default:
      return '原样保留';
  }
}

function alignmentClass(alignment: PageTextBlock['alignment'], role: BlockRole): string {
  if (alignment === 'center') return 'text-center';
  if (alignment === 'right') return 'text-right';
  if (alignment === 'justify') return 'text-justify';
  if (alignment === 'left') return 'text-left';
  return role === 'body' || role === 'abstract' ? 'text-justify' : 'text-left';
}

export interface MirrorCanvasProps {
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  shouldRender: boolean;
  onDimensions?: (dims: { width: number; height: number }) => void;
  onCanvasReady?: (canvas: HTMLCanvasElement) => void;
}

export const MirrorCanvas: React.FC<MirrorCanvasProps> = ({
  pdfDoc,
  pageNumber,
  shouldRender,
  onDimensions,
  onCanvasReady,
}) => {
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
      if (!cancelled && canvasRef.current) {
        onCanvasReady?.(canvasRef.current);
      }
    })().catch(() => {
      // Ignore canceled renders on rapid scrolling or unmount.
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, shouldRender, onDimensions, onCanvasReady]);

  return <canvas ref={canvasRef} className="block h-full w-full" />;
};

const EXPANDABLE_HEADING_ROLES = new Set<BlockRole>([
  'heading',
  'heading1',
  'heading2',
  'heading3',
  'appendix_heading',
]);

export function computeAvailableWidthByBlock(
  blocks: PageTextBlock[],
  visuals: PageVisualAnchor[],
): Map<string, { x: number; w: number }> {
  const map = new Map<string, { x: number; w: number }>();

  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    const role = cur.role ?? 'body';
    if (!EXPANDABLE_HEADING_ROLES.has(role) || cur.rect.w >= 0.32) {
      map.set(cur.id, { x: cur.rect.x, w: cur.rect.w });
      continue;
    }

    const curRight = cur.rect.x + cur.rect.w;
    const curBottom = cur.rect.y + cur.rect.h;
    const peers = blocks.filter((b) => {
      if (b.role === 'skip') return false;
      if (cur.columnIndex !== undefined && b.columnIndex !== undefined) {
        return b.columnIndex === cur.columnIndex;
      }
      return Math.abs(b.rect.x - cur.rect.x) <= 0.06 && b.rect.w <= 0.55;
    });

    const colMinLeft = peers.length
      ? Math.max(0.03, Math.min(cur.rect.x, ...peers.map((b) => b.rect.x)))
      : cur.rect.x;
    let maxRight = peers.length
      ? Math.min(0.96, Math.max(curRight, ...peers.map((b) => b.rect.x + b.rect.w)))
      : Math.min(0.96, curRight);
    let minLeft = colMinLeft;

    for (let j = 0; j < blocks.length; j++) {
      if (i === j) continue;
      const other = blocks[j];
      if (other.role === 'skip') continue;
      const vOverlap = Math.min(curBottom, other.rect.y + other.rect.h) - Math.max(cur.rect.y, other.rect.y);
      if (vOverlap <= 0.002) continue;
      if (other.rect.x >= curRight - 0.005) {
        maxRight = Math.min(maxRight, other.rect.x - 0.006);
      }
      if (other.rect.x + other.rect.w <= cur.rect.x + 0.005) {
        minLeft = Math.max(minLeft, other.rect.x + other.rect.w + 0.006);
      }
    }

    for (const visual of visuals) {
      const vOverlap = Math.min(curBottom, visual.rect.y + visual.rect.h) - Math.max(cur.rect.y, visual.rect.y);
      if (vOverlap <= 0.002) continue;
      if (visual.rect.x >= curRight - 0.005) {
        maxRight = Math.min(maxRight, visual.rect.x - 0.006);
      }
      if (visual.rect.x + visual.rect.w <= cur.rect.x + 0.005) {
        minLeft = Math.max(minLeft, visual.rect.x + visual.rect.w + 0.006);
      }
    }

    if (cur.alignment === 'center') {
      const cx = cur.rect.x + cur.rect.w / 2;
      const half = Math.max(cur.rect.w / 2, Math.min(cx - minLeft, maxRight - cx));
      const nextX = Math.max(minLeft, cx - half);
      const nextW = Math.min(maxRight - nextX, half * 2);
      map.set(cur.id, { x: nextX, w: Math.max(cur.rect.w, nextW) });
    } else {
      map.set(cur.id, { x: cur.rect.x, w: Math.max(cur.rect.w, maxRight - cur.rect.x) });
    }
  }

  return map;
}

export function computeCollisionFreeBounds(
  blocks: PageTextBlock[],
  visuals: PageVisualAnchor[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    let maxBottom = 0.97;

    for (let j = 0; j < blocks.length; j++) {
      if (i === j) continue;
      const other = blocks[j];
      if (other.role === 'skip') continue;
      if (other.rect.y <= cur.rect.y + 0.002) continue;
      const horizOverlap =
        Math.min(cur.rect.x + cur.rect.w, other.rect.x + other.rect.w) - Math.max(cur.rect.x, other.rect.x);
      if (horizOverlap > 0.015) {
        maxBottom = Math.min(maxBottom, other.rect.y);
      }
    }

    for (const visual of visuals) {
      if (visual.rect.y <= cur.rect.y + 0.002) continue;
      const horizOverlap =
        Math.min(cur.rect.x + cur.rect.w, visual.rect.x + visual.rect.w) - Math.max(cur.rect.x, visual.rect.x);
      if (horizOverlap > 0.015) {
        maxBottom = Math.min(maxBottom, visual.rect.y - 0.004);
      }
    }

    map.set(cur.id, Math.max(cur.rect.h, maxBottom - cur.rect.y));
  }
  return map;
}

interface AdaptiveTextOverlayProps {
  block: PageTextBlock;
  text: string;
  boxRect?: { x: number; w: number };
  baseFontSizePx: number;
  originalHeightPx: number;
  availableHeightPx: number;
  sheetWidth: number;
  sampled: SampledColors;
  isManualOverride: boolean;
  isHighlighted: boolean;
  onHoverBlock: (id: string | null) => void;
  onSelectBlock: (block: PageTextBlock) => void;
  onRestoreProtectedBlock?: (block: PageTextBlock) => void;
}

const AdaptiveTextOverlay: React.FC<AdaptiveTextOverlayProps> = ({
  block,
  text,
  boxRect,
  baseFontSizePx,
  originalHeightPx,
  availableHeightPx,
  sheetWidth,
  sampled,
  isManualOverride,
  isHighlighted,
  onHoverBlock,
  onSelectBlock,
  onRestoreProtectedBlock,
}) => {
  const role = block.role ?? 'body';
  const boxRef = useRef<HTMLDivElement>(null);
  const [fitState, setFitState] = useState<{ scale: number; overflowing: boolean }>({
    scale: 1,
    overflowing: false,
  });
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [hoveredSelf, setHoveredSelf] = useState(false);

  const isBold = BOLD_ROLES.has(role) || block.fontWeight === 'bold';
  const isItalic = block.fontStyle === 'italic';
  const isBodyLike = role === 'body' || role === 'abstract';

  // Binary search scale in [0.62, 1.0] synchronously before paint so zero clipping/flash.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || availableHeightPx <= 0 || baseFontSizePx <= 0) return;

    const testScale = (s: number): boolean => {
      el.style.fontSize = `${(baseFontSizePx * s).toFixed(2)}px`;
      el.style.lineHeight = String(lineHeightForScale(s));
      el.style.letterSpacing = s < 0.78 ? '-0.012em' : 'normal';
      return el.scrollHeight <= el.clientHeight + 1;
    };

    let bestScale = MIN_ADAPTIVE_SCALE;
    let isOverflowing = false;

    if (testScale(MAX_ADAPTIVE_SCALE)) {
      bestScale = MAX_ADAPTIVE_SCALE;
    } else if (!testScale(MIN_ADAPTIVE_SCALE)) {
      bestScale = MIN_ADAPTIVE_SCALE;
      isOverflowing = true;
    } else {
      let low = MIN_ADAPTIVE_SCALE;
      let high = MAX_ADAPTIVE_SCALE;
      for (let i = 0; i < 8; i++) {
        const mid = (low + high) / 2;
        if (testScale(mid)) {
          bestScale = mid;
          low = mid;
        } else {
          high = mid;
        }
      }
      // Apply settled scale immediately.
      testScale(bestScale);
    }

    setFitState((prev) => {
      if (Math.abs(prev.scale - bestScale) < 0.003 && prev.overflowing === isOverflowing) {
        return prev;
      }
      return { scale: bestScale, overflowing: isOverflowing };
    });
  }, [text, baseFontSizePx, availableHeightPx, sheetWidth, block.rect.w, block.rect.h]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [popoverOpen]);

  const showPopover = fitState.overflowing && (popoverOpen || hoveredSelf);
  const openAbove = block.rect.y > 0.55;
  const alignRight = block.rect.x + block.rect.w * 0.5 > 0.55;

  const appliedFontSize = Number((baseFontSizePx * fitState.scale).toFixed(2));
  const appliedLineHeight = lineHeightForScale(fitState.scale);

  const effectiveX = boxRect?.x ?? block.rect.x;
  const effectiveW = boxRect?.w ?? block.rect.w;

  return (
    <div
      style={{
        left: `${effectiveX * 100}%`,
        top: `${block.rect.y * 100}%`,
        width: `${effectiveW * 100}%`,
      }}
      className={['absolute', showPopover || isHighlighted ? 'z-20' : 'z-[2]'].join(' ')}
      onMouseEnter={() => {
        setHoveredSelf(true);
        onHoverBlock(block.id);
      }}
      onMouseLeave={() => {
        setHoveredSelf(false);
        setPopoverOpen(false);
        onHoverBlock(null);
      }}
    >
      <div
        ref={boxRef}
        role="button"
        tabIndex={0}
        data-mirror-body={isBodyLike ? 'true' : undefined}
        aria-label={`Translated paragraph ${block.index + 1} on page ${block.pageNumber}`}
        onClick={() => onSelectBlock(block)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectBlock(block);
          }
        }}
        style={{
          width: '100%',
          minHeight: `${Math.max(10, Math.min(Math.floor(availableHeightPx), Math.ceil(originalHeightPx)))}px`,
          height: 'auto',
          maxHeight: `${Math.max(10, Math.floor(availableHeightPx))}px`,
          backgroundColor: sampled.bgColor,
          color: sampled.textColor,
          fontFamily: BOLD_ROLES.has(role) ? ACADEMIC_HEADING_ZH_FONT : ACADEMIC_SERIF_ZH_FONT,
          fontSize: `${appliedFontSize}px`,
          lineHeight: appliedLineHeight,
          letterSpacing: fitState.scale < 0.78 ? '-0.012em' : 'normal',
        }}
        className={[
          'relative w-full cursor-pointer overflow-hidden rounded-[2px] px-[3px] transition-shadow',
          originalHeightPx < 28 ? 'py-0' : 'py-[1px]',
          alignmentClass(block.alignment, role),
          isBold ? 'font-semibold' : 'font-normal',
          isItalic ? 'italic' : '',
          isHighlighted
            ? 'ring-2 ring-[var(--ts-accent)]'
            : 'hover:ring-1 hover:ring-[var(--ts-accent)]/70',
        ].join(' ')}
      >
        <AcademicText text={text} />

        {isManualOverride && (
          <span
            className={[
              'pointer-events-auto absolute right-0.5 top-0.5 z-20 inline-flex items-center gap-0.5 rounded px-1 py-px font-sans text-[9px] font-medium leading-tight shadow-sm backdrop-blur-sm',
              sampled.isDark
                ? 'bg-slate-900/80 text-sky-200 ring-1 ring-sky-400/35'
                : 'bg-white/90 text-[var(--ts-accent)] ring-1 ring-[var(--ts-accent)]/25',
            ].join(' ')}
          >
            <span>已译</span>
            {onRestoreProtectedBlock && (hoveredSelf || isHighlighted) && (
              <button
                type="button"
                title="还原原文"
                aria-label="Restore original protected block"
                onClick={(e) => {
                  e.stopPropagation();
                  onRestoreProtectedBlock(block);
                }}
                className="ml-0.5 inline-flex items-center rounded p-px hover:bg-[var(--ts-accent)]/15"
              >
                <Undo2 size={9} />
              </button>
            )}
          </span>
        )}

        {fitState.overflowing && !(isManualOverride && originalHeightPx < 26 && availableHeightPx < 30) && (
          <button
            type="button"
            aria-label="Expand full translation"
            onClick={(e) => {
              e.stopPropagation();
              setPopoverOpen((cur) => !cur);
            }}
            className={[
              'absolute bottom-0.5 z-10 inline-flex items-center gap-0.5 rounded-full px-1.5 py-px font-sans text-[9px] font-medium leading-tight shadow-sm backdrop-blur-sm transition-colors',
              isManualOverride ? 'left-0.5' : 'right-0.5',
              sampled.isDark
                ? 'bg-slate-900/90 text-slate-100 ring-1 ring-white/25 hover:bg-slate-800'
                : 'bg-white/95 text-slate-700 ring-1 ring-slate-900/15 hover:text-[var(--ts-accent)]',
            ].join(' ')}
          >
            <span>⋯ 展开</span>
          </button>
        )}
      </div>

      {/* Floating full-text popover card for blocks that still overflow at 0.62x */}
      {showPopover && (
        <div
          role="dialog"
          aria-label="Full translation preview"
          onClick={(e) => e.stopPropagation()}
          style={{
            backgroundColor: sampled.isDark ? 'rgba(15, 23, 42, 0.96)' : 'rgba(255, 255, 255, 0.98)',
            color: sampled.textColor,
            fontFamily: UNIFORM_ZH_FONT,
            fontSize: `${Math.max(12, baseFontSizePx)}px`,
            lineHeight: 1.5,
            width: `min(${Math.max(260, Math.round(sheetWidth * 0.56))}px, ${Math.max(220, Math.round(sheetWidth - 20))}px)`,
          }}
          className={[
            'absolute z-30 max-h-[300px] overflow-y-auto rounded-xl border border-ts-hairline/80 p-3 text-left font-normal shadow-xl backdrop-blur-md',
            openAbove ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
            alignRight ? 'right-0' : 'left-0',
          ].join(' ')}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-ts-hairline/50 pb-1 font-mono text-[10px] text-ts-muted">
            <span>p.{block.pageNumber} ¶{block.index + 1} · 完整译文</span>
            {popoverOpen && (
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setPopoverOpen(false)}
                className="rounded p-0.5 hover:bg-ts-surface-elevated hover:text-ts-ink"
              >
                <X size={11} />
              </button>
            )}
          </div>
          <p className="whitespace-pre-wrap break-words">{text}</p>
        </div>
      )}
    </div>
  );
};

export interface MirrorPageSheetProps {
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  pageData?: PageTextData;
  docMedianBodyFont: number;
  translationsByBlockId: Record<string, BlockTranslationEntry>;
  isTranslatingPage: boolean;
  refStart?: { pageNumber: number; blockIndex: number } | null;
  hoveredId: string | null;
  activeBlockId: string | null;
  onHoverBlock: (id: string | null) => void;
  onSelectBlock: (block: PageTextBlock) => void;
  onTranslatePage: (pageNumber: number) => void;
  onRetryBlock?: (block: PageTextBlock) => void;
  onTranslateProtectedBlock?: (block: PageTextBlock) => void;
  onRestoreProtectedBlock?: (block: PageTextBlock) => void;
  onJumpToPdfPage: (pageNumber: number) => void;
  registerPageRef: (page: number, el: HTMLDivElement | null) => void;
  translatedOnly?: boolean;
}

export const MirrorPageSheet: React.FC<MirrorPageSheetProps> = ({
  pdfDoc,
  pageNumber,
  pageData,
  docMedianBodyFont,
  translationsByBlockId,
  isTranslatingPage,
  refStart,
  hoveredId,
  activeBlockId,
  onHoverBlock,
  onSelectBlock,
  onTranslatePage,
  onRetryBlock,
  onTranslateProtectedBlock,
  onRestoreProtectedBlock,
  onJumpToPdfPage,
  registerPageRef,
  translatedOnly = false,
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const rightSheetRef = useRef<HTMLDivElement>(null);
  const renderedCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [shouldRender, setShouldRender] = useState(pageNumber <= 2);
  const [pageRatio, setPageRatio] = useState<{ width: number; height: number }>({ width: 612, height: 792 });
  const [sheetSize, setSheetSize] = useState<{ width: number; height: number }>({ width: 560, height: 720 });
  const [sampledColors, setSampledColors] = useState<Record<string, SampledColors>>({});
  const [canvasTick, setCanvasTick] = useState(0);

  const blocks = useMemo<PageTextBlock[]>(() => pageData?.blocks ?? [], [pageData?.blocks]);
  const visuals = useMemo(() => pageData?.visuals ?? [], [pageData?.visuals]);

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
    const updateSize = () => {
      if (sheet.clientWidth > 0 && sheet.clientHeight > 0) {
        setSheetSize({ width: sheet.clientWidth, height: sheet.clientHeight });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(sheet);
    return () => ro.disconnect();
  }, [pageRatio]);

  const handleRightCanvasReady = useCallback((canvas: HTMLCanvasElement) => {
    renderedCanvasRef.current = canvas;
    setCanvasTick((n) => n + 1);
  }, []);

  // Sample outer-edge background color for every block once the right PDF canvas renders.
  useEffect(() => {
    const canvas = renderedCanvasRef.current;
    if (!canvas || canvasTick === 0 || blocks.length === 0) return;

    const nextColors: Record<string, SampledColors> = {};
    for (const block of blocks) {
      if (block.role === 'skip') continue;
      nextColors[block.id] = sampleRectBackground(canvas, block.rect);
    }
    setSampledColors(nextColors);
  }, [canvasTick, blocks]);

  const pageHasTranslatable = useMemo(
    () => blocks.some((b) => b.role !== 'skip' && b.role !== 'header_footer' && b.translatable === true),
    [blocks],
  );

  const pageHasReferences = useMemo(
    () => blocks.some((b) => b.role === 'reference'),
    [blocks],
  );

  const isReferencesOnly = !pageHasTranslatable && (
    pageHasReferences
    || Boolean(refStart && (pageNumber > refStart.pageNumber || (pageNumber === refStart.pageNumber && refStart.blockIndex === 0)))
  );

  const isBlockInRefStart = useCallback(
    (block: PageTextBlock): boolean => {
      if (block.translatable === true) return false;
      if (block.translatable === false) {
        return block.protectReason === 'reference' || block.role === 'reference';
      }
      return Boolean(
        refStart
        && (pageNumber > refStart.pageNumber || (pageNumber === refStart.pageNumber && block.index >= refStart.blockIndex)),
      );
    },
    [pageNumber, refStart],
  );

  const isBlockProtected = useCallback(
    (block: PageTextBlock, entry: BlockTranslationEntry | undefined): boolean => {
      if (entry?.manualOverride) return false;
      return block.translatable === false || isBlockInRefStart(block);
    },
    [isBlockInRefStart],
  );

  const visibleBlocks = useMemo(
    () =>
      blocks.filter((b) => {
        if (b.role === 'skip') return false;
        const entry = translationsByBlockId[b.id];
        if (b.role === 'header_footer' && !entry?.manualOverride) return false;
        return true;
      }),
    [blocks, translationsByBlockId],
  );

  const hasAnyTranslated = useMemo(
    () => visibleBlocks.some((b) => Boolean(translationsByBlockId[b.id]?.translation?.trim())),
    [visibleBlocks, translationsByBlockId],
  );

  const bodyPx = useMemo(
    () => Number((sheetSize.height * docMedianBodyFont * 0.95).toFixed(2)),
    [sheetSize.height, docMedianBodyFont],
  );

  // Collision-free vertical bounds: clamp downward expansion against lower blocks AND visual anchors.
  const availableHeightByBlock = useMemo(
    () => computeCollisionFreeBounds(blocks, visuals),
    [blocks, visuals],
  );

  const availableWidthByBlock = useMemo(
    () => computeAvailableWidthByBlock(blocks, visuals),
    [blocks, visuals],
  );

  const translatableBlocks = useMemo(
    () => visibleBlocks.filter((b) => !isBlockProtected(b, translationsByBlockId[b.id])),
    [visibleBlocks, isBlockProtected, translationsByBlockId],
  );
  const translatableCount = translatableBlocks.length;

  const translatedDoneCount = useMemo(
    () =>
      translatableBlocks.filter((b) => {
        const e = translationsByBlockId[b.id];
        return e?.status === 'done' && Boolean(e.translation?.trim());
      }).length,
    [translatableBlocks, translationsByBlockId],
  );

  const failedCount = useMemo(
    () => translatableBlocks.filter((b) => translationsByBlockId[b.id]?.status === 'error').length,
    [translatableBlocks, translationsByBlockId],
  );

  const pageHasError = failedCount > 0;

  return (
    <section
      ref={rowRef}
      data-bilingual-page={pageNumber}
      aria-label={`Bilingual page ${pageNumber}`}
      className="group relative mx-auto w-full"
    >
      {/* Subtle floating Bohrium-style page pill on hover (stays visible while translating or on error) */}
      <div
        className={[
          'absolute right-2.5 top-2.5 z-20 flex items-center gap-1 rounded-full border border-slate-200/80 bg-white/92 px-1.5 py-1 shadow-sm backdrop-blur-md transition-opacity dark:border-white/10 dark:bg-slate-900/88',
          isTranslatingPage || pageHasError
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
        ].join(' ')}
      >
        <span className="px-1.5 font-mono text-[10px] font-semibold text-ts-muted">p.{pageNumber}</span>
        {(translatedDoneCount > 0 || failedCount > 0) && translatableCount > 0 && (
          <span
            className={[
              'rounded-full px-1.5 py-0.5 font-mono text-[9px] font-semibold',
              failedCount > 0
                ? 'bg-rose-500/12 text-rose-600 dark:text-rose-300'
                : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
            ].join(' ')}
          >
            {failedCount > 0
              ? `${translatedDoneCount}/${translatableCount} · ${failedCount}失败`
              : `${translatedDoneCount}/${translatableCount}`}
          </span>
        )}
        <button
          type="button"
          title="Open single PDF page"
          onClick={() => onJumpToPdfPage(pageNumber)}
          className="inline-flex h-6 items-center gap-0.5 rounded-full px-2 text-[10px] text-ts-muted transition-colors hover:bg-slate-100 hover:text-ts-ink dark:hover:bg-white/10"
        >
          <span>PDF</span>
          <ArrowUpRight size={10} />
        </button>
        {isReferencesOnly ? (
          <span className="inline-flex h-6 items-center rounded-full px-2 font-mono text-[10px] text-ts-muted">
            References (skipped)
          </span>
        ) : (
          <button
            type="button"
            disabled={!pageData || translatableCount === 0 || isTranslatingPage}
            onClick={() => onTranslatePage(pageNumber)}
            className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-[10px] font-medium text-ts-ink transition-colors hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-white/10"
          >
            {isTranslatingPage ? (
              <Loader2 size={10} className="animate-spin" />
            ) : (
              <Languages size={10} className="text-[var(--ts-accent)]" />
            )}
            <span>{hasAnyTranslated ? `重译 p.${pageNumber}` : `翻译 p.${pageNumber}`}</span>
          </button>
        )}
      </div>

      {/* Side-by-side 1:1 layout-preserving sheets (or centered translated-only sheet) */}
      <div className={translatedOnly ? 'mx-auto grid w-full grid-cols-1' : 'grid grid-cols-1 gap-5 xl:grid-cols-2'}>
        {/* Left: Original PDF Sheet */}
        {!translatedOnly && (
        <div
          className="relative w-full overflow-hidden rounded-lg border border-black/[0.06] bg-white shadow-[0_2px_12px_rgba(15,23,42,0.06)]"
          style={{ aspectRatio: `${pageRatio.width} / ${pageRatio.height}` }}
        >
          <MirrorCanvas
            pdfDoc={pdfDoc}
            pageNumber={pageNumber}
            shouldRender={shouldRender}
            onDimensions={setPageRatio}
          />
          <div className="absolute inset-0 z-[2]">
            {visibleBlocks.map((block) => {
              const entry = translationsByBlockId[block.id];
              const isProtected = isBlockProtected(block, entry);
              const highlighted = hoveredId === block.id || activeBlockId === block.id;
              return (
                <button
                  key={block.id}
                  type="button"
                  aria-label={`Original block ${block.index + 1} on page ${pageNumber}`}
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
                      ? isProtected
                        ? 'bg-[var(--ts-accent-2)]/12 ring-1 ring-dashed ring-[var(--ts-accent-2)]'
                        : 'bg-[var(--ts-accent)]/15 ring-2 ring-[var(--ts-accent)]'
                      : 'hover:bg-[var(--ts-accent)]/10',
                  ].join(' ')}
                />
              );
            })}
          </div>
        </div>
        )}

        {/* Right: 1:1 High-Fidelity Translated Mirror Sheet */}
        <div
          ref={rightSheetRef}
          className="relative w-full rounded-lg border border-black/[0.06] bg-white shadow-[0_2px_12px_rgba(15,23,42,0.06)]"
          style={{ aspectRatio: `${pageRatio.width} / ${pageRatio.height}` }}
        >
          {/* Inner clipped PDF canvas preserves figures, tables, formulas, headers & rounded corners */}
          <div className="h-full w-full overflow-hidden rounded-xl">
            <MirrorCanvas
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              shouldRender={shouldRender}
              onDimensions={setPageRatio}
              onCanvasReady={handleRightCanvasReady}
            />
          </div>

          <div className="absolute inset-0 z-[2]">
            {visibleBlocks.map((block) => {
              // STRICT blockId lookup — NO array index fallback
              const entry = translationsByBlockId[block.id];
              const isProtected = isBlockProtected(block, entry);
              const isManualOverride = Boolean(entry?.manualOverride);
              const zhText = entry?.translation?.trim() || '';
              const highlighted = hoveredId === block.id || activeBlockId === block.id;
              const isQueuedOrTranslating =
                entry?.status === 'translating'
                || entry?.status === 'queued'
                || (!zhText && !isProtected && isTranslatingPage && entry?.status !== 'error');
              const isError = entry?.status === 'error';

              const sampled = sampledColors[block.id] ?? DEFAULT_SAMPLE;
              const availableH = availableHeightByBlock.get(block.id) ?? block.rect.h;
              const roleBasePx = bodyPx * roleFontMultiplier(block.role);
              const scaledRolePx =
                block.role === 'title' && block.fontSize > 0
                  ? Math.max(bodyPx * 1.4, Math.min(bodyPx * 2.0, sheetSize.height * block.fontSize * 0.88))
                  : (block.role === 'footnote' || block.role === 'caption') && block.fontSize > 0
                    ? Math.min(roleBasePx, sheetSize.height * block.fontSize * 1.04)
                    : roleBasePx;
              const baseFontSizePx = Number(scaledRolePx.toFixed(2));
              const availableHeightPx = availableH * sheetSize.height;

              if (zhText && !isQueuedOrTranslating && !isError) {
                return (
                  <React.Fragment key={block.id}>
                    {block.lineRects && block.lineRects.length > 0 && (
                      <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">
                        {block.lineRects.map((lr, lrIdx) => {
                          const maxBot = block.rect.y + block.rect.h;
                          const clampedTop = Math.max(block.rect.y, lr.y);
                          const clampedBot = Math.min(maxBot, lr.y + lr.h);
                          const clampedH = Math.max(0.002, clampedBot - clampedTop);
                          return (
                            <div
                              key={`${block.id}-lr-${lrIdx}`}
                              style={{
                                left: `${lr.x * 100}%`,
                                top: `${clampedTop * 100}%`,
                                width: `${lr.w * 100}%`,
                                height: `${clampedH * 100}%`,
                                backgroundColor: sampled.bgColor,
                              }}
                              className="absolute"
                            />
                          );
                        })}
                      </div>
                    )}
                    <AdaptiveTextOverlay
                      block={block}
                      text={zhText}
                      boxRect={availableWidthByBlock.get(block.id)}
                      baseFontSizePx={baseFontSizePx}
                      originalHeightPx={block.rect.h * sheetSize.height}
                      availableHeightPx={availableHeightPx}
                      sheetWidth={sheetSize.width}
                      sampled={sampled}
                      isManualOverride={isManualOverride}
                      isHighlighted={highlighted}
                      onHoverBlock={onHoverBlock}
                      onSelectBlock={onSelectBlock}
                      onRestoreProtectedBlock={onRestoreProtectedBlock}
                    />
                  </React.Fragment>
                );
              }

              if (isQueuedOrTranslating) {
                return (
                  <div
                    key={block.id}
                    aria-label={`Translating block ${block.index + 1} on page ${pageNumber}`}
                    style={{
                      left: `${block.rect.x * 100}%`,
                      top: `${block.rect.y * 100}%`,
                      width: `${block.rect.w * 100}%`,
                      height: `${block.rect.h * 100}%`,
                    }}
                    className="pointer-events-none absolute z-[3] animate-pulse rounded-[3px] border border-[var(--ts-accent)]/20 bg-white/60 backdrop-blur-[1.5px]"
                  />
                );
              }

              if (isError) {
                return (
                  <div
                    key={block.id}
                    role="button"
                    tabIndex={0}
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
                    }}
                    className={[
                      'absolute z-[4] flex cursor-pointer items-center justify-center rounded-[3px] border border-rose-500/55 bg-rose-50/85 px-1.5 py-0.5 backdrop-blur-[1px] transition-shadow',
                      highlighted ? 'ring-2 ring-rose-500/60' : '',
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRetryBlock?.(block);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 font-sans text-[10px] font-medium text-rose-700 shadow-sm ring-1 ring-rose-300 hover:bg-rose-50"
                    >
                      <RotateCcw size={10} />
                      <span>Retry</span>
                    </button>
                  </div>
                );
              }

              if (isProtected) {
                const reasonText = protectReasonLabel(block.protectReason ?? (isBlockInRefStart(block) ? 'reference' : undefined));
                return (
                  <button
                    key={block.id}
                    type="button"
                    aria-label={`Protected block ${block.index + 1} (${reasonText}). Click to translate.`}
                    onMouseEnter={() => onHoverBlock(block.id)}
                    onMouseLeave={() => onHoverBlock(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onTranslateProtectedBlock) {
                        onTranslateProtectedBlock(block);
                      } else {
                        onSelectBlock(block);
                      }
                    }}
                    style={{
                      left: `${block.rect.x * 100}%`,
                      top: `${block.rect.y * 100}%`,
                      width: `${block.rect.w * 100}%`,
                      height: `${block.rect.h * 100}%`,
                    }}
                    className={[
                      'group absolute rounded-[3px] bg-transparent transition-colors focus-visible:outline-none',
                      highlighted
                        ? 'z-[5] border border-dashed border-[var(--ts-accent)]/75 bg-[var(--ts-accent)]/[0.06]'
                        : 'hover:z-[5] hover:border hover:border-dashed hover:border-[var(--ts-accent)]/70 hover:bg-[var(--ts-accent)]/[0.05]',
                    ].join(' ')}
                  >
                    <span
                      className={[
                        'pointer-events-none absolute -top-5 left-0 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-slate-900/90 px-2 py-0.5 font-sans text-[9px] font-medium text-white shadow-sm transition-opacity',
                        highlighted ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                      ].join(' ')}
                    >
                      <Languages size={9} />
                      <span>点击单译</span>
                      <span className="text-slate-300">· {reasonText}</span>
                    </span>
                  </button>
                );
              }

              // Untranslated translatable block: transparent until hovered/selected.
              return (
                <button
                  key={block.id}
                  type="button"
                  aria-label={`Untranslated block ${block.index + 1} on page ${pageNumber}`}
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
                    'absolute rounded-[3px] bg-transparent transition-colors focus-visible:outline-none',
                    highlighted
                      ? 'z-[4] ring-2 ring-[var(--ts-accent)]'
                      : 'hover:bg-[var(--ts-accent)]/10 hover:ring-1 hover:ring-dashed hover:ring-[var(--ts-accent)]',
                  ].join(' ')}
                />
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
