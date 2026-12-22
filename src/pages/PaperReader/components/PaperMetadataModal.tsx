import React, { useEffect, useRef, useState } from 'react';
import { ChevronsUpDown, Loader2, Sparkles, X } from 'lucide-react';
import { resolvePaper } from '../../../services/readerService';
import { COLLECTION_COLOR_HEX, getEffectiveStatus } from '../libraryFilter';
import type { PaperCollection, ReadingStatus, StoredPaper } from '../types';

export interface PaperMetadataPatch {
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  readingStatus: ReadingStatus;
  collectionIds: string[];
  tags: string[];
  memo?: string;
  abstract?: string;
  bibtex?: string;
}

interface PaperMetadataModalProps {
  paper: StoredPaper | null;
  collections: PaperCollection[];
  onClose: () => void;
  onSave: (id: string, patch: PaperMetadataPatch) => void;
}

export const PaperMetadataModal: React.FC<PaperMetadataModalProps> = ({
  paper,
  collections,
  onClose,
  onSave,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const [title, setTitle] = useState('');
  const [authorsText, setAuthorsText] = useState('');
  const [yearText, setYearText] = useState('');
  const [venue, setVenue] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [arxivId, setArxivId] = useState('');
  const [status, setStatus] = useState<ReadingStatus>('unread');
  const [collectionIds, setCollectionIds] = useState<string[]>([]);
  const [tagsText, setTagsText] = useState('');
  const [memo, setMemo] = useState('');
  const [abstract, setAbstract] = useState('');
  const [enrichedBibtex, setEnrichedBibtex] = useState<string | undefined>(undefined);
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (paper) {
      setTitle(paper.title);
      setAuthorsText(paper.authors.join(', '));
      setYearText(paper.year ? String(paper.year) : '');
      setVenue(paper.venue ?? '');
      setIdentifier(paper.doi || paper.arxivId || '');
      setArxivId(paper.arxivId ?? '');
      setStatus(getEffectiveStatus(paper));
      setCollectionIds(paper.collectionIds ?? []);
      setTagsText((paper.tags ?? []).join(', '));
      setMemo(paper.memo ?? '');
      setAbstract(paper.abstract ?? '');
      setEnrichedBibtex(undefined);
      setEnrichError(null);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [paper]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => onClose();
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutsideRef.current = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutsideRef.current && isOutside(e) && !('closedBy' in HTMLDialogElement.prototype)) {
        dialog.close();
      }
      pressedOutsideRef.current = false;
    };
    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  const handleEnrich = async () => {
    const query = identifier.trim();
    if (!query || isEnriching) return;
    setIsEnriching(true);
    setEnrichError(null);
    try {
      const meta = await resolvePaper(query);
      if (meta.title) setTitle(meta.title);
      if (meta.authors.length) setAuthorsText(meta.authors.join(', '));
      if (meta.year) setYearText(String(meta.year));
      if (meta.venue) setVenue(meta.venue);
      if (meta.doi) setIdentifier(meta.doi);
      else if (meta.arxivId) setIdentifier(meta.arxivId);
      if (meta.arxivId) setArxivId(meta.arxivId);
      if (meta.abstract) setAbstract(meta.abstract);
      if (meta.bibtex) setEnrichedBibtex(meta.bibtex);
    } catch (error) {
      setEnrichError(error instanceof Error ? error.message : '补全失败');
    } finally {
      setIsEnriching(false);
    }
  };

  const toggleCollection = (id: string) => {
    setCollectionIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!paper) return;
    const rawId = identifier.trim();
    const isDoi = /^10\.\d{4,9}\//.test(rawId);
    const parsedYear = Number(yearText.trim());
    const patch: PaperMetadataPatch = {
      title: title.trim() || paper.title,
      authors: authorsText.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      year: Number.isInteger(parsedYear) && parsedYear >= 1800 && parsedYear <= 2100 ? parsedYear : undefined,
      venue: venue.trim() || undefined,
      doi: isDoi ? rawId : undefined,
      arxivId: !isDoi && rawId ? rawId : (arxivId.trim() || undefined),
      readingStatus: status,
      collectionIds,
      tags: Array.from(new Set(tagsText.split(/[,，]/).map((s) => s.trim()).filter(Boolean))),
      memo: memo.trim() || undefined,
      abstract: abstract.trim() || undefined,
      ...(enrichedBibtex ? { bibtex: enrichedBibtex } : {}),
    };
    onSave(paper.id, patch);
    dialogRef.current?.close();
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="meta-dialog-title"
      className="ts-native-dialog w-[560px]"
    >
      <div className="liquid-card max-h-[calc(100dvh-32px)] overflow-y-auto rounded-3xl p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h1 id="meta-dialog-title" className="font-editorial text-xl font-medium text-ts-ink">
            编辑元数据
          </h1>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="关闭"
            className="liquid-pill grid size-8 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label htmlFor="meta-doi-input" className="mb-1 block text-xs font-medium text-ts-muted">
              DOI / arXiv
            </label>
            <div className="flex gap-2">
              <input
                id="meta-doi-input"
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="10.xxxx/... 或 1706.03762"
                className="liquid-input min-h-9 min-w-0 flex-1 rounded-xl px-3 font-mono text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              />
              <button
                type="button"
                disabled={isEnriching || !identifier.trim()}
                onClick={() => void handleEnrich()}
                className="liquid-btn inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--ts-accent)] disabled:opacity-50"
              >
                {isEnriching ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                <span>自动补全</span>
              </button>
            </div>
            {enrichError && <p className="mt-1 text-xs text-rose-500">{enrichError}</p>}
          </div>

          <div>
            <label htmlFor="meta-title-input" className="mb-1 block text-xs font-medium text-ts-muted">
              标题
            </label>
            <input
              id="meta-title-input"
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="liquid-input min-h-9 w-full rounded-xl px-3 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="meta-authors-input" className="mb-1 block text-xs font-medium text-ts-muted">
                作者
              </label>
              <input
                id="meta-authors-input"
                type="text"
                value={authorsText}
                onChange={(e) => setAuthorsText(e.target.value)}
                placeholder="逗号分隔"
                className="liquid-input min-h-9 w-full rounded-xl px-3 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              />
            </div>
            <div>
              <label htmlFor="meta-year-input" className="mb-1 block text-xs font-medium text-ts-muted">
                年份
              </label>
              <input
                id="meta-year-input"
                type="number"
                value={yearText}
                onChange={(e) => setYearText(e.target.value)}
                className="liquid-input min-h-9 w-full rounded-xl px-3 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="meta-venue-input" className="mb-1 block text-xs font-medium text-ts-muted">
                期刊 / 会议
              </label>
              <input
                id="meta-venue-input"
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                className="liquid-input min-h-9 w-full rounded-xl px-3 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              />
            </div>
            <div>
              <label htmlFor="meta-status-select" className="mb-1 block text-xs font-medium text-ts-muted">
                状态
              </label>
              <div className="relative">
                <select
                  id="meta-status-select"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ReadingStatus)}
                  className="liquid-input min-h-9 w-full cursor-pointer appearance-none rounded-xl pl-3 pr-8 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                >
                  <option value="unread">未读</option>
                  <option value="reading">在读</option>
                  <option value="read">已读</option>
                </select>
                <ChevronsUpDown size={13} aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ts-muted" />
              </div>
            </div>
          </div>

          {collections.length > 0 && (
            <div>
              <span className="mb-1.5 block text-xs font-medium text-ts-muted">分组</span>
              <div className="flex flex-wrap gap-1.5">
                {collections.map((col) => {
                  const checked = collectionIds.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => toggleCollection(col.id)}
                      className={[
                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors',
                        checked
                          ? 'border-[var(--ts-accent-border)] bg-[var(--ts-accent-soft)] font-medium text-[var(--ts-accent)]'
                          : 'border-ts-hairline/75 bg-ts-surface-elevated/50 text-ts-body hover:text-ts-ink',
                      ].join(' ')}
                    >
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: COLLECTION_COLOR_HEX[col.color] }}
                      />
                      <span>{col.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="meta-tags-input" className="mb-1 block text-xs font-medium text-ts-muted">
              标签
            </label>
            <input
              id="meta-tags-input"
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="逗号分隔"
              className="liquid-input min-h-9 w-full rounded-xl px-3 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            />
          </div>

          <div>
            <label htmlFor="meta-memo-input" className="mb-1 block text-xs font-medium text-ts-muted">
              备注
            </label>
            <textarea
              id="meta-memo-input"
              rows={2}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="liquid-input w-full resize-none rounded-xl px-3 py-2 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="liquid-btn min-h-9 rounded-full px-4 text-xs font-medium text-ts-body"
            >
              取消
            </button>
            <button
              type="submit"
              className="liquid-btn-primary min-h-9 rounded-full px-5 text-xs font-semibold"
            >
              保存
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
};
