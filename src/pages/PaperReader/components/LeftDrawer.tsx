import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Highlighter, ListTree, PanelLeftClose, Search } from 'lucide-react';
import type { PdfDocumentProxy } from '../../../lib/pdfEngine';
import type { LeftDrawerTab, OutlineNode, PageTextData, PaperAnnotation } from '../types';

interface LeftDrawerProps {
  pdfDoc: PdfDocumentProxy;
  isOpen: boolean;
  activeTab: LeftDrawerTab;
  onTabChange: (tab: LeftDrawerTab) => void;
  onToggleOpen: (open: boolean) => void;
  outline: OutlineNode[];
  pagesText: PageTextData[];
  annotations: PaperAnnotation[];
  currentPage: number;
  onJumpToPage: (page: number) => void;
}

const PageThumbnail: React.FC<{
  pdfDoc: PdfDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  onClick: () => void;
}> = ({ pdfDoc, pageNumber, isActive, onClick }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(pageNumber <= 4);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '180px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: ReturnType<Awaited<ReturnType<PdfDocumentProxy['getPage']>>['render']> | null = null;
    (async () => {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled || !canvasRef.current) return;
      const base = page.getViewport({ scale: 1 });
      const scale = 156 / base.width;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderTask = page.render({ canvasContext: ctx, canvas, viewport });
      await renderTask.promise;
    })().catch(() => {
      // Ignore canceled thumbnail renders on scroll/unmount/switch.
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, visible]);

  return (
    <button
      ref={rootRef}
      type="button"
      onClick={onClick}
      className={[
        'flex w-full flex-col items-center gap-1.5 rounded-2xl border p-2 transition',
        isActive
          ? 'border-[var(--ts-accent)] bg-[var(--ts-accent)]/10'
          : 'border-ts-hairline/60 bg-ts-surface-elevated/30 hover:border-ts-hairline',
      ].join(' ')}
    >
      <canvas ref={canvasRef} className="max-w-full rounded-lg bg-white shadow-sm" />
      <span className="font-mono text-[11px] text-ts-muted">p.{pageNumber}</span>
    </button>
  );
};

