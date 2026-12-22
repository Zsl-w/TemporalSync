import React, { useEffect, useRef } from 'react';

interface ConfirmDeleteDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDeleteDialog: React.FC<ConfirmDeleteDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = '删除',
  onCancel,
  onConfirm,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      cancelBtnRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => onCancel();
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
  }, [onCancel]);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="confirm-delete-title"
      className="ts-native-dialog w-[380px]"
    >
      <div className="liquid-card rounded-3xl p-5 sm:p-6">
        <h1 id="confirm-delete-title" className="text-base font-semibold text-ts-ink">
          {title}
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-ts-muted">{description}</p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            autoFocus
            onClick={() => dialogRef.current?.close()}
            className="liquid-btn min-h-9 rounded-full px-4 text-xs font-medium text-ts-ink"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              dialogRef.current?.close();
            }}
            className="min-h-9 rounded-full bg-rose-600 px-4 text-xs font-semibold text-white transition hover:bg-rose-500"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
};
