import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  ChevronsUpDown,
  Columns2,
  Download,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
} from 'lucide-react';
import { pdfjsLib, type PdfDocumentProxy } from '../../../lib/pdfEngine';
import type { HiFiJobStatus, HiFiTranslateScope } from '../../../services/hifiService';
import type { PaperGlossary } from '../types';

type HiFiPaneMode = 'dual' | 'zh' | 'en';
type HiFiZoom = 'fit' | '100' | '125' | '150';

interface HiFiBilingualViewProps {
  originalPdfDoc: PdfDocumentProxy;
  translatedPdfDoc: PdfDocumentProxy | null;
  translatedPdfBlob: Blob | null;
  paperTitle: string;
  currentPage: number;
  jumpRequest: { page: number; nonce: number } | null;
  glossary?: PaperGlossary;
  glossaryChangedSinceBuild: boolean;
  scope: HiFiTranslateScope;
  builtScope?: HiFiTranslateScope;
  jobProgress: HiFiJobStatus | null;
  isTranslating: boolean;
  error: string | null;
  onVisiblePageChange: (page: number) => void;
  onChangeScope: (scope: HiFiTranslateScope) => void;
  onStartTranslate: (force: boolean) => void;
  onCancelTranslate: () => void;
  onOpenGlossary: () => void;
  onJumpToPdfPage: (pageNumber: number) => void;
}

const ZOOM_MULTIPLIER: Record<HiFiZoom, number> = {
  fit: 1,
  '100': 1,
  '125': 1.25,
  '150': 1.5,
};

function sanitizeDownloadName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const short = cleaned.slice(0, 80) || 'paper';
  return `${short}-zh-hifi.pdf`;
}

const HiFiPdfPageCanvas: React.FC<{
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  slotWidth: number;
  label: string;
}> = ({ pdfDoc, pageNumber, slotWidth, label }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 2);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>(() => {
    const w = Math.max(220, Math.floor(slotWidth));
    return { width: w, height: Math.round(w * (792 / 612)) };
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setShouldRender(entry.isIntersecting);
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!shouldRender) {
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
        canvasRef.current.style.width = '';
        canvasRef.current.style.height = '';
      }
      if (textLayerRef.current) {
        textLayerRef.current.innerHTML = '';
      }
      return;
    }

    let cancelled = false;
    let renderTask: ReturnType<Awaited<ReturnType<PdfDocumentProxy['getPage']>>['render']> | null = null;
    let textLayerInstance: pdfjsLib.TextLayer | null = null;

    (async () => {
      if (pageNumber < 1 || pageNumber > pdfDoc.numPages) return;
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled || !canvasRef.current || !textLayerRef.current) return;

      const baseViewport = page.getViewport({ scale: 1 });
      const rawScale = Math.max(220, slotWidth) / Math.max(1, baseViewport.width);
      const scale = Math.min(3, Math.max(0.35, rawScale));
      const viewport = page.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.floor(viewport.width);
      const height = Math.floor(viewport.height);
      setDimensions({ width, height });

      const canvas = canvasRef.current;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({ canvasContext: ctx, canvas, viewport });
      await renderTask.promise;
      if (cancelled || !textLayerRef.current) return;

      const textLayerEl = textLayerRef.current;
      textLayerEl.innerHTML = '';
      textLayerEl.style.setProperty('--total-scale-factor', String(viewport.scale));

      const textContent = await page.getTextContent();
      if (cancelled) return;
      textLayerInstance = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: textLayerEl,
        viewport,
      });
      await textLayerInstance.render();
    })().catch(() => {
      // Ignore canceled render tasks when zooming or scrolling quickly.
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayerInstance?.cancel();
    };
  }, [pdfDoc, pageNumber, slotWidth, shouldRender]);

  return (
    <div
      ref={containerRef}
      className="relative mx-auto overflow-hidden rounded-xl bg-white shadow-md ring-1 ring-ts-hairline/75"
      style={{ width: `${dimensions.width}px`, height: `${dimensions.height}px` }}
    >
      <canvas ref={canvasRef} className="block" />
      <div ref={textLayerRef} className="textLayer ts-pdf-text-layer z-[2]" />
      <span className="pointer-events-none absolute bottom-2 right-2.5 z-[3] rounded-full bg-black/45 px-2 py-0.5 font-mono text-[10px] text-white">
        {label}
      </span>
    </div>
  );
};

