import React, { useEffect, useState } from 'react';
import { BookMarked, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { GlossaryTerm, PaperGlossary } from '../types';

interface GlossaryModalProps {
  isOpen: boolean;
  glossary?: PaperGlossary;
  isGenerating: boolean;
  onClose: () => void;
  onSaveGlossary: (next: PaperGlossary) => void;
  onRegenerate: () => void;
}

export const GlossaryModal: React.FC<GlossaryModalProps> = ({
  isOpen,
  glossary,
  isGenerating,
  onClose,
  onSaveGlossary,
  onRegenerate,
}) => {
  const [newEn, setNewEn] = useState('');
  const [newZh, setNewZh] = useState('');
  const [newAcronym, setNewAcronym] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const current: PaperGlossary = glossary ?? { domain: 'Scientific Literature', terms: [] };

  const handleUpdateTerm = (index: number, patch: Partial<GlossaryTerm>) => {
    const terms = current.terms.map((t, i) => (i === index ? { ...t, ...patch } : t));
    onSaveGlossary({ ...current, terms });
  };

  const handleDeleteTerm = (index: number) => {
    const terms = current.terms.filter((_, i) => i !== index);
    onSaveGlossary({ ...current, terms });
  };

  const handleAddTerm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEn.trim() || !newZh.trim()) return;
    const term: GlossaryTerm = {
      en: newEn.trim(),
      zh: newZh.trim(),
      ...(newAcronym.trim() ? { acronym: newAcronym.trim() } : {}),
    };
    onSaveGlossary({ ...current, terms: [term, ...current.terms] });
    setNewEn('');
    setNewZh('');
    setNewAcronym('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="glossary-modal-title"
      onClick={onClose}
    >
      <div
        className="liquid-card flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="glossary-modal-title" className="inline-flex items-center gap-2 font-editorial text-xl font-medium text-ts-ink">
              <BookMarked size={18} className="text-[var(--ts-accent)]" aria-hidden="true" />
              <span>Domain Terminology Glossary</span>
            </h2>
            <p className="mt-1 text-xs text-ts-muted">
              Domain: <span className="font-medium text-ts-ink">{current.domain}</span> · Injected into every translation batch for paper-wide consistency.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close terminology glossary"
            className="liquid-pill grid size-9 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            <X size={16} />
          </button>
        </div>

        {/* Add term form */}
        <form onSubmit={handleAddTerm} className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            type="text"
            placeholder="English term"
            value={newEn}
            onChange={(e) => setNewEn(e.target.value)}
            className="liquid-input h-9 rounded-full px-3 text-xs text-ts-ink placeholder:text-ts-muted sm:col-span-5"
          />
          <input
            type="text"
            placeholder="中文译名"
            value={newZh}
            onChange={(e) => setNewZh(e.target.value)}
            className="liquid-input h-9 rounded-full px-3 text-xs text-ts-ink placeholder:text-ts-muted sm:col-span-4"
          />
          <input
            type="text"
            placeholder="Abbr."
            value={newAcronym}
            onChange={(e) => setNewAcronym(e.target.value)}
            className="liquid-input h-9 rounded-full px-3 font-mono text-xs text-ts-ink placeholder:text-ts-muted sm:col-span-2"
          />
          <button
            type="submit"
            disabled={!newEn.trim() || !newZh.trim()}
            aria-label="Add term"
            className="liquid-btn-primary grid h-9 place-items-center rounded-full text-xs font-semibold disabled:opacity-50 sm:col-span-1"
          >
            <Plus size={14} />
          </button>
        </form>

        {/* Terms table */}
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-2xl border border-ts-hairline/70">
          {current.terms.length === 0 ? (
            <div className="py-10 text-center text-xs text-ts-muted">
              {isGenerating ? 'Extracting domain terminology…' : 'No terminology extracted yet. Click Extract Terms or Translate a page.'}
            </div>
          ) : (
            <div className="divide-y divide-ts-hairline/55">
              {current.terms.map((term, idx) => (
                <div key={`${term.en}-${idx}`} className="grid grid-cols-12 items-center gap-2 px-3 py-2 text-xs">
                  <input
                    type="text"
                    aria-label={`English term ${idx + 1}`}
                    value={term.en}
                    onChange={(e) => handleUpdateTerm(idx, { en: e.target.value })}
                    className="col-span-5 bg-transparent font-medium text-ts-body focus:text-ts-ink focus:outline-none"
                  />
                  <input
                    type="text"
                    aria-label={`Chinese translation ${idx + 1}`}
                    value={term.zh}
                    onChange={(e) => handleUpdateTerm(idx, { zh: e.target.value })}
                    className="col-span-4 rounded-lg border border-transparent bg-ts-surface-elevated/40 px-2 py-1 text-ts-ink focus:border-[var(--ts-accent)] focus:outline-none"
                  />
                  <input
                    type="text"
                    aria-label={`Acronym ${idx + 1}`}
                    value={term.acronym ?? ''}
                    placeholder="—"
                    onChange={(e) => handleUpdateTerm(idx, { acronym: e.target.value || undefined })}
                    className="col-span-2 bg-transparent font-mono text-[11px] text-ts-muted focus:text-ts-ink focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={`Delete ${term.en}`}
                    onClick={() => handleDeleteTerm(idx)}
                    className="col-span-1 grid size-7 place-items-center rounded-full text-ts-muted hover:text-rose-500"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={isGenerating}
            onClick={onRegenerate}
            className="liquid-btn inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-xs font-medium text-ts-ink disabled:opacity-60"
          >
            {isGenerating ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} aria-hidden="true" />}
            <span>{current.terms.length ? 'Re-extract Terms' : 'Extract Terms'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="liquid-btn-primary inline-flex min-h-9 items-center rounded-full px-5 text-xs font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