const OutlineBranch: React.FC<{
  node: OutlineNode;
  depth: number;
  onJumpToPage: (page: number) => void;
}> = ({ node, depth, onJumpToPage }) => {
  const [expanded, setExpanded] = useState(depth < 1);
  const hasChildren = node.children.length > 0;

  return (
    <div>
      <div
        className="flex items-start gap-1 rounded-xl px-1.5 py-1 text-xs hover:bg-ts-surface-elevated/55"
        style={{ paddingLeft: `${depth * 12 + 6}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-label={expanded ? 'Collapse section' : 'Expand section'}
            className="mt-0.5 grid size-4 shrink-0 place-items-center text-ts-muted hover:text-ts-ink"
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="mt-0.5 size-4 shrink-0" />
        )}
        <button
          type="button"
          disabled={!node.page}
          onClick={() => node.page && onJumpToPage(node.page)}
          className="flex flex-1 items-start justify-between gap-2 text-left text-ts-body hover:text-ts-ink disabled:cursor-default"
        >
          <span className="line-clamp-2 leading-snug">{node.title}</span>
          {node.page && <span className="shrink-0 font-mono text-[10px] text-ts-muted">p.{node.page}</span>}
        </button>
      </div>
      {hasChildren && expanded && (
        <div>
          {node.children.map((child) => (
            <OutlineBranch key={child.id} node={child} depth={depth + 1} onJumpToPage={onJumpToPage} />
          ))}
        </div>
      )}
    </div>
  );
};

export const LeftDrawer: React.FC<LeftDrawerProps> = ({
  pdfDoc,
  isOpen,
  activeTab,
  onTabChange,
  onToggleOpen,
  outline,
  pagesText,
  annotations,
  currentPage,
  onJumpToPage,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: { pageNumber: number; snippet: string }[] = [];
    for (const page of pagesText) {
      const idx = page.text.toLowerCase().indexOf(q);
      if (idx !== -1) {
        const start = Math.max(0, idx - 36);
        const end = Math.min(page.text.length, idx + q.length + 72);
        results.push({
          pageNumber: page.pageNumber,
          snippet: `${start > 0 ? '…' : ''}${page.text.slice(start, end)}${end < page.text.length ? '…' : ''}`,
        });
      }
      if (results.length >= 40) break;
    }
    return results;
  }, [pagesText, searchQuery]);

  const tabs: { key: LeftDrawerTab; label: string; icon: React.ReactNode }[] = [
    { key: 'outline', label: 'Outline', icon: <ListTree size={15} /> },
    { key: 'thumbnails', label: 'Pages', icon: <FileText size={15} /> },
    { key: 'search', label: 'Search', icon: <Search size={15} /> },
    { key: 'notes', label: 'Marks', icon: <Highlighter size={15} /> },
  ];

  const activeLabel = tabs.find((t) => t.key === activeTab)?.label ?? 'Outline';

  return (
    <div className="flex h-full shrink-0 items-stretch gap-2">
      {/* Far-left vertical icon rail (symmetric with RightAssistantPanel) */}
      <div className="liquid-card hidden h-full w-11 shrink-0 flex-col items-center gap-1.5 rounded-2xl py-2 lg:flex" role="tablist" aria-label="Document navigation tabs">
        {tabs.map((tab) => {
          const active = isOpen && tab.key === activeTab;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                if (isOpen && tab.key === activeTab) onToggleOpen(false);
                else {
                  onTabChange(tab.key);
                  onToggleOpen(true);
                }
              }}
              title={tab.label}
              className={`liquid-pill flex w-9 flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[10px] font-medium ${active ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted hover:text-ts-ink'}`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {isOpen && (
        <aside className="liquid-card flex h-full w-72 max-w-[85vw] shrink-0 flex-col overflow-hidden rounded-2xl lg:w-60 lg:max-w-none" aria-label="Document navigation">
          {/* Mobile tab switcher inside slide-over */}
          <div className="flex items-center gap-1 border-b border-ts-hairline/70 p-2 lg:hidden" role="tablist" aria-label="Document navigation tabs">
            {tabs.map((tab) => {
              const active = tab.key === activeTab;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(tab.key)}
                  className={`liquid-pill flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium ${active ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted hover:text-ts-ink'}`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 border-b border-ts-hairline/70 px-3 py-2">
            <h2 className="font-display text-xs font-semibold uppercase tracking-wider text-ts-muted">
              {activeLabel}
            </h2>
            <button
              type="button"
              onClick={() => onToggleOpen(false)}
              aria-label="Collapse left sidebar"
              title="Collapse left sidebar"
              className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
            >
              <PanelLeftClose size={14} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {activeTab === 'outline' && (
          outline.length > 0 ? (
            <div className="space-y-0.5">
              {outline.map((node) => (
                <OutlineBranch key={node.id} node={node} depth={0} onJumpToPage={onJumpToPage} />
              ))}
            </div>
          ) : (
            <p className="px-2 py-6 text-center text-xs text-ts-muted">
              No embedded outline found in this PDF.
            </p>
          )
        )}

        {activeTab === 'thumbnails' && (
          <div className="space-y-2.5">
            {Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1).map((pageNum) => (
              <PageThumbnail
                key={pageNum}
                pdfDoc={pdfDoc}
                pageNumber={pageNum}
                isActive={currentPage === pageNum}
                onClick={() => onJumpToPage(pageNum)}
              />
            ))}
          </div>
        )}

        {activeTab === 'search' && (
          <div>
            <input
              type="search"
              aria-label="Search in paper text"
              placeholder="Search paper…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="liquid-input min-h-9 w-full rounded-xl px-3 text-xs text-ts-ink placeholder:text-ts-muted"
            />
            <div className="mt-2.5 space-y-2">
              {searchQuery.trim() && searchMatches.length === 0 && (
                <p className="py-4 text-center text-xs text-ts-muted">No matches found.</p>
              )}
              {searchMatches.map((match, idx) => (
                <button
                  key={`${match.pageNumber}-${idx}`}
                  type="button"
                  onClick={() => onJumpToPage(match.pageNumber)}
                  className="w-full rounded-xl border border-ts-hairline/65 bg-ts-surface-elevated/35 p-2 text-left text-xs hover:border-[var(--ts-accent)]"
                >
                  <span className="font-mono text-[10px] font-semibold text-[var(--ts-accent)]">Page {match.pageNumber}</span>
                  <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-ts-body">{match.snippet}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'notes' && (
          annotations.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-ts-muted">
              Select text on any PDF page to highlight, underline, or add a note.
            </p>
          ) : (
            <div className="space-y-2">
              {annotations.map((ann) => (
                <button
                  key={ann.id}
                  type="button"
                  onClick={() => onJumpToPage(ann.page)}
                  className="w-full rounded-xl border border-ts-hairline/65 bg-ts-surface-elevated/35 p-2.5 text-left hover:border-[var(--ts-accent)]"
                >
                  <div className="flex items-center justify-between text-[10px] text-ts-muted">
                    <span className="uppercase">{ann.type}</span>
                    <span className="font-mono">p.{ann.page}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-ts-ink">“{ann.quote}”</p>
                  {ann.note && <p className="mt-1 line-clamp-2 text-[11px] text-ts-muted">{ann.note}</p>}
                </button>
              ))}
            </div>
          )
        )}
          </div>
        </aside>
      )}
    </div>
  );
};
