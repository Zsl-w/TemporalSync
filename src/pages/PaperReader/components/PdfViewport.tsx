import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Languages, MessageSquarePlus, Sparkles, Underline } from 'lucide-react';
import { pdfjsLib, type PdfDocumentProxy } from '../../../lib/pdfEngine';
import type { AnnotationColor, AnnotationType, NormalizedRect, PaperAnnotation } from '../types';
import { computeFloatingPopupPosition, SelectionTranslatePopover } from './SelectionTranslatePopover';

interface PdfViewportProps {
  pdfDoc: PdfDocumentProxy;
  scale: number;
  fitWidth: boolean;
  currentPage: number;
  jumpRequest: { page: number; nonce: number } | null;
  annotations: PaperAnnotation[];
  onVisiblePageChange: (page: number) => void;
  onComputedFitScale?: (scale: number) => void;
  onCreateAnnotation: (payload: {
    page: number;
    type: AnnotationType;
    color: AnnotationColor;
    quote: string;
    rects: NormalizedRect[];
    openNotesTab?: boolean;
  }) => void;
  onTranslateSelection: (text: string) => void;
  onTranslateSelectionInline?: (text: string) => Promise<string>;
  onExplainSelection: (text: string, page: number) => void;
}

interface FloatingSelection {
  page: number;
  text: string;
  rects: NormalizedRect[];
  anchor: { x: number; y: number };
  left: number;
  top: number;
}

interface FloatingTranslateState {
  anchor: { x: number; y: number };
  source: string;
  translation: string;
  isLoading: boolean;
  error: string | null;
}

const HIGHLIGHT_FILL: Record<AnnotationColor, string> = {
  cobalt: 'rgba(111, 164, 255, 0.34)',
  emerald: 'rgba(63, 208, 178, 0.34)',
  amber: 'rgba(229, 169, 82, 0.36)',
  rose: 'rgba(232, 123, 149, 0.34)',
};

const HIGHLIGHT_BORDER: Record<AnnotationColor, string> = {
  cobalt: '#2558D4',
  emerald: '#0D7A66',
  amber: '#9A6300',
  rose: '#B52B49',
};

const SWATCHES: { color: AnnotationColor; bg: string; label: string }[] = [
  { color: 'cobalt', bg: '#6FA4FF', label: 'Highlight cobalt' },
  { color: 'emerald', bg: '#3FD0B2', label: 'Highlight emerald' },
  { color: 'amber', bg: '#E5A952', label: 'Highlight amber' },
  { color: 'rose', bg: '#E87B95', label: 'Highlight rose' },
];

