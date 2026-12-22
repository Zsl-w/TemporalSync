import React, { useState } from 'react';
import {
  ArrowLeft,
  ChevronsUpDown,
  Columns2,
  Maximize2,
  Minimize2,
  PanelLeft,
  Quote,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ReaderViewMode } from '../types';

interface ReaderToolbarProps {
  title: string;
  currentPage: number;
  pageCount: number;
  scale: number;
  fitWidth: boolean;
  viewMode: ReaderViewMode;
  leftDrawerOpen: boolean;
  isFullscreen: boolean;
  onBack: () => void;
  onToggleLeftDrawer: () => void;
  onSetScale: (scale: number, fitWidth?: boolean) => void;
  onJumpToPage: (page: number) => void;
  onSetViewMode: (mode: ReaderViewMode) => void;
  onOpenSearch: () => void;
  onOpenCite: () => void;
  onToggleFullscreen: () => void;
}

const ZOOM_PRESETS = [0.75, 1, 1.25, 1.5, 2];

export const ReaderToolbar: React.FC<ReaderToolbarProps> = ({
  title,
  currentPage,
  pageCount,
  scale,
  fitWidth,
  viewMode,
  leftDrawerOpen,
  isFullscreen,
  onBack,
  onToggleLeftDrawer,
  onSetScale,
  onJumpToPage,
  onSetViewMode,
  onOpenSearch,
  onOpenCite,
  onToggleFullscreen,
}) => {
  const [pageInput, setPageInput] = useState(String(currentPage));

  React.useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= pageCount) {
      onJumpToPage(parsed);
    } else {
      setPageInput(String(currentPage));
    }
  };

  return (
    <div className="liquid-glass-thin flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-2xl px-2.5 py-1.5">
      {/* Left controls */}
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onBack}
          title="返回文献库"
          aria-label="返回文献库"
          className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ts-ink"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span className="hidden sm:inline">文献库</span>
        </button>

        <button
          type="button"
          onClick={onToggleLeftDrawer}
          aria-pressed={leftDrawerOpen}
          title={leftDrawerOpen ? '收起左侧栏' : '展开左侧栏'}
          aria-label="切换左侧栏"
          className={`liquid-pill grid size-8 place-items-center rounded-full ${leftDrawerOpen ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted'}`}
        >
          <PanelLeft size={15} />
        </button>

        <div className="hidden items-center gap-1 border-l border-ts-hairline/70 pl-1.5 md:flex">
          <button
            type="button"
            onClick={() => onSetScale(Math.max(0.6, Number((scale - 0.15).toFixed(2))), false)}
            aria-label="缩小"
            title="缩小"
            className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            <ZoomOut size={14} />
          </button>

          <div className="relative inline-flex items-center">
            <select
              aria-label="缩放比例"
              value={fitWidth ? 'fit' : String(ZOOM_PRESETS.find((p) => Math.abs(p - scale) < 0.05) ?? 'custom')}
              onChange={(e) => {
                if (e.target.value === 'fit') onSetScale(scale, true);
                else if (e.target.value !== 'custom') onSetScale(Number(e.target.value), false);
              }}
              className="h-7 cursor-pointer appearance-none rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/60 pl-2.5 pr-6 py-0 text-[11px] leading-7 text-ts-ink"
            >
              <option value="fit">适应宽度</option>
              {ZOOM_PRESETS.map((preset) => (
                <option key={preset} value={String(preset)}>{Math.round(preset * 100)}%</option>
              ))}
              {!fitWidth && !ZOOM_PRESETS.some((p) => Math.abs(p - scale) < 0.05) && (
                <option value="custom">{Math.round(scale * 100)}%</option>
              )}
            </select>
            <ChevronsUpDown size={11} aria-hidden="true" className="pointer-events-none absolute right-1.5 text-ts-muted" />
          </div>

          <button
            type="button"
            onClick={() => onSetScale(Math.min(2.2, Number((scale + 0.15).toFixed(2))), false)}
            aria-label="放大"
            title="放大"
            className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            <ZoomIn size={14} />
          </button>
        </div>

        <form onSubmit={handlePageSubmit} className="flex items-center gap-1 border-l border-ts-hairline/70 pl-1.5 font-mono text-[11px] text-ts-muted">
          <input
            type="text"
            inputMode="numeric"
            aria-label="当前页码"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={handlePageSubmit}
            className="h-7 w-9 rounded-lg border border-ts-hairline/75 bg-ts-surface-elevated/60 text-center text-ts-ink"
          />
          <span>/ {pageCount}</span>
        </form>
      </div>

      {/* Center PDF / Hi-Fi / Mirror switch + truncated title */}
      <div className="flex items-center gap-2.5">
        <span className="hidden max-w-[220px] truncate text-xs font-medium text-ts-muted xl:inline" title={title}>
          {title}
        </span>
        <div className="liquid-segment inline-flex items-center gap-0.5 rounded-full p-0.5" role="tablist" aria-label="阅读模式">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'pdf'}
            onClick={() => onSetViewMode('pdf')}
            className={`liquid-pill min-h-7 rounded-full px-3 text-xs font-medium whitespace-nowrap ${viewMode === 'pdf' ? 'liquid-pill-active text-ts-ink' : ''}`}
          >
            原文
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'hifi' || viewMode === 'bilingual'}
            onClick={() => onSetViewMode('hifi')}
            className={`liquid-pill inline-flex min-h-7 items-center gap-1 rounded-full px-3 text-xs font-medium whitespace-nowrap ${viewMode === 'hifi' || viewMode === 'bilingual' ? 'liquid-pill-active text-ts-ink' : ''}`}
          >
            <Columns2 size={12} aria-hidden="true" />
            <span>双语精译</span>
          </button>
        </div>
      </div>

      {/* Right utility actions */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenSearch}
          title="文内搜索"
          aria-label="文内搜索"
          className="liquid-pill grid size-8 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
        >
          <Search size={14} />
        </button>
        <button
          type="button"
          onClick={onOpenCite}
          title="引用 / BibTeX"
          className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ts-ink"
        >
          <Quote size={13} aria-hidden="true" className="text-[var(--ts-accent)]" />
          <span className="hidden sm:inline">引用</span>
        </button>
        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? '退出全屏' : '全屏'}
          aria-label={isFullscreen ? '退出全屏' : '全屏'}
          className="liquid-pill hidden size-8 place-items-center rounded-full text-ts-muted hover:text-ts-ink sm:grid"
        >
          {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>
    </div>
  );
};
