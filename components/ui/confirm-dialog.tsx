"use client";

import { useEffect, useId, useRef } from "react";
import FocusTrap from "focus-trap-react";

// Asks before a destructive action. Once confirmed it cannot be dismissed until
// the action settles.
export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  pendingLabel,
  pending,
  error,
  onCancel,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  pendingLabel: string;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  children: React.ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Claims Escape before anything behind the dialog can act on it.
  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!pending) onCancel();
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, pending, onCancel]);

  if (!open) return null;

  return (
    <FocusTrap
      focusTrapOptions={{
        allowOutsideClick: true,
        escapeDeactivates: false,
        returnFocusOnDeactivate: true,
        initialFocus: () => cancelRef.current ?? false,
        // Both buttons are disabled while pending.
        fallbackFocus: () => dialogRef.current!,
      }}
    >
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        style={{ backgroundColor: "var(--color-overlay)" }}
        onClick={pending ? undefined : onCancel}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="w-full max-w-sm rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-xl focus:outline-none"
          onClick={(event) => event.stopPropagation()}
        >
          <h2
            id={titleId}
            className="text-base font-semibold text-[var(--color-text-primary)]"
          >
            {title}
          </h2>
          <div className="mt-2 break-words text-sm text-[var(--color-text-secondary)]">
            {children}
          </div>

          {error && (
            <p role="alert" className="mt-3 text-sm text-[var(--color-danger)]">
              {error}
            </p>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              ref={cancelRef}
              type="button"
              disabled={pending}
              onClick={onCancel}
              className="rounded-md border border-[var(--color-border)] px-4 py-2 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-raised)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={onConfirm}
              className="rounded-md bg-[var(--color-danger)] px-4 py-2 text-sm font-medium text-[var(--color-on-danger)] transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[var(--color-danger)] focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? pendingLabel : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </FocusTrap>
  );
}
