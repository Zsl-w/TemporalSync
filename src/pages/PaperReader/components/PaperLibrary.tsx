import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronsUpDown,
  FileUp,
  Globe2,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Quote,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { cardRiseProps } from '../../../lib/motion';
import type { PaperBadgeSummary } from '../../../lib/readerDb';
import {
  COLLECTION_COLOR_HEX,
  STATUS_LABELS,
  buildBatchBibTeX,
  computeSidebarCounts,
  filterAndSortPapers,
  formatAuthorsShort,
  formatCompactDate,
  formatVenueShort,
  getEffectiveStatus,
  getNoteCount,
  hasHiFiBadge,
  nextReadingStatus,
  type LibrarySortDir,
  type LibrarySortKey,
  type LibraryViewKey,
} from '../libraryFilter';
import type { CollectionColor, PaperCollection, ReadingStatus, StoredPaper } from '../types';
import { LibrarySidebar } from './LibrarySidebar';
import type { ImportPresetOptions } from './ImportPaperDialog';

export type SyncStatusMode = 'idle' | 'syncing' | 'synced' | 'offline';

interface PaperLibraryProps {
  papers: StoredPaper[];
  collections: PaperCollection[];
  badgesMap: Record<string, PaperBadgeSummary>;
  syncStatus: SyncStatusMode;
  isImporting: boolean;
  importError: string | null;
  onManualSync: () => void;
  onOpenImportDialog: () => void;
  onUploadFiles: (files: File[], options?: ImportPresetOptions) => void;
  onOpenPaper: (paper: StoredPaper) => void;
  onEditPaper: (paper: StoredPaper) => void;
  onCitePaper: (paper: StoredPaper) => void;
  onRequestDeletePapers: (papers: StoredPaper[]) => void;
  onToggleStar: (paper: StoredPaper) => void;
  onChangeStatus: (paper: StoredPaper, status: ReadingStatus) => void;
  onBatchMoveToCollection: (ids: string[], collectionId: string) => void;
  onBatchAddTag: (ids: string[], tag: string) => void;
  onBatchChangeStatus: (ids: string[], status: ReadingStatus) => void;
  onCreateCollection: (name: string, color: CollectionColor) => void;
  onRenameCollection: (id: string, name: string, color: CollectionColor) => void;
  onDeleteCollection: (collection: PaperCollection) => void;
  onLock?: () => void;
}

const STATUS_BADGE_CLASSES: Record<ReadingStatus, string> = {
  unread: 'border-ts-hairline/75 bg-ts-surface-elevated/60 text-ts-muted',
  reading: 'border-[var(--ts-accent-border)] bg-[var(--ts-accent-soft)] text-[var(--ts-accent)]',
  read: 'border-[var(--ts-accent-2-border)] bg-[var(--ts-accent-2-soft)] text-[var(--ts-accent-2)]',
};

