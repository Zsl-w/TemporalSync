import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Clock,
  FileUp,
  Globe2,
  Loader2,
  Lock,
  Quote,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { cardRiseProps } from '../../../lib/motion';
import { SAMPLE_PAPERS, type SamplePaperPreset, type StoredPaper } from '../types';

interface PaperLibraryProps {
  papers: StoredPaper[];
  isImporting: boolean;
  importError: string | null;
  onUploadFile: (file: File) => void;
  onImportIdentifier: (query: string) => void;
  onOpenPaper: (paper: StoredPaper) => void;
  onCitePaper: (paper: StoredPaper) => void;
  onDeletePaper: (id: string) => void;
  onLock?: () => void;
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export const PaperLibrary: React.FC<PaperLibraryProps> = ({
  papers,
  isImporting,
  importError,
  onUploadFile,
  onImportIdentifier,
  onOpenPaper,
  onCitePaper,
  onDeletePaper,
  onLock,
}) => {
  const reduceMotion = useReducedMotion();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [identifier, setIdentifier] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const handleFileChange = (files: FileList | null) => {
    const file = files?.[0];
    if (file) onUploadFile(file);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!identifier.trim() || isImporting) return;
    onImportIdentifier(identifier.trim());
  };

  const handleSampleClick = (preset: SamplePaperPreset) => {
    if (isImporting) return;
    onImportIdentifier(preset.identifier);
  };

