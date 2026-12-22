import React, { useEffect, useRef, useState } from 'react';
import { ChevronsUpDown, FileUp, Loader2, X } from 'lucide-react';
import type { PaperCollection } from '../types';

export interface ImportPresetOptions {
  collectionIds: string[];
  tags: string[];
}

interface ImportPaperDialogProps {
  isOpen: boolean;
  collections: PaperCollection[];
  isImporting: boolean;
  onClose: () => void;
  onImportIdentifier: (query: string, options: ImportPresetOptions) => void;
  onUploadFiles: (files: File[], options: ImportPresetOptions) => void;
}

function parseTagsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export const ImportPaperDialog: React.FC<ImportPaperDialogProps> = ({
  isOpen,
  collections,
  isImporting,
  onClose,
  onImportIdentifier,
  onUploadFiles,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pressedOutsideRef = useRef(false);
  const [identifier, setIdentifier] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [tagsText, setTagsText] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      onClose();
    };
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

  const currentOptions = (): ImportPresetOptions => ({
    collectionIds: collectionId ? [collectionId] : [],
    tags: parseTagsInput(tagsText),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = identifier.trim();
    if (!trimmed || isImporting) return;
    onImportIdentifier(trimmed, currentOptions());
    setIdentifier('');
    setTagsText('');
    onClose();
  };

  const handleFilePick = (files: FileList | null) => {
    if (!files?.length) return;
    onUploadFiles(Array.from(files), currentOptions());
    setTagsText('');
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="import-dialog-title"
      className="ts-native-dialog w-[460px]"
    >
      <div className="liquid-card rounded-3xl p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h1 id="import-dialog-title" className="font-editorial text-xl font-medium text-ts-ink">
            导入文献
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

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label htmlFor="import-doi-input" className="mb-1.5 block text-xs font-medium text-ts-body">
              DOI / arXiv ID
            </label>
            <div className="flex gap-2">
              <input
                id="import-doi-input"
                type="text"
                autoFocus
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="10.1212/... 或 1706.03762"
                className="liquid-input min-h-10 min-w-0 flex-1 rounded-xl px-3 text-xs text-ts-ink placeholder:text-ts-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              />
              <button
                type="submit"
                disabled={isImporting || !identifier.trim()}
                className="liquid-btn-primary inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
              >
                {isImporting && <Loader2 size={13} className="animate-spin" />}
                <span>导入</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="import-col-select" className="mb-1 block text-xs font-medium text-ts-muted">
                分组
              </label>
              <div className="relative">
                <select
                  id="import-col-select"
                  value={collectionId}
                  onChange={(e) => setCollectionId(e.target.value)}
                  className="liquid-input min-h-9 w-full cursor-pointer appearance-none rounded-xl pl-3 pr-8 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                >
                  <option value="">未分组</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <ChevronsUpDown size={13} aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ts-muted" />
              </div>
            </div>
            <div>
              <label htmlFor="import-tags-input" className="mb-1 block text-xs font-medium text-ts-muted">
                标签
              </label>
              <input
                id="import-tags-input"
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="逗号分隔"
                className="liquid-input min-h-9 w-full rounded-xl px-3 text-xs text-ts-ink placeholder:text-ts-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              />
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-ts-hairline/60 pt-3.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              className="sr-only"
              onChange={(e) => {
                handleFilePick(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="liquid-btn inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-ts-ink"
            >
              <FileUp size={13} aria-hidden="true" />
              <span>选择本地 PDF</span>
            </button>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="text-xs text-ts-muted hover:text-ts-ink"
            >
              取消
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
};
