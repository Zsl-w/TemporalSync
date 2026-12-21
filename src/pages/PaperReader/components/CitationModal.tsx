import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Quote, X } from 'lucide-react';
import { formatCitation, type CitationStyle } from '../../../../shared/reader-validation';
import type { StoredPaper } from '../types';

interface CitationModalProps {
  paper: StoredPaper | null;
  onClose: () => void;
}

const STYLES: { key: CitationStyle; label: string }[] = [
  { key: 'bibtex', label: 'BibTeX' },
  { key: 'apa', label: 'APA' },
  { key: 'ieee', label: 'IEEE' },
  { key: 'gbt7714', label: 'GB/T 7714' },
];

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const CitationModal: React.FC<CitationModalProps> = ({ paper, onClose }) => {
  const [style, setStyle] = useState<CitationStyle>('bibtex');
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!paper) return;
    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      prevFocusRef.current?.focus();
    };
  }, [paper, onClose]);

  if (!paper) return null;
  const formatted = formatCitation(paper, style);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be restricted in headless contexts.
    }
  };

  const handleDownloadBib = () => {
    const bib = formatCitation(paper, 'bibtex');
    const blob = new Blob([bib], { type: 'application/x-bibtex;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${paper.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'citation'}.bib`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="citation-modal-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="liquid-card w-full max-w-xl rounded-3xl p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="citation-modal-title" className="inline-flex items-center gap-2 font-editorial text-xl font-medium text-ts-ink">
              <Quote size={18} className="text-[var(--ts-accent)]" aria-hidden="true" />
              <span>Cite Paper</span>
            </h2>
            <p className="mt-1 line-clamp-1 text-xs text-ts-muted">{paper.title}</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close citation dialog"
            className="liquid-pill grid size-9 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="liquid-segment mt-4 inline-flex flex-wrap gap-1 rounded-full p-1" role="tablist" aria-label="Citation styles">
          {STYLES.map((item) => {
            const active = item.key === style;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => { setStyle(item.key); setCopied(false); }}
                className={`liquid-pill min-h-9 rounded-full px-3.5 text-xs font-medium ${active ? 'liquid-pill-active text-ts-ink' : ''}`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <pre className="mt-4 max-h-60 overflow-auto rounded-2xl border border-ts-hairline/75 bg-ts-surface-elevated/55 p-4 font-mono text-xs leading-relaxed text-ts-body whitespace-pre-wrap break-words">
          {formatted}
        </pre>

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleDownloadBib}
            className="liquid-btn inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-medium text-ts-ink"
          >
            <Download size={14} aria-hidden="true" />
            <span>Download .bib</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="liquid-btn-primary inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            <span>{copied ? 'Copied' : 'Copy Citation'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