export const PaperLibrary: React.FC<PaperLibraryProps> = ({
  papers,
  collections,
  badgesMap,
  syncStatus,
  isImporting,
  importError,
  onManualSync,
  onOpenImportDialog,
  onUploadFiles,
  onOpenPaper,
  onEditPaper,
  onCitePaper,
  onRequestDeletePapers,
  onToggleStar,
  onChangeStatus,
  onBatchMoveToCollection,
  onBatchAddTag,
  onBatchChangeStatus,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  onLock,
}) => {
  const reduceMotion = useReducedMotion();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [view, setView] = useState<LibraryViewKey>('all');
  const [tag, setTag] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<LibrarySortKey>('lastRead');
  const [sortDir, setSortDir] = useState<LibrarySortDir>('desc');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isBatchTagOpen, setIsBatchTagOpen] = useState(false);
  const [batchTagText, setBatchTagText] = useState('');

  // Keep active view valid if a collection is deleted.
  useEffect(() => {
    if (view.startsWith('col:')) {
      const targetId = view.slice(4);
      if (!collections.some((c) => c.id === targetId)) {
        setView('all');
      }
    }
  }, [collections, view]);

  // Drop deleted paper IDs from selection.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (!prev.size) return prev;
      const valid = new Set(papers.map((p) => p.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [papers]);

  const counts = useMemo(
    () => computeSidebarCounts(papers, collections, badgesMap),
    [papers, collections, badgesMap],
  );

  const visiblePapers = useMemo(
    () => filterAndSortPapers(papers, { view, tag, search, sortBy, sortDir }, badgesMap),
    [papers, view, tag, search, sortBy, sortDir, badgesMap],
  );

  const collectionMap = useMemo(() => {
    const map = new Map<string, PaperCollection>();
    for (const col of collections) map.set(col.id, col);
    return map;
  }, [collections]);

  const allVisibleSelected = visiblePapers.length > 0 && visiblePapers.every((p) => selectedIds.has(p.id));
  const someVisibleSelected = visiblePapers.some((p) => selectedIds.has(p.id));

  const toggleSortColumn = (col: LibrarySortKey) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'title' ? 'asc' : 'desc');
    }
  };

  const toggleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(new Set(visiblePapers.map((p) => p.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedPapers = useMemo(
    () => papers.filter((p) => selectedIds.has(p.id)),
    [papers, selectedIds],
  );

  const handleBatchExportBib = () => {
    if (!selectedPapers.length) return;
    const bib = buildBatchBibTeX(selectedPapers);
    const blob = new Blob([bib], { type: 'application/x-bibtex;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `temporalsync-refs-${selectedPapers.length}.bib`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleBatchTagSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = batchTagText.trim();
    if (!trimmed || !selectedIds.size) return;
    onBatchAddTag(Array.from(selectedIds), trimmed);
    setBatchTagText('');
    setIsBatchTagOpen(false);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
    );
    if (files.length) onUploadFiles(files);
  };

  const activeFilterLabel = (() => {
    if (view === 'all') return null;
    if (view === 'starred') return '星标';
    if (view === 'reading') return '在读';
    if (view === 'unread') return '未读';
    if (view === 'read') return '已读';
    if (view === 'hifi') return '双语精译';
    if (view === 'uncategorized') return '未分组';
    if (view.startsWith('col:')) {
      return collectionMap.get(view.slice(4))?.name ?? null;
    }
    return null;
  })();

  const renderSortIcon = (col: LibrarySortKey) => {
    if (sortBy !== col) return null;
    return sortDir === 'asc'
      ? <ArrowUp size={12} aria-hidden="true" />
      : <ArrowDown size={12} aria-hidden="true" />;
  };

  const renderMetaSubRow = (paper: StoredPaper) => {
    const colIds = paper.collectionIds ?? [];
    const tags = paper.tags ?? [];
    const primaryCol = colIds.length ? collectionMap.get(colIds[0]) : undefined;
    const isHiFi = hasHiFiBadge(paper, badgesMap);
    const noteCount = getNoteCount(paper, badgesMap);
    const authors = formatAuthorsShort(paper.authors);
    const venue = formatVenueShort(paper.venue);

    const bits: React.ReactNode[] = [];
    if (authors) bits.push(<span key="auth">{authors}</span>);
    if (venue) bits.push(<span key="venue">{venue}</span>);
    if (paper.year) bits.push(<span key="year" className="tabular-nums">{paper.year}</span>);
    if (primaryCol) {
      const extraCols = colIds.length > 1 ? ` +${colIds.length - 1}` : '';
      bits.push(
        <span
          key="col"
          className="inline-flex items-center gap-1.5 text-ts-body"
          title={colIds.map((id) => collectionMap.get(id)?.name).filter(Boolean).join('、')}
        >
          <span
            className="size-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: COLLECTION_COLOR_HEX[primaryCol.color] }}
          />
          <span className="max-w-[120px] truncate">{primaryCol.name}{extraCols}</span>
        </span>,
      );
    }
    if (tags.length) {
      const extraTags = tags.length > 2 ? ` +${tags.length - 2}` : '';
      bits.push(
        <span key="tags" title={tags.map((t) => `#${t}`).join(' ')}>
          {tags.slice(0, 2).map((t) => `#${t}`).join(' ')}{extraTags}
        </span>,
      );
    }
    if (isHiFi) {
      bits.push(
        <span key="hifi" className="font-medium text-[var(--ts-accent-2)]">双语精译</span>,
      );
    }
    if (noteCount > 0) {
      bits.push(<span key="notes" className="tabular-nums">{noteCount} 笔记</span>);
    }
    if (paper.memo) {
      bits.push(
        <span
          key="memo"
          className="inline-flex items-center text-ts-muted"
          title={paper.memo}
          aria-label="含备注"
        >
          <MessageSquare size={11} />
        </span>,
      );
    }
    if (!paper.hasCloudPdf && syncStatus === 'synced') {
      bits.push(<span key="unsynced" className="text-amber-600 dark:text-amber-400">未同步</span>);
    }

    return bits.map((node, idx) => (
      <React.Fragment key={idx}>
        {idx > 0 && <span aria-hidden="true" className="text-ts-hairline">·</span>}
        {node}
      </React.Fragment>
    ));
  };

  const syncPillText = syncStatus === 'syncing'
    ? '同步中…'
    : syncStatus === 'synced'
      ? '已同步'
      : '仅本地';

  return (
    <div
      className="immersive-section relative pb-14 text-left"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Full-page drag-and-drop PDF overlay */}
      {isDragging && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-6 backdrop-blur-sm"
          style={{ backgroundColor: 'rgba(37, 88, 212, 0.14)' }}
        >
          <div className="liquid-card rounded-3xl border-2 border-dashed border-[var(--ts-accent)] px-10 py-8 text-center">
            <FileUp size={28} className="mx-auto text-[var(--ts-accent)]" aria-hidden="true" />
            <p className="mt-3 text-base font-semibold text-ts-ink">松手导入 PDF</p>
          </div>
        </div>
      )}

      {/* Compact single-row header — NO subtitle */}
      <m.header
        {...cardRiseProps(reduceMotion, 0, { distance: 14, duration: 0.38 })}
        className="flex flex-wrap items-center justify-between gap-3 border-b border-ts-hairline/70 pb-4 pt-1 sm:pt-3"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="inline-flex items-center gap-2.5 font-editorial text-2xl font-medium tracking-[-0.02em] text-ts-ink sm:text-[1.85rem]">
            <BookOpen size={22} aria-hidden="true" className="text-[var(--ts-accent)]" />
            <span>Paper Reader</span>
          </h1>
          <button
            type="button"
            onClick={onManualSync}
            disabled={syncStatus === 'syncing'}
            title="立即同步"
            className={[
              'inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
              syncStatus === 'synced'
                ? 'border-[var(--ts-accent-2-border)] bg-[var(--ts-accent-2-soft)] text-[var(--ts-accent-2)]'
                : 'border-ts-hairline/75 bg-ts-surface-elevated/55 text-ts-muted hover:text-ts-ink',
            ].join(' ')}
          >
            {syncStatus === 'syncing' ? (
              <Loader2 size={11} className="animate-spin" aria-hidden="true" />
            ) : syncStatus === 'synced' ? (
              <span className="size-1.5 rounded-full bg-[var(--ts-accent-2)]" aria-hidden="true" />
            ) : (
              <RefreshCw size={11} aria-hidden="true" />
            )}
            <span>{syncPillText}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files?.length) onUploadFiles(Array.from(e.target.files));
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={isImporting}
            onClick={() => fileInputRef.current?.click()}
            className="liquid-btn-primary inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
          >
            {isImporting ? <Loader2 size={13} className="animate-spin" /> : <FileUp size={13} aria-hidden="true" />}
            <span>上传 PDF</span>
          </button>
          <button
            type="button"
            disabled={isImporting}
            onClick={onOpenImportDialog}
            className="liquid-btn inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-ts-ink disabled:opacity-60"
          >
            <Globe2 size={13} aria-hidden="true" />
            <span>DOI / arXiv</span>
          </button>
          {onLock && (
            <button
              type="button"
              onClick={onLock}
              aria-label="锁定"
              title="锁定"
              className="liquid-btn inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-ts-muted hover:text-ts-ink"
            >
              <Lock size={13} aria-hidden="true" />
              <span className="hidden sm:inline">锁定</span>
            </button>
          )}
        </div>
      </m.header>

      {importError && (
        <div role="alert" className="liquid-popover mt-3 rounded-2xl border border-rose-500/35 px-4 py-2.5 text-xs font-medium text-ts-ink">
          {importError}
        </div>
      )}

      {/* Mobile / tablet slide-over sidebar drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-black/40 p-3 backdrop-blur-sm lg:hidden"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="liquid-card h-full w-[264px] max-w-full overflow-y-auto rounded-2xl p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold text-ts-ink">分组与筛选</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="liquid-pill rounded-full px-2.5 py-1 text-xs text-ts-body"
              >
                完成
              </button>
            </div>
            <LibrarySidebar
              collections={collections}
              counts={counts}
              activeView={view}
              activeTag={tag}
              onSelectView={(next) => { setView(next); setDrawerOpen(false); }}
              onSelectTag={(next) => { setTag(next); setDrawerOpen(false); }}
              onCreateCollection={onCreateCollection}
              onRenameCollection={onRenameCollection}
              onDeleteCollection={onDeleteCollection}
            />
          </div>
        </div>
      )}

      {/* Two-column workspace */}
      <div className="mt-4 flex items-start gap-4">
        <m.aside
          {...cardRiseProps(reduceMotion, 1, { distance: 16, duration: 0.42 })}
          className="liquid-card hidden w-[232px] shrink-0 rounded-2xl p-3.5 lg:block"
        >
          <LibrarySidebar
            collections={collections}
            counts={counts}
            activeView={view}
            activeTag={tag}
            onSelectView={setView}
            onSelectTag={setTag}
            onCreateCollection={onCreateCollection}
            onRenameCollection={onRenameCollection}
            onDeleteCollection={onDeleteCollection}
          />
        </m.aside>

        <main className="min-w-0 flex-1 space-y-3">
          {/* Search + sort bar */}
          <m.div
            {...cardRiseProps(reduceMotion, 1, { distance: 16, duration: 0.42 })}
            className="liquid-card flex flex-wrap items-center gap-2.5 rounded-2xl p-2.5 sm:p-3"
          >
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="liquid-btn inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-ts-ink lg:hidden"
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
              <span>筛选</span>
            </button>

            <div className="relative min-w-[160px] flex-1">
              <Search
                size={14}
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ts-muted"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索文献…"
                className="liquid-input min-h-9 w-full rounded-xl pl-9 pr-3 text-xs text-ts-ink placeholder:text-ts-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="library-sort-select" className="sr-only">排序</label>
              <div className="relative inline-flex items-center">
                <select
                  id="library-sort-select"
                  value={sortBy}
                  onChange={(e) => {
                    const next = e.target.value as LibrarySortKey;
                    setSortBy(next);
                    setSortDir(next === 'title' ? 'asc' : 'desc');
                  }}
                  className="liquid-input min-h-9 cursor-pointer appearance-none rounded-xl pl-3 pr-7 text-xs font-medium text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                >
                  <option value="lastRead">最近阅读</option>
                  <option value="createdAt">添加时间</option>
                  <option value="year">年份</option>
                  <option value="title">标题</option>
                  <option value="progress">进度</option>
                </select>
                <ChevronsUpDown size={13} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
              </div>
              <span className="whitespace-nowrap px-1 text-xs font-medium tabular-nums text-ts-muted">
                {visiblePapers.length} 篇
              </span>
            </div>
          </m.div>

          {/* Active filter chips */}
          {(activeFilterLabel || tag || search.trim()) && (
            <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs">
              {activeFilterLabel && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ts-accent-soft)] px-2.5 py-0.5 font-medium text-[var(--ts-accent)]">
                  {activeFilterLabel}
                  <button type="button" onClick={() => setView('all')} aria-label="清除视图筛选">
                    <X size={11} />
                  </button>
                </span>
              )}
              {tag && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ts-accent-soft)] px-2.5 py-0.5 font-medium text-[var(--ts-accent)]">
                  #{tag}
                  <button type="button" onClick={() => setTag(null)} aria-label="清除标签筛选">
                    <X size={11} />
                  </button>
                </span>
              )}
              {search.trim() && (
                <span className="inline-flex items-center gap-1 rounded-full bg-ts-surface-elevated px-2.5 py-0.5 text-ts-body">
                  {search.trim()}
                  <button type="button" onClick={() => setSearch('')} aria-label="清除关键词">
                    <X size={11} />
                  </button>
                </span>
              )}
              <button
                type="button"
                onClick={() => { setView('all'); setTag(null); setSearch(''); }}
                className="ml-1 text-xs text-ts-muted underline underline-offset-2 hover:text-ts-ink"
              >
                重置
              </button>
            </div>
          )}

          {/* Contextual batch action bar */}
          {selectedIds.size > 0 && (
            <div className="liquid-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ts-accent-border)] bg-[var(--ts-accent-soft)] px-3.5 py-2 text-xs">
              <div className="flex items-center gap-2.5 font-semibold text-[var(--ts-accent)]">
                <span className="tabular-nums">已选 {selectedIds.size} 篇</span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="font-normal text-ts-muted underline underline-offset-2 hover:text-ts-ink"
                >
                  取消
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {collections.length > 0 && (
                  <div className="relative inline-flex items-center">
                    <select
                      aria-label="移入分组"
                      defaultValue=""
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val) onBatchMoveToCollection(Array.from(selectedIds), val);
                        e.target.value = '';
                      }}
                      className="liquid-input min-h-8 cursor-pointer appearance-none rounded-lg pl-2.5 pr-7 text-xs text-ts-ink"
                    >
                      <option value="">移入分组…</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <ChevronsUpDown size={12} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
                  </div>
                )}
                <div className="relative inline-flex items-center">
                  <select
                    aria-label="设置状态"
                    defaultValue=""
                    onChange={(e) => {
                      const val = e.target.value as ReadingStatus | '';
                      if (val) onBatchChangeStatus(Array.from(selectedIds), val);
                      e.target.value = '';
                    }}
                    className="liquid-input min-h-8 cursor-pointer appearance-none rounded-lg pl-2.5 pr-7 text-xs text-ts-ink"
                  >
                    <option value="">设状态…</option>
                    <option value="unread">未读</option>
                    <option value="reading">在读</option>
                    <option value="read">已读</option>
                  </select>
                  <ChevronsUpDown size={12} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
                </div>
                {isBatchTagOpen ? (
                  <form onSubmit={handleBatchTagSubmit} className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={batchTagText}
                      onChange={(e) => setBatchTagText(e.target.value)}
                      placeholder="标签名"
                      autoFocus
                      className="liquid-input min-h-8 w-24 rounded-lg px-2 text-xs text-ts-ink"
                    />
                    <button type="submit" className="liquid-btn-primary min-h-8 rounded-lg px-2.5 text-xs font-semibold">
                      添加
                    </button>
                    <button
                      type="button"
                      onClick={() => { setIsBatchTagOpen(false); setBatchTagText(''); }}
                      aria-label="取消"
                      className="grid size-7 place-items-center text-ts-muted hover:text-ts-ink"
                    >
                      <X size={12} />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsBatchTagOpen(true)}
                    className="liquid-btn min-h-8 rounded-lg px-2.5 text-xs font-medium text-ts-ink"
                  >
                    加标签
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleBatchExportBib}
                  className="liquid-btn min-h-8 rounded-lg px-2.5 text-xs font-medium text-ts-ink"
                >
                  导出 .bib
                </button>
                <button
                  type="button"
                  onClick={() => onRequestDeletePapers(selectedPapers)}
                  className="min-h-8 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400"
                >
                  删除
                </button>
              </div>
            </div>
          )}

          {visiblePapers.length === 0 ? (
            <m.div
              {...cardRiseProps(reduceMotion, 2, { distance: 18, duration: 0.46 })}
              className="liquid-card rounded-2xl p-10 text-center"
            >
              <p className="text-sm font-medium text-ts-ink">
                {papers.length === 0 ? '暂无文献' : '无匹配文献'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {papers.length === 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="liquid-btn-primary min-h-9 rounded-full px-4 text-xs font-semibold"
                    >
                      上传 PDF
                    </button>
                    <button
                      type="button"
                      onClick={onOpenImportDialog}
                      className="liquid-btn min-h-9 rounded-full px-4 text-xs font-medium text-ts-ink"
                    >
                      DOI / arXiv
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => { setView('all'); setTag(null); setSearch(''); }}
                    className="liquid-btn min-h-9 rounded-full px-4 text-xs font-medium text-ts-ink"
                  >
                    显示全部
                  </button>
                )}
              </div>
            </m.div>
          ) : (
            <>
              {/* Desktop / Tablet Semantic Sortable Table */}
              <m.div
                {...cardRiseProps(reduceMotion, 2, { distance: 18, duration: 0.46 })}
                className="liquid-card hidden overflow-hidden rounded-2xl sm:block"
              >
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="文献列表">
                  <table className="w-full table-fixed border-collapse text-left text-xs">
                    <caption className="sr-only">文献列表</caption>
                    <thead>
                      <tr className="border-b border-ts-hairline/70 text-ts-muted">
                        <th scope="col" className="w-10 px-3 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            ref={(el) => {
                              if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected;
                            }}
                            onChange={(e) => toggleSelectAll(e.target.checked)}
                            aria-label="全选"
                            className="size-4 cursor-pointer rounded accent-[#2558D4]"
                          />
                        </th>
                        <th scope="col" className="w-8 px-1 py-3 text-center">
                          <span className="sr-only">星标</span>
                        </th>
                        <th
                          scope="col"
                          aria-sort={sortBy === 'title' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                          className="font-semibold"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSortColumn('title')}
                            aria-description="Sortable"
                            className="inline-flex w-full items-center gap-1 px-3 py-3 text-left hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ts-primary"
                          >
                            <span>文献</span>
                            {renderSortIcon('title')}
                          </button>
                        </th>
                        <th
                          scope="col"
                          aria-sort={sortBy === 'progress' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                          className="w-[128px] whitespace-nowrap font-semibold"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSortColumn('progress')}
                            aria-description="Sortable"
                            className="inline-flex w-full items-center gap-1 px-3 py-3 text-left hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ts-primary"
                          >
                            <span>状态 / 进度</span>
                            {renderSortIcon('progress')}
                          </button>
                        </th>
                        <th
                          scope="col"
                          aria-sort={sortBy === 'lastRead' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                          className="hidden w-[92px] whitespace-nowrap font-semibold md:table-cell"
                        >
                          <button
                            type="button"
                            onClick={() => toggleSortColumn('lastRead')}
                            aria-description="Sortable"
                            className="inline-flex w-full items-center gap-1 px-3 py-3 text-left hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ts-primary"
                          >
                            <span>最近</span>
                            {renderSortIcon('lastRead')}
                          </button>
                        </th>
                        <th scope="col" className="w-[158px] px-3 py-3 text-right font-semibold">
                          操作
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ts-hairline/50">
                      {visiblePapers.map((paper) => {
                        const checked = selectedIds.has(paper.id);
                        const status = getEffectiveStatus(paper);
                        const pct = paper.pageCount > 0 ? Math.min(100, Math.round((paper.lastPage / paper.pageCount) * 100)) : 0;
                        const pageLabel = status === 'reading'
                          ? `${paper.lastPage}/${paper.pageCount}`
                          : `${paper.pageCount} 页`;
                        return (
                          <tr
                            key={paper.id}
                            className={[
                              'group transition-colors',
                              checked ? 'bg-[var(--ts-accent-soft)]' : 'hover:bg-ts-surface-elevated/40',
                            ].join(' ')}
                          >
                            <td className="px-3 py-3.5 text-center align-middle">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleRow(paper.id)}
                                aria-label={`选择 ${paper.title}`}
                                className="size-4 cursor-pointer rounded accent-[#2558D4]"
                              />
                            </td>
                            <td className="px-1 py-3.5 text-center align-middle">
                              <button
                                type="button"
                                onClick={() => onToggleStar(paper)}
                                aria-label={paper.starred ? '取消星标' : '加星标'}
                                className={[
                                  'grid size-7 place-items-center rounded-full transition',
                                  paper.starred
                                    ? 'text-amber-500'
                                    : 'text-ts-muted/45 hover:text-amber-500',
                                ].join(' ')}
                              >
                                <Star size={14} fill={paper.starred ? 'currentColor' : 'none'} />
                              </button>
                            </td>
                            <td className="min-w-0 px-3 py-3.5 align-middle">
                              <button
                                type="button"
                                onClick={() => onOpenPaper(paper)}
                                title={paper.title}
                                className="block w-full truncate text-left text-[13.5px] font-semibold leading-snug text-ts-ink hover:text-[var(--ts-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                              >
                                {paper.title}
                              </button>
                              <div className="mt-1 flex min-w-0 items-center gap-x-1.5 overflow-hidden whitespace-nowrap text-xs text-ts-muted">
                                {renderMetaSubRow(paper)}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3.5 align-middle">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => onChangeStatus(paper, nextReadingStatus(status))}
                                  title="切换状态"
                                  className={`rounded-full border px-2 py-0.5 text-xs font-medium transition hover:opacity-80 ${STATUS_BADGE_CLASSES[status]}`}
                                >
                                  {STATUS_LABELS[status]}
                                </button>
                                <span className="text-xs tabular-nums text-ts-muted">{pageLabel}</span>
                              </div>
                              {status !== 'unread' && (
                                <div className="mt-1.5 h-1 w-24 overflow-hidden rounded-full bg-ts-surface-elevated">
                                  <div
                                    className="h-full rounded-full"
                                    style={{
                                      width: `${pct}%`,
                                      backgroundColor: status === 'read' ? 'var(--ts-accent-2)' : 'var(--ts-accent)',
                                    }}
                                  />
                                </div>
                              )}
                            </td>
                            <td className="hidden whitespace-nowrap px-3 py-3.5 align-middle text-xs tabular-nums text-ts-muted md:table-cell">
                              {formatCompactDate(paper.lastReadAt)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3.5 text-right align-middle">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => onOpenPaper(paper)}
                                  className="liquid-btn-primary inline-flex min-h-7 items-center rounded-full px-3 text-xs font-semibold"
                                >
                                  阅读
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onEditPaper(paper)}
                                  aria-label={`编辑 ${paper.title}`}
                                  title="编辑"
                                  className="grid size-7 place-items-center rounded-full text-ts-body opacity-55 transition hover:bg-ts-surface-elevated hover:opacity-100 group-hover:opacity-90"
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onCitePaper(paper)}
                                  aria-label={`引用 ${paper.title}`}
                                  title="引用"
                                  className="grid size-7 place-items-center rounded-full text-ts-body opacity-55 transition hover:bg-ts-surface-elevated hover:opacity-100 group-hover:opacity-90"
                                >
                                  <Quote size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onRequestDeletePapers([paper])}
                                  aria-label={`删除 ${paper.title}`}
                                  title="删除"
                                  className="grid size-7 place-items-center rounded-full text-ts-body opacity-45 transition hover:bg-rose-500/10 hover:text-rose-500 hover:opacity-100 group-hover:opacity-85"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </m.div>

              {/* Mobile compact cards */}
              <div className="space-y-2.5 sm:hidden">
                {visiblePapers.map((paper, index) => {
                  const checked = selectedIds.has(paper.id);
                  const status = getEffectiveStatus(paper);
                  const pageLabel = status === 'reading'
                    ? `${paper.lastPage}/${paper.pageCount}`
                    : `${paper.pageCount} 页`;
                  return (
                    <m.article
                      key={paper.id}
                      {...cardRiseProps(reduceMotion, index + 1, { inView: index >= 4, distance: 16, step: 0.04, maxDelay: 0.2 })}
                      className={`liquid-card space-y-2 rounded-2xl p-3.5 ${checked ? 'ring-1 ring-[var(--ts-accent)]' : ''}`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRow(paper.id)}
                          aria-label={`选择 ${paper.title}`}
                          className="mt-1 size-4 shrink-0 rounded accent-[#2558D4]"
                        />
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => onOpenPaper(paper)}
                            className="line-clamp-2 text-left text-[13.5px] font-semibold leading-snug text-ts-ink"
                          >
                            {paper.title}
                          </button>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ts-muted">
                            {renderMetaSubRow(paper)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onToggleStar(paper)}
                          aria-label={paper.starred ? '取消星标' : '加星标'}
                          className={`shrink-0 ${paper.starred ? 'text-amber-500' : 'text-ts-muted/45'}`}
                        >
                          <Star size={15} fill={paper.starred ? 'currentColor' : 'none'} />
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-t border-ts-hairline/50 pt-2">
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => onChangeStatus(paper, nextReadingStatus(status))}
                            className={`rounded-full border px-2 py-0.5 font-medium ${STATUS_BADGE_CLASSES[status]}`}
                          >
                            {STATUS_LABELS[status]}
                          </button>
                          <span className="tabular-nums text-ts-muted">{pageLabel}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenPaper(paper)}
                            className="liquid-btn-primary rounded-full px-3 py-1 text-xs font-semibold"
                          >
                            阅读
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditPaper(paper)}
                            aria-label="编辑"
                            className="rounded-full px-2.5 py-1 text-xs text-ts-body hover:bg-ts-surface-elevated"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestDeletePapers([paper])}
                            aria-label="删除"
                            className="rounded-full px-2 py-1 text-xs text-rose-500 hover:bg-rose-500/10"
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    </m.article>
                  );
                })}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
};