const PdfPageView: React.FC<{
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  scale: number;
  annotations: PaperAnnotation[];
  registerPageRef: (page: number, el: HTMLDivElement | null) => void;
}> = ({ pdfDoc, pageNumber, scale, annotations, registerPageRef }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 3);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({
    width: Math.round(612 * scale),
    height: Math.round(792 * scale),
  });

  useEffect(() => {
    registerPageRef(pageNumber, containerRef.current);
    return () => registerPageRef(pageNumber, null);
  }, [pageNumber, registerPageRef]);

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
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled || !canvasRef.current || !textLayerRef.current) return;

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
      // Ignore canceled render tasks when scale/page changes rapidly.
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayerInstance?.cancel();
    };
  }, [pdfDoc, pageNumber, scale, shouldRender]);

  return (
    <div
      ref={containerRef}
      data-page-number={pageNumber}
      className="relative mx-auto overflow-hidden rounded-xl bg-white shadow-md ring-1 ring-ts-hairline/75"
      style={{ width: `${dimensions.width}px`, height: `${dimensions.height}px` }}
    >
      <canvas ref={canvasRef} className="block" />

      {/* Persisted highlight & underline overlays */}
      <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">
        {annotations.map((ann) =>
          ann.rects.map((rect, idx) => (
            <div
              key={`${ann.id}-${idx}`}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.w * 100}%`,
                height: `${rect.h * 100}%`,
                backgroundColor: ann.type === 'underline' ? 'transparent' : HIGHLIGHT_FILL[ann.color],
                borderBottom: ann.type === 'underline' ? `2px solid ${HIGHLIGHT_BORDER[ann.color]}` : undefined,
              }}
              className="absolute rounded-[2px]"
            />
          )),
        )}
      </div>

      {/* Native PDF.js TextLayer */}
      <div ref={textLayerRef} className="textLayer ts-pdf-text-layer z-[2]" />

      <span className="pointer-events-none absolute bottom-2 right-3 z-[3] rounded-full bg-black/45 px-2 py-0.5 font-mono text-[10px] text-white">
        {pageNumber}
      </span>
    </div>
  );
};

export const PdfViewport: React.FC<PdfViewportProps> = ({
  pdfDoc,
  scale,
  fitWidth,
  jumpRequest,
  annotations,
  onVisiblePageChange,
  onComputedFitScale,
  onCreateAnnotation,
  onTranslateSelection,
  onTranslateSelectionInline,
  onExplainSelection,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const translateSeqRef = useRef(0);
  const [selectionMenu, setSelectionMenu] = useState<FloatingSelection | null>(null);
  const [floatingTranslate, setFloatingTranslate] = useState<FloatingTranslateState | null>(null);
  const [copied, setCopied] = useState(false);

  const registerPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(page, el);
    else pageRefs.current.delete(page);
  }, []);

  // Compute Fit-Width scale when enabled or container resizes
  useEffect(() => {
    if (!fitWidth || !onComputedFitScale || !scrollRef.current) return;
    let cancelled = false;
    const compute = async () => {
      const el = scrollRef.current;
      if (!el) return;
      const page = await pdfDoc.getPage(1);
      if (cancelled) return;
      const baseViewport = page.getViewport({ scale: 1 });
      const available = Math.max(320, el.clientWidth - 40);
      const next = Math.min(1.85, Math.max(0.55, Number((available / baseViewport.width).toFixed(2))));
      onComputedFitScale(next);
    };
    void compute();
    const ro = new ResizeObserver(() => { void compute(); });
    ro.observe(scrollRef.current);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [fitWidth, pdfDoc, onComputedFitScale]);

  // Handle jump-to-page requests
  useEffect(() => {
    if (!jumpRequest) return;
    const target = pageRefs.current.get(jumpRequest.page);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [jumpRequest]);

  // Track currently visible page on scroll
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
          const page = Number(topEntry.target.getAttribute('data-page-number'));
          if (page >= 1) onVisiblePageChange(page);
        }
      },
      { root, threshold: [0.25, 0.55] },
    );
    for (const el of pageRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [pdfDoc.numPages, onVisiblePageChange, scale]);

  const runInlineTranslate = useCallback(async (source: string, anchor: { x: number; y: number }) => {
    if (!onTranslateSelectionInline) {
      onTranslateSelection(source);
      return;
    }
    const seq = ++translateSeqRef.current;
    setFloatingTranslate({
      anchor,
      source,
      translation: '',
      isLoading: true,
      error: null,
    });
    try {
      const result = await onTranslateSelectionInline(source);
      if (translateSeqRef.current !== seq) return;
      setFloatingTranslate((prev) => (prev ? { ...prev, translation: result, isLoading: false, error: null } : null));
    } catch (error) {
      if (translateSeqRef.current !== seq) return;
      setFloatingTranslate((prev) => (prev
        ? { ...prev, isLoading: false, error: error instanceof Error ? error.message : '翻译失败，请重试。' }
        : null));
    }
  }, [onTranslateSelection, onTranslateSelectionInline]);

  // Dismiss floating selection toolbar on container scroll or window resize.
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const dismissMenu = () => setSelectionMenu(null);
    scrollEl?.addEventListener('scroll', dismissMenu, { passive: true });
    window.addEventListener('resize', dismissMenu);
    return () => {
      scrollEl?.removeEventListener('scroll', dismissMenu);
      window.removeEventListener('resize', dismissMenu);
    };
  }, []);

  const captureSelectionAt = (clientX: number, clientY: number) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionMenu(null);
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      setSelectionMenu(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const startEl = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const pageEl = startEl?.closest<HTMLDivElement>('[data-page-number]');
    const scrollEl = scrollRef.current;
    if (!pageEl || !scrollEl) return;

    const page = Number(pageEl.getAttribute('data-page-number')) || 1;
    const pageBox = pageEl.getBoundingClientRect();
    if (pageBox.width <= 0 || pageBox.height <= 0) return;
    const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
    if (!clientRects.length) return;

    // Clamp every selection rect to owning page bounds [0, 1].
    const rects: NormalizedRect[] = [];
    for (const r of clientRects) {
      if (rects.length >= 60) break;
      const x1 = Math.min(1, Math.max(0, (r.left - pageBox.left) / pageBox.width));
      const y1 = Math.min(1, Math.max(0, (r.top - pageBox.top) / pageBox.height));
      const x2 = Math.min(1, Math.max(x1, (r.right - pageBox.left) / pageBox.width));
      const y2 = Math.min(1, Math.max(y1, (r.bottom - pageBox.top) / pageBox.height));
      if (x2 - x1 > 0.0005 && y2 - y1 > 0.0005) {
        rects.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
      }
    }
    if (!rects.length) return;

    const lastRect = clientRects[clientRects.length - 1];
    const anchor = {
      x: clientX > 0 ? clientX : lastRect.right,
      y: clientY > 0 ? clientY : lastRect.bottom,
    };
    const { left, top } = computeFloatingPopupPosition(
      anchor.x,
      anchor.y,
      330,
      44,
      window.innerWidth,
      window.innerHeight,
      10,
    );
    setSelectionMenu({ page, text, rects, anchor, left, top });
    setCopied(false);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    captureSelectionAt(e.clientX, e.clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.changedTouches[0];
    // Give mobile browsers a tick to finalize the native selection range.
    window.setTimeout(() => {
      captureSelectionAt(touch?.clientX ?? 0, touch?.clientY ?? 0);
    }, 60);
  };

  const handleViewportMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (el && e.target === el) {
      const box = el.getBoundingClientRect();
      const onVerticalScrollbar = e.clientX >= box.left + el.clientWidth;
      const onHorizontalScrollbar = e.clientY >= box.top + el.clientHeight;
      if (onVerticalScrollbar || onHorizontalScrollbar) return;
    }
    setFloatingTranslate(null);
  };

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSelectionMenu(null);
  };

  const handleCopy = async () => {
    if (!selectionMenu) return;
    try {
      await navigator.clipboard.writeText(selectionMenu.text);
      setCopied(true);
      window.setTimeout(() => clearSelection(), 700);
    } catch {
      clearSelection();
    }
  };

  return (
    <div
      ref={scrollRef}
      onMouseDown={handleViewportMouseDown}
      onMouseUp={handleMouseUp}
      onTouchEnd={handleTouchEnd}
      className="relative min-h-0 flex-1 overflow-auto rounded-2xl border border-ts-hairline/65 bg-ts-surface-elevated/35 p-3 sm:p-5"
    >
      <div className="space-y-4 pb-12">
        {Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1).map((pageNum) => (
          <PdfPageView
            key={pageNum}
            pdfDoc={pdfDoc}
            pageNumber={pageNum}
            scale={scale}
            annotations={annotations.filter((a) => a.page === pageNum)}
            registerPageRef={registerPageRef}
          />
        ))}
      </div>

      {/* Bohrium-style floating selection toolbar */}
      {selectionMenu && (
        <div
          style={{ left: `${selectionMenu.left}px`, top: `${selectionMenu.top}px` }}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          className="liquid-popover fixed z-30 flex flex-wrap items-center gap-1 rounded-full px-2 py-1 shadow-lg"
          role="toolbar"
          aria-label="Selection actions"
        >
          <button
            type="button"
            onClick={() => {
              const { text, anchor } = selectionMenu;
              clearSelection();
              void runInlineTranslate(text, anchor);
            }}
            className="liquid-pill inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-ts-ink"
          >
            <Languages size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
            <span>Translate</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onExplainSelection(selectionMenu.text, selectionMenu.page);
              clearSelection();
            }}
            className="liquid-pill inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-ts-ink"
          >
            <Sparkles size={12} className="text-[var(--ts-accent-2)]" aria-hidden="true" />
            <span>Explain</span>
          </button>

          <span className="mx-0.5 h-4 w-px bg-ts-hairline" aria-hidden="true" />

          {SWATCHES.map((swatch) => (
            <button
              key={swatch.color}
              type="button"
              aria-label={swatch.label}
              title={swatch.label}
              onClick={() => {
                onCreateAnnotation({
                  page: selectionMenu.page,
                  type: 'highlight',
                  color: swatch.color,
                  quote: selectionMenu.text,
                  rects: selectionMenu.rects,
                });
                clearSelection();
              }}
              className="grid size-6 place-items-center rounded-full hover:scale-110 transition-transform"
            >
              <span className="size-3.5 rounded-full border border-black/15" style={{ backgroundColor: swatch.bg }} />
            </button>
          ))}

          <button
            type="button"
            title="Underline"
            aria-label="Underline selection"
            onClick={() => {
              onCreateAnnotation({
                page: selectionMenu.page,
                type: 'underline',
                color: 'cobalt',
                quote: selectionMenu.text,
                rects: selectionMenu.rects,
              });
              clearSelection();
            }}
            className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            <Underline size={13} />
          </button>

          <button
            type="button"
            title="Add note"
            aria-label="Highlight and add note"
            onClick={() => {
              onCreateAnnotation({
                page: selectionMenu.page,
                type: 'note',
                color: 'amber',
                quote: selectionMenu.text,
                rects: selectionMenu.rects,
                openNotesTab: true,
              });
              clearSelection();
            }}
            className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            <MessageSquarePlus size={13} />
          </button>

          <button
            type="button"
            title="Copy text"
            aria-label="Copy selected text"
            onClick={handleCopy}
            className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            {copied ? <Check size={13} className="text-[var(--ts-accent-2)]" /> : <Copy size={13} />}
          </button>
        </div>
      )}

      {floatingTranslate && (
        <SelectionTranslatePopover
          anchor={floatingTranslate.anchor}
          sourceText={floatingTranslate.source}
          translation={floatingTranslate.translation}
          isLoading={floatingTranslate.isLoading}
          error={floatingTranslate.error}
          onRetry={() => void runInlineTranslate(floatingTranslate.source, floatingTranslate.anchor)}
          onOpenInPanel={() => {
            const { source } = floatingTranslate;
            setFloatingTranslate(null);
            onTranslateSelection(source);
          }}
          onClose={() => {
            translateSeqRef.current++;
            setFloatingTranslate(null);
          }}
        />
      )}
    </div>
  );
};
