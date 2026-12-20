import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, Languages, Loader2, PanelRightOpen, RotateCcw, X } from 'lucide-react';

export interface FloatingPopupCoords {
  left: number;
  top: number;
}

const VIEWPORT_MARGIN = 12;

export function computeFloatingPopupPosition(
  anchorX: number,
  anchorY: number,
  popupW: number,
  popupH: number,
  viewportW: number,
  viewportH: number,
  offset = 12,
): FloatingPopupCoords {
  const safeW = Math.min(popupW, Math.max(120, viewportW - VIEWPORT_MARGIN * 2));
  const safeH = Math.min(popupH, Math.max(80, viewportH - VIEWPORT_MARGIN * 2));

  let left = anchorX + offset;
  if (left + safeW > viewportW - VIEWPORT_MARGIN) {
    const flippedLeft = anchorX - safeW - offset;
    left = flippedLeft >= VIEWPORT_MARGIN
      ? flippedLeft
      : viewportW - safeW - VIEWPORT_MARGIN;
  }
  left = Math.min(Math.max(VIEWPORT_MARGIN, left), Math.max(VIEWPORT_MARGIN, viewportW - safeW - VIEWPORT_MARGIN));

  let top = anchorY + offset;
  if (top + safeH > viewportH - VIEWPORT_MARGIN) {
    const flippedTop = anchorY - safeH - offset;
    top = flippedTop >= VIEWPORT_MARGIN
      ? flippedTop
      : viewportH - safeH - VIEWPORT_MARGIN;
  }
  top = Math.min(Math.max(VIEWPORT_MARGIN, top), Math.max(VIEWPORT_MARGIN, viewportH - safeH - VIEWPORT_MARGIN));

  return {
    left: Math.round(left),
    top: Math.round(top),
  };
}

export interface SelectionTranslatePopoverProps {
  anchor: { x: number; y: number };
  sourceText: string;
  translation: string;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenInPanel: () => void;
  onClose: () => void;
}

export const SelectionTranslatePopover: React.FC<SelectionTranslatePopoverProps> = ({
  anchor,
  sourceText,
  translation,
  isLoading,
  error,
  onRetry,
  onOpenInPanel,
  onClose,
}) => {
  const popupRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<FloatingPopupCoords>(() =>
    computeFloatingPopupPosition(
      anchor.x,
      anchor.y,
      360,
      200,
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 800,
    ),
  );
  const [copied, setCopied] = useState(false);
  const [showFullSource, setShowFullSource] = useState(false);

  useLayoutEffect(() => {
    const updatePosition = () => {
      const el = popupRef.current;
      const w = el ? el.offsetWidth : 360;
      const h = el ? el.offsetHeight : 200;
      setCoords(
        computeFloatingPopupPosition(
          anchor.x,
          anchor.y,
          w,
          h,
          window.innerWidth,
          window.innerHeight,
        ),
      );
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [anchor.x, anchor.y, translation, isLoading, error, showFullSource]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopy = async () => {
    if (!translation) return;
    try {
      await navigator.clipboard.writeText(translation);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Ignore clipboard restrictions.
    }
  };

  return (
    <div
      ref={popupRef}
      role="dialog"
      aria-label="Selection translation"
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      className="liquid-popover fixed z-40 w-[360px] max-w-[calc(100vw-24px)] rounded-2xl border border-ts-hairline/80 p-3 shadow-2xl backdrop-blur-xl"
    >
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-ts-hairline/60 pb-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ts-ink">
          <Languages size={13} className="text-[var(--ts-accent)]" aria-hidden="true" />
          <span>划词翻译</span>
        </div>

        <div className="flex items-center gap-0.5">
          {translation && !isLoading && (
            <button
              type="button"
              title="复制译文"
              aria-label="Copy translation"
              onClick={handleCopy}
              className="grid size-6 place-items-center rounded-full text-ts-muted transition-colors hover:bg-ts-surface-elevated hover:text-ts-ink"
            >
              {copied ? <Check size={12} className="text-[var(--ts-accent-2)]" /> : <Copy size={12} />}
            </button>
          )}
          <button
            type="button"
            title="固定到右侧栏"
            aria-label="Open translation in side panel"
            onClick={onOpenInPanel}
            className="grid size-6 place-items-center rounded-full text-ts-muted transition-colors hover:bg-ts-surface-elevated hover:text-ts-ink"
          >
            <PanelRightOpen size={12} />
          </button>
          <button
            type="button"
            title="关闭"
            aria-label="Close translation popover"
            onClick={onClose}
            className="grid size-6 place-items-center rounded-full text-ts-muted transition-colors hover:bg-ts-surface-elevated hover:text-ts-ink"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setShowFullSource((v) => !v)}
        className="mb-2 w-full rounded-lg bg-ts-surface-elevated/60 px-2 py-1 text-left text-[11px] leading-snug text-ts-muted transition-colors hover:text-ts-body"
      >
        <span className={showFullSource ? 'whitespace-pre-wrap break-words' : 'line-clamp-2 break-words'}>
          {sourceText}
        </span>
      </button>

      {isLoading ? (
        <div className="flex items-center gap-2 py-2 text-xs text-ts-muted">
          <Loader2 size={13} className="animate-spin text-[var(--ts-accent)]" aria-hidden="true" />
          <span>正在翻译…</span>
        </div>
      ) : error ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/5 px-2.5 py-2 text-xs text-ts-ink">
          <span className="min-w-0 break-words">{error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-500/40 px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/10"
          >
            <RotateCcw size={10} />
            <span>重试</span>
          </button>
        </div>
      ) : (
        <p className="max-h-[240px] overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ts-ink">
          {translation}
        </p>
      )}
    </div>
  );
};
