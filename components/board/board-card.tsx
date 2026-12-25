"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { renameBoard } from "@/lib/boards/actions";
import { SAVE_FAILED } from "@/lib/shared/messages";
import { ActionMenu } from "@/components/ui/action-menu";
import type { BoardRow } from "@/types";

export function BoardCard({
  board,
  canManage,
  isFirst,
  isLast,
  onMove,
  onRequestDelete,
}: {
  board: BoardRow;
  canManage: boolean;
  isFirst: boolean;
  isLast: boolean;
  onMove: (step: 1 | -1) => void;
  onRequestDelete: (boardId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(board.title);
  // The title the edit started from. A teammate can change the board's while the
  // input is open, and text nobody touched must not undo that.
  const startTitle = useRef(board.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Removing the focused input blurs it, which must not save once the rename
  // was cancelled or has finished, or while it is still saving.
  const canSubmit = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const refocusMenu = useRef(false);

  // After Enter or Escape, keyboard users go back to the menu they renamed
  // from, unless they have moved on in the meantime.
  useEffect(() => {
    if (editing || !refocusMenu.current) return;
    refocusMenu.current = false;
    if (document.activeElement === document.body) {
      menuRef.current?.querySelector("button")?.focus();
    }
  }, [editing]);

  function startEditing() {
    canSubmit.current = true;
    startTitle.current = board.title;
    setTitle(board.title);
    setError(null);
    setEditing(true);
  }

  function stopEditing() {
    canSubmit.current = false;
    setEditing(false);
    setError(null);
  }

  function submitRename() {
    if (!canSubmit.current) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Board title is required.");
      return;
    }
    if (trimmed === startTitle.current) {
      stopEditing();
      return;
    }

    canSubmit.current = false;
    startTransition(async () => {
      const formData = new FormData();
      formData.set("title", trimmed);
      try {
        const result = await renameBoard(board.id, {}, formData);
        if (!result.error) {
          stopEditing();
          return;
        }
        setError(result.error);
      } catch {
        setError(SAVE_FAILED);
      }
      canSubmit.current = true;
    });
  }

  const menuItems = [
    { label: "Rename", onSelect: startEditing },
    { label: "Move earlier", disabled: isFirst, onSelect: () => onMove(-1) },
    { label: "Move later", disabled: isLast, onSelect: () => onMove(1) },
    ...(canManage
      ? [
          {
            label: "Delete board",
            danger: true,
            onSelect: () => onRequestDelete(board.id),
          },
        ]
      : []),
  ];

  return (
    <div className="group relative rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-sm transition-shadow hover:shadow-md">
      {editing ? (
        <div className="space-y-2">
          <input
            autoFocus
            value={title}
            maxLength={80}
            readOnly={pending}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                if (event.nativeEvent.isComposing) return;
                // Saving can move focus to the menu trigger before the key press
                // ends, and the same Enter would then open the menu.
                event.preventDefault();
                refocusMenu.current = true;
                submitRename();
              } else if (event.key === "Escape") {
                refocusMenu.current = true;
                stopEditing();
              }
            }}
            onBlur={submitRename}
            aria-label="Rename board"
            className="w-full rounded-md border border-[var(--color-accent)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-focus-ring)]"
          />
          {error && (
            <p role="alert" className="text-sm text-[var(--color-danger)]">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          {/* The overlay makes the whole card open the board, without putting
              the buttons inside the link. */}
          <Link
            href={`/boards/${board.id}`}
            title={board.title}
            className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--color-text-primary)] after:absolute after:inset-0 after:rounded-lg focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-[var(--color-accent)]"
          >
            {board.title}
          </Link>
          <div ref={menuRef} className="relative flex shrink-0 gap-0.5">
            <ActionMenu
              label={`Actions for ${board.title}`}
              items={menuItems}
            />
            {canManage && (
              <button
                type="button"
                aria-label={`Delete ${board.title}`}
                onClick={() => onRequestDelete(board.id)}
                className="shrink-0 rounded p-1 text-[var(--color-text-secondary)] opacity-0 transition-opacity hover:text-[var(--color-danger)] focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-danger)] group-hover:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h18" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                  <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <line x1="10" x2="10" y1="11" y2="17" />
                  <line x1="14" x2="14" y1="11" y2="17" />
                </svg>
              </button>
            )}
          </div>
        </div>
      )}

      {pending && !editing && (
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
          Saving…
        </p>
      )}
    </div>
  );
}
