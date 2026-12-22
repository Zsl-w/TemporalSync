import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';

export interface BlogTagItem {
  name: string;
  count: number;
}

export interface BlogTagNavProps {
  tags: BlogTagItem[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  totalCount: number;
  filteredCount: number;
}

const VISIBLE_TAG_LIMIT = 6;

const CHIP_BASE_CLASS =
  'blog-tag-chip inline-flex min-h-10 sm:min-h-9 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full px-3.5 text-xs sm:text-[13px] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary focus-visible:ring-offset-2 focus-visible:ring-offset-ts-canvas motion-reduce:transition-none';

export function BlogTagNav({
  tags,
  selectedTag,
  onSelectTag,
  totalCount,
  filteredCount,
}: BlogTagNavProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const popoverId = useId();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [query, setQuery] = useState('');

  const { visibleTags, hiddenCount } = useMemo(() => {
    const base = tags.slice(0, VISIBLE_TAG_LIMIT);
    const hidden = Math.max(0, tags.length - base.length);
    if (!selectedTag) {
      return { visibleTags: base, hiddenCount: hidden };
    }
    if (base.some((tag) => tag.name === selectedTag)) {
      return { visibleTags: base, hiddenCount: hidden };
    }
    const activeItem = tags.find((tag) => tag.name === selectedTag);
    if (!activeItem) {
      return { visibleTags: base, hiddenCount: hidden };
    }
    const promoted = base.length >= VISIBLE_TAG_LIMIT
      ? [...base.slice(0, VISIBLE_TAG_LIMIT - 1), activeItem]
      : [...base, activeItem];
    return {
      visibleTags: promoted,
      hiddenCount: Math.max(0, tags.length - promoted.length),
    };
  }, [tags, selectedTag]);

  const matchingTags = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return tags;
    return tags.filter((tag) => tag.name.toLowerCase().includes(trimmed));
  }, [tags, query]);

  useEffect(() => {
    if (hiddenCount === 0 && popoverOpen) {
      setPopoverOpen(false);
      setQuery('');
    }
  }, [hiddenCount, popoverOpen]);

  useEffect(() => {
    if (!popoverOpen) return;
    inputRef.current?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setPopoverOpen(false);
        setQuery('');
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
        setQuery('');
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [popoverOpen]);

  if (tags.length === 0) {
    return null;
  }

  return (
    <div ref={containerRef} className="relative mt-3">
      <div className="flex items-center gap-2">
        <div
          role="group"
          aria-label="Post tags"
          className="blog-tag-list hide-scrollbar -mx-1 flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto px-1 py-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
        >
          <button
            type="button"
            aria-pressed={selectedTag === null}
            onClick={() => onSelectTag(null)}
            className={selectedTag === null ? `${CHIP_BASE_CLASS} blog-tag-chip-active` : CHIP_BASE_CLASS}
          >
            All
          </button>
          {visibleTags.map((item) => {
            const active = selectedTag === item.name;
            return (
              <button
                key={`tag:${item.name}`}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectTag(active ? null : item.name)}
                className={active ? `${CHIP_BASE_CLASS} blog-tag-chip-active` : CHIP_BASE_CLASS}
              >
                {item.name}
              </button>
            );
          })}
        </div>

        {hiddenCount > 0 && (
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={popoverOpen}
            aria-controls={popoverId}
            onClick={() => setPopoverOpen((open) => !open)}
            className={`${CHIP_BASE_CLASS} gap-1.5 ${
              popoverOpen
                ? 'border-[var(--liquid-rim-hover)] bg-[var(--liquid-hover-bg)] text-ts-ink'
                : ''
            }`}
          >
            <span>More</span>
            <span className="tabular-nums text-[11px] opacity-75">+{hiddenCount}</span>
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={`transition-transform duration-150 ${popoverOpen ? 'rotate-180' : ''}`}
            />
          </button>
        )}
      </div>

      {popoverOpen && hiddenCount > 0 && (
        <div
          id={popoverId}
          role="dialog"
          aria-label="All post tags"
          className="liquid-popover absolute left-0 top-[calc(100%+0.5rem)] z-30 w-full max-w-[440px] rounded-2xl p-3.5"
        >
          <div className="relative">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ts-muted"
            />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search tags..."
              aria-label="Search tags"
              className="liquid-input h-9 w-full rounded-full pl-9 pr-8 text-xs text-ts-ink placeholder:text-ts-muted sm:text-[13px]"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear tag search"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-ts-muted hover:bg-[var(--liquid-hover-bg)] hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          {matchingTags.length === 0 ? (
            <p className="py-4 text-center text-xs text-ts-muted">No matching tags</p>
          ) : (
            <div className="mt-2.5 flex max-h-60 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
              {matchingTags.map((item) => {
                const active = selectedTag === item.name;
                return (
                  <button
                    key={`popover-tag:${item.name}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      onSelectTag(active ? null : item.name);
                      setQuery('');
                      setPopoverOpen(false);
                    }}
                    className={
                      active
                        ? `${CHIP_BASE_CLASS} blog-tag-chip-active min-h-8 px-3 text-xs`
                        : `${CHIP_BASE_CLASS} min-h-8 px-3 text-xs`
                    }
                  >
                    <span>{item.name}</span>
                    <span className="ml-1.5 tabular-nums text-[11px] opacity-70">{item.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {selectedTag !== null && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ts-muted">
          <span aria-live="polite" className="tabular-nums">
            {filteredCount} of {totalCount} {totalCount === 1 ? 'post' : 'posts'}
          </span>
          <span aria-hidden="true" className="text-ts-muted-soft">
            ·
          </span>
          <button
            type="button"
            onClick={() => onSelectTag(null)}
            className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-ts-muted transition-colors duration-150 hover:bg-[var(--liquid-hover-bg)] hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary focus-visible:ring-offset-2 focus-visible:ring-offset-ts-canvas motion-reduce:transition-none"
          >
            <X size={13} aria-hidden="true" />
            <span>Clear</span>
          </button>
        </div>
      )}
    </div>
  );
}