export const HiFiBilingualView: React.FC<HiFiBilingualViewProps> = ({
  originalPdfDoc,
  translatedPdfDoc,
  translatedPdfBlob,
  paperTitle,
  currentPage,
  jumpRequest,
  glossary,
  glossaryChangedSinceBuild,
  scope,
  builtScope,
  jobProgress,
  isTranslating,
  error,
  onVisiblePageChange,
  onChangeScope,
  onStartTranslate,
  onCancelTranslate,
  onOpenGlossary,
  onJumpToPdfPage,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRowRefs = useRef(new Map<number, HTMLDivElement>());
  const suppressObserverUntilRef = useRef(0);
  const [paneMode, setPaneMode] = useState<HiFiPaneMode>(() => (
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'zh' : 'dual'
  ));
  const [zoom, setZoom] = useState<HiFiZoom>('fit');
  const [containerWidth, setContainerWidth] = useState<number>(() => (
    typeof window !== 'undefined' ? Math.max(320, window.innerWidth - 64) : 1200
  ));
  const [isNarrow, setIsNarrow] = useState<boolean>(() => (
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  ));

  const registerRowRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageRowRefs.current.set(page, el);
    else pageRowRefs.current.delete(page);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      setContainerWidth(Math.max(260, el.clientWidth));
      setIsNarrow(window.innerWidth < 768);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  const scrollToPage = useCallback((page: number) => {
    const root = scrollRef.current;
    const target = pageRowRefs.current.get(page);
    if (!root || !target) return;
    suppressObserverUntilRef.current = Date.now() + 600;
    const performScroll = () => {
      const nextTop = target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 12;
      root.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' });
    };
    performScroll();
    window.requestAnimationFrame(performScroll);
  }, []);

  useEffect(() => {
    if (!jumpRequest || !translatedPdfDoc) return;
    scrollToPage(jumpRequest.page);
  }, [jumpRequest, scrollToPage, translatedPdfDoc]);

  useEffect(() => {
    if (!translatedPdfDoc) return;
    const root = scrollRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < suppressObserverUntilRef.current) return;
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        const topEntry = visible[0];
        if (topEntry) {
          const page = Number(topEntry.target.getAttribute('data-hifi-page'));
          if (page >= 1) onVisiblePageChange(page);
        }
      },
      { root, threshold: [0.15, 0.45] },
    );
    for (const el of pageRowRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [originalPdfDoc.numPages, translatedPdfDoc, paneMode, onVisiblePageChange]);

  const termCount = glossary?.terms.length ?? 0;
  const progressPct = Math.round(jobProgress?.progress ?? 0);
  const scopeChangedSinceBuild = Boolean(translatedPdfDoc && builtScope && builtScope !== scope);
  const needsRebuild = scopeChangedSinceBuild || glossaryChangedSinceBuild;
  const rebuildLabel = scopeChangedSinceBuild
    ? '范围已切换 · 重新翻译'
    : glossaryChangedSinceBuild
      ? '术语已更新 · 重新翻译'
      : '重新翻译';

  const slotWidth = useMemo(() => {
    const horizontalPadding = isNarrow ? 24 : 40;
    const usable = Math.max(240, containerWidth - horizontalPadding);
    const mult = ZOOM_MULTIPLIER[zoom];
    if (paneMode === 'dual' && !isNarrow) {
      const base = Math.max(260, Math.floor((usable - 16) / 2));
      return zoom === 'fit' ? Math.min(760, base) : Math.floor(Math.min(720, base) * mult);
    }
    const base = zoom === 'fit' ? Math.min(860, usable) : Math.min(820, usable);
    return Math.floor(base * mult);
  }, [containerWidth, isNarrow, paneMode, zoom]);

  const handleDownloadPdf = useCallback(() => {
    if (!translatedPdfBlob) return;
    const url = URL.createObjectURL(translatedPdfBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = sanitizeDownloadName(paperTitle);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [translatedPdfBlob, paperTitle]);

  const pageNumbers = useMemo(
    () => Array.from({ length: originalPdfDoc.numPages }, (_, i) => i + 1),
    [originalPdfDoc.numPages],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-ts-hairline/65 bg-ts-surface-elevated/35">
      {/* Top sticky control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ts-hairline/70 bg-ts-surface/75 px-3 py-2 backdrop-blur-md">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="relative inline-flex items-center">
            <select
              aria-label="跳转页码"
              value={currentPage}
              onChange={(e) => {
                const targetPage = Number(e.target.value);
                onVisiblePageChange(targetPage);
                if (translatedPdfDoc) scrollToPage(targetPage);
              }}
              className="h-8 cursor-pointer appearance-none rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 pl-3 pr-7 font-mono text-xs text-ts-ink"
            >
              {pageNumbers.map((num) => (
                <option key={num} value={num}>
                  p.{num} / {originalPdfDoc.numPages}
                </option>
              ))}
            </select>
            <ChevronsUpDown size={11} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
          </div>

          <div className="relative inline-flex items-center">
            <select
              aria-label="缩放比例"
              value={zoom}
              onChange={(e) => setZoom(e.target.value as HiFiZoom)}
              className="h-8 cursor-pointer appearance-none rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 pl-3 pr-7 text-xs text-ts-ink"
            >
              <option value="fit">适应宽度</option>
              <option value="100">100%</option>
              <option value="125">125%</option>
              <option value="150">150%</option>
            </select>
            <ChevronsUpDown size={11} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
          </div>

          <div
            className="liquid-segment inline-flex items-center gap-0.5 rounded-full p-0.5"
            role="tablist"
            aria-label="Hi-Fi pane mode"
          >
            {([
              { id: 'dual', label: '对照' },
              { id: 'zh', label: '仅译文' },
              { id: 'en', label: '仅原文' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={paneMode === item.id}
                onClick={() => setPaneMode(item.id)}
                className={`liquid-pill min-h-7 rounded-full px-2.5 text-[11px] font-medium whitespace-nowrap ${
                  paneMode === item.id ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenGlossary}
            className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ts-ink whitespace-nowrap"
          >
            <BookMarked size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
            <span>术语表 ({termCount})</span>
          </button>

          {translatedPdfBlob && (
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full border border-ts-hairline/75 px-2.5 text-[11px] font-medium text-ts-ink whitespace-nowrap"
            >
              <Download size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
              <span>下载译文 PDF</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onJumpToPdfPage(currentPage)}
            className="liquid-pill hidden h-8 items-center gap-1 rounded-full px-2.5 text-xs text-ts-muted hover:text-ts-ink whitespace-nowrap md:inline-flex"
          >
            <span>查看原文</span>
            <ArrowUpRight size={12} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative inline-flex items-center">
            <select
              aria-label="翻译范围"
              value={scope}
              disabled={isTranslating}
              onChange={(e) => onChangeScope(e.target.value === 'full' ? 'full' : 'body')}
              className="h-8 cursor-pointer appearance-none rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 pl-3 pr-7 text-[11px] font-medium text-ts-ink disabled:opacity-60"
            >
              <option value="body">仅标题与正文</option>
              <option value="full">全文翻译</option>
            </select>
            <ChevronsUpDown size={11} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
          </div>

          {isTranslating ? (
            <button
              type="button"
              onClick={onCancelTranslate}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap"
            >
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              <span>取消 ({progressPct}%)</span>
              <Square size={10} className="fill-current" aria-hidden="true" />
            </button>
          ) : translatedPdfDoc ? (
            <button
              type="button"
              onClick={() => onStartTranslate(true)}
              title={scopeChangedSinceBuild ? '翻译范围已切换，点击重新生成译文 PDF' : glossaryChangedSinceBuild ? '术语表已更新，点击重新生成译文 PDF' : '强制重新翻译生成 PDF'}
              className={`liquid-pill inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap ${
                needsRebuild
                  ? 'border-[var(--ts-accent)]/55 bg-[var(--ts-accent)]/12 text-[var(--ts-accent)]'
                  : 'border-ts-hairline/75 text-ts-ink'
              }`}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>{rebuildLabel}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onStartTranslate(false)}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap"
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>开始双语精译</span>
            </button>
          )}
        </div>
      </div>

      {/* Progress strip */}
      {isTranslating && (
        <div className="border-b border-ts-hairline/60 bg-ts-surface/65 px-3 py-1.5">
          <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[11px] text-ts-muted">
            <span className="truncate">{jobProgress?.stage || '正在准备翻译任务…'}</span>
            <span>{progressPct}%</span>
          </div>
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-ts-hairline/40"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full bg-[var(--ts-accent)] transition-all duration-300"
              style={{ width: `${Math.max(2, progressPct)}%` }}
            />
          </div>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div
          role="alert"
          className="mx-3 mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/8 px-3 py-2 text-xs text-ts-ink"
        >
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => onStartTranslate(false)}
            className="liquid-pill inline-flex h-7 items-center gap-1 rounded-full border border-ts-hairline/75 px-2.5 text-[11px] font-medium text-ts-ink whitespace-nowrap"
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>重试双语精译</span>
          </button>
        </div>
      )}

      {/* Scrollable content */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-auto bg-slate-100/75 p-3 sm:p-5 dark:bg-slate-950/35"
      >
        {translatedPdfDoc ? (
          <div className="mx-auto space-y-5 pb-12">
            {pageNumbers.map((pageNum) => {
              const hasTranslatedPage = pageNum <= translatedPdfDoc.numPages;
              return (
                <div
                  key={pageNum}
                  ref={(el) => registerRowRef(pageNum, el)}
                  data-hifi-page={pageNum}
                  className={
                    paneMode === 'dual'
                      ? 'grid grid-cols-1 items-start gap-3 sm:gap-4 md:grid-cols-2'
                      : 'flex justify-center'
                  }
                >
                  {(paneMode === 'dual' || paneMode === 'en') && (
                    <div className="min-w-0 overflow-x-auto">
                      <HiFiPdfPageCanvas
                        pdfDoc={originalPdfDoc}
                        pageNumber={pageNum}
                        slotWidth={slotWidth}
                        label={`原文 p.${pageNum}`}
                      />
                    </div>
                  )}
                  {(paneMode === 'dual' || paneMode === 'zh') && (
                    <div className="min-w-0 overflow-x-auto">
                      {hasTranslatedPage ? (
                        <HiFiPdfPageCanvas
                          pdfDoc={translatedPdfDoc}
                          pageNumber={pageNum}
                          slotWidth={slotWidth}
                          label={`译文 p.${pageNum}`}
                        />
                      ) : (
                        <div className="mx-auto grid min-h-[240px] max-w-[480px] place-items-center rounded-xl border border-dashed border-ts-hairline bg-ts-surface/60 p-6 text-center text-xs text-ts-muted">
                          译文 PDF 不包含第 {pageNum} 页
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mx-auto flex max-w-xl flex-col items-center justify-center py-12 text-center sm:py-20">
            <div className="liquid-glass-thin w-full rounded-3xl border border-ts-hairline/75 p-6 sm:p-8">
              <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-[var(--ts-accent)]/12 text-[var(--ts-accent)]">
                <Columns2 size={24} aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold text-ts-ink sm:text-lg">
                双语精译
              </h2>
              {termCount > 0 && (
                <p className="mt-1.5 text-xs text-ts-muted">
                  已关联 {termCount} 条术语
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                {isTranslating ? (
                  <button
                    type="button"
                    onClick={onCancelTranslate}
                    className="liquid-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-5 text-xs font-semibold"
                  >
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    <span>{jobProgress?.stage || '正在翻译'} · {progressPct}% · 取消</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onStartTranslate(false)}
                    className="liquid-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-5 text-xs font-semibold"
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    <span>开始双语精译</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