  return (
    <div className="immersive-section pb-14 text-left">
      <header className="border-b border-ts-hairline/70 pb-5 pt-1 sm:pb-6 sm:pt-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="inline-flex items-center gap-2.5 font-editorial text-3xl font-medium tracking-[-0.025em] text-ts-ink sm:text-4xl lg:text-[2.625rem]">
              <BookOpen size={24} aria-hidden="true" className="text-[var(--ts-accent)]" />
              <span>Paper Reader</span>
            </h1>
            <p className="mt-1.5 text-sm text-ts-muted sm:text-base">
              Read academic PDFs with bilingual translation, AI guide, mind map, highlights, and offline IndexedDB storage.
            </p>
          </div>
          {onLock && (
            <button
              type="button"
              onClick={onLock}
              className="liquid-btn inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-ts-body hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              title="Lock Paper Reader"
            >
              <Lock size={14} aria-hidden="true" />
              <span>Lock</span>
            </button>
          )}
        </div>
      </header>

      <section className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-12" aria-label="Import literature">
        {/* Local PDF Upload Dropzone */}
        <m.div
          {...cardRiseProps(reduceMotion, 0)}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFileChange(e.dataTransfer.files);
          }}
          className={[
            'liquid-card flex flex-col justify-between rounded-3xl p-5 transition-colors lg:col-span-6',
            isDragging ? 'ring-2 ring-[var(--ts-accent)]' : '',
          ].join(' ')}
        >
          <div className="flex items-start gap-3.5">
            <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-ts-hairline/70 bg-ts-surface-elevated/60 text-[var(--ts-accent)]">
              <FileUp size={20} aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-ts-ink">Upload Local PDF</h2>
              <p className="mt-1 text-xs leading-relaxed text-ts-muted">
                Drag and drop a PDF file here or choose from your device (up to 50 MB). Stored locally in your browser.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono text-[11px] text-ts-muted">Offline · IndexedDB · Zero upload</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(e) => {
                handleFileChange(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="liquid-btn-primary inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
            >
              {isImporting ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} aria-hidden="true" />}
              <span>Choose PDF</span>
            </button>
          </div>
        </m.div>

        {/* arXiv / DOI Import */}
        <m.form
          {...cardRiseProps(reduceMotion, 1)}
          onSubmit={handleSubmit}
          className="liquid-card flex flex-col justify-between rounded-3xl p-5 lg:col-span-6"
        >
          <div className="flex items-start gap-3.5">
            <div className="grid size-11 shrink-0 place-items-center rounded-2xl border border-ts-hairline/70 bg-ts-surface-elevated/60 text-[var(--ts-accent-2)]">
              <Globe2 size={20} aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-ts-ink">Import by arXiv ID or DOI</h2>
              <p className="mt-1 text-xs leading-relaxed text-ts-muted">
                Fetch open-access PDFs &amp; BibTeX metadata directly from arXiv, CrossRef, OpenAlex, and PLoS ONE.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <label htmlFor="paper-identifier-input" className="sr-only">arXiv ID or DOI</label>
            <input
              id="paper-identifier-input"
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="arXiv ID or DOI (e.g. 1706.03762)"
              disabled={isImporting}
              className="liquid-input min-h-10 flex-1 rounded-full px-4 text-xs text-ts-ink placeholder:text-ts-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            />
            <button
              type="submit"
              disabled={isImporting || !identifier.trim()}
              className="liquid-btn-primary inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
            >
              {isImporting ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} aria-hidden="true" />}
              <span>Import</span>
            </button>
          </div>
        </m.form>
      </section>

      {importError && (
        <div role="alert" className="liquid-popover mt-4 rounded-2xl border border-rose-500/35 px-4 py-3 text-xs font-medium text-ts-ink">
          {importError}
        </div>
      )}

      {/* Quick-Start Sample Papers */}
      <section className="mt-7" aria-label="Sample papers">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 font-editorial text-lg font-medium text-ts-ink">
            <Sparkles size={16} className="text-[var(--ts-accent)]" aria-hidden="true" />
            <span>Quick-Start Samples</span>
          </h2>
          <span className="text-xs text-ts-muted">One-click open-access demo</span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {SAMPLE_PAPERS.map((sample, index) => (
            <m.button
              key={sample.id}
              {...cardRiseProps(reduceMotion, index + 2, { inView: true })}
              type="button"
              disabled={isImporting}
              onClick={() => handleSampleClick(sample)}
              className="liquid-card group block w-full rounded-2xl p-4 text-left transition hover:-translate-y-0.5 disabled:opacity-60"
            >
              <div className="flex h-full flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full border border-ts-hairline/80 bg-ts-surface-elevated/60 px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ts-accent)]">
                      {sample.tag}
                    </span>
                    <span className="font-mono text-[11px] text-ts-muted">{sample.year}</span>
                  </div>
                  <h3 className="mt-2.5 line-clamp-2 text-sm font-semibold leading-snug text-ts-ink group-hover:text-[var(--ts-accent)]">
                    {sample.title}
                  </h3>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-xs text-ts-muted">
                  <span className="truncate">{sample.authors} · {sample.venue}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-medium text-ts-ink">
                    Open <ArrowRight size={12} aria-hidden="true" />
                  </span>
                </div>
              </div>
            </m.button>
          ))}
        </div>
      </section>

      {/* Recent Reading Library */}
      <section className="mt-8" aria-label="Recent reading">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 font-editorial text-lg font-medium text-ts-ink">
            <Clock size={16} className="text-[var(--ts-accent-2)]" aria-hidden="true" />
            <span>Recent Reading</span>
          </h2>
          <span className="font-mono text-xs text-ts-muted">{papers.length} {papers.length === 1 ? 'paper' : 'papers'}</span>
        </div>

        {papers.length === 0 ? (
          <m.div {...cardRiseProps(reduceMotion, 0, { inView: true })} className="liquid-card mt-3 rounded-3xl p-8 text-center">
            <p className="text-sm font-medium text-ts-ink">No saved papers yet</p>
            <p className="mt-1 text-xs text-ts-muted">
              Upload a local PDF, import an arXiv ID / DOI, or click a sample paper above to open the reader workbench.
            </p>
          </m.div>
        ) : (
          <m.div {...cardRiseProps(reduceMotion, 0, { inView: true })} className="liquid-card mt-3 overflow-hidden rounded-3xl">
            {/* Mobile compact cards */}
            <div className="divide-y divide-ts-hairline/55 sm:hidden">
              {papers.map((paper) => (
                <div key={paper.id} className="p-4">
                  <button
                    type="button"
                    onClick={() => onOpenPaper(paper)}
                    className="line-clamp-2 text-left text-sm font-medium text-ts-ink hover:text-[var(--ts-accent)]"
                  >
                    {paper.title}
                  </button>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-ts-muted">
                    <span className="rounded-full border border-ts-hairline/75 px-2 py-0.5 font-mono">
                      {paper.venue || paper.source.toUpperCase()}
                    </span>
                    <span className="font-mono">p.{paper.lastPage}/{paper.pageCount}</span>
                    <span>{formatRelativeDate(paper.lastReadAt)}</span>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper)}
                      className="liquid-btn-primary inline-flex min-h-8 items-center rounded-full px-3.5 text-xs font-semibold"
                    >
                      Read
                    </button>
                    <button
                      type="button"
                      onClick={() => onCitePaper(paper)}
                      aria-label={`Cite ${paper.title}`}
                      className="liquid-pill inline-flex min-h-8 items-center gap-1 rounded-full px-3 text-xs text-ts-muted hover:text-ts-ink"
                    >
                      <Quote size={12} />
                      <span>Cite</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePaper(paper.id)}
                      aria-label={`Delete ${paper.title}`}
                      className="liquid-pill ml-auto grid size-8 place-items-center rounded-full text-ts-muted hover:text-rose-500"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-ts-hairline/70 text-[11px] font-semibold uppercase tracking-wider text-ts-muted">
                    <th className="px-4 py-3">Title</th>
                    <th className="hidden px-3 py-3 sm:table-cell">Source</th>
                    <th className="hidden px-3 py-3 md:table-cell">Progress</th>
                    <th className="hidden px-3 py-3 md:table-cell">Last Read</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ts-hairline/55">
                  {papers.map((paper) => (
                    <tr key={paper.id} className="group transition-colors hover:bg-ts-surface-elevated/35">
                      <td className="max-w-[360px] px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onOpenPaper(paper)}
                          className="line-clamp-2 text-left font-medium text-ts-ink hover:text-[var(--ts-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                        >
                          {paper.title}
                        </button>
                        {paper.authors.length > 0 && (
                          <p className="mt-0.5 truncate text-[11px] text-ts-muted">{paper.authors.slice(0, 3).join(', ')}</p>
                        )}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-3 text-xs text-ts-muted sm:table-cell">
                        <span className="rounded-full border border-ts-hairline/75 px-2.5 py-0.5 font-mono text-[11px]">
                          {paper.venue || paper.source.toUpperCase()}
                        </span>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-3 font-mono text-xs text-ts-muted md:table-cell">
                        p.{paper.lastPage} / {paper.pageCount}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-3 text-xs text-ts-muted md:table-cell">
                        {formatRelativeDate(paper.lastReadAt)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenPaper(paper)}
                            className="liquid-btn-primary inline-flex min-h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold"
                          >
                            Read
                          </button>
                          <button
                            type="button"
                            onClick={() => onCitePaper(paper)}
                            aria-label={`Cite ${paper.title}`}
                            title="Cite / BibTeX"
                            className="liquid-pill grid size-8 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
                          >
                            <Quote size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeletePaper(paper.id)}
                            aria-label={`Delete ${paper.title}`}
                            title="Delete from library"
                            className="liquid-pill grid size-8 place-items-center rounded-full text-ts-muted hover:text-rose-500"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </m.div>
        )}
      </section>
    </div>
  );
};
