"use client";

import { useOptimistic, useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { deleteBoard, reorderBoard } from "@/lib/boards/actions";
import { placeBoard, positionForStep, sortBoards } from "@/lib/boards/order";
import { SAVE_FAILED } from "@/lib/shared/messages";
import { BoardCard } from "@/components/board/board-card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { BoardRow } from "@/types";

const MOVE_FAILED = "Couldn't move board. Your change was reverted.";

export function BoardList({
  boards,
  canManage,
}: {
  boards: BoardRow[];
  canManage: boolean;
}) {
  const [pendingDelete, setPendingDelete] = useState<BoardRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, startTransition] = useTransition();

  // Unsaved moves are replayed over whatever the server last sent, so a refresh
  // does not undo them, and a failed one drops out when its transition ends.
  const [shown, addMove] = useOptimistic(
    sortBoards(boards),
    (current, move: { id: string; position: number }) =>
      placeBoard(current, move.id, move.position),
  );
  const [moveError, setMoveError] = useState<string | null>(null);
  const [, startMove] = useTransition();

  function moveBoard(id: string, step: 1 | -1) {
    const position = positionForStep(shown, id, step);
    if (position === null) return;

    setMoveError(null);
    startMove(async () => {
      addMove({ id, position });
      try {
        const result = await reorderBoard(id, position);
        if (result.error) setMoveError(MOVE_FAILED);
      } catch {
        setMoveError(MOVE_FAILED);
      }
    });
  }

  function confirmDelete() {
    if (!pendingDelete) return;

    setDeleteError(null);
    startTransition(async () => {
      try {
        const result = await deleteBoard(pendingDelete.id);
        if (result.error) {
          setDeleteError(result.error);
          return;
        }
        setPendingDelete(null);
      } catch (error) {
        unstable_rethrow(error);
        setDeleteError(SAVE_FAILED);
      }
    });
  }

  return (
    <>
      {moveError && (
        <p role="alert" className="mb-3 text-sm text-[var(--color-danger)]">
          {moveError}
        </p>
      )}

      {shown.length > 0 ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((board, index) => (
            <li key={board.id} className="min-w-0">
              <BoardCard
                board={board}
                canManage={canManage}
                isFirst={index === 0}
                isLast={index === shown.length - 1}
                onMove={(step) => moveBoard(board.id, step)}
                onRequestDelete={() => setPendingDelete(board)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-md border border-dashed border-[var(--color-border)] px-4 py-6 text-center text-sm text-[var(--color-text-secondary)]">
          No boards yet — create your first board above.
        </p>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete board?"
        confirmLabel="Delete board"
        pendingLabel="Deleting…"
        pending={isDeleting}
        error={deleteError}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteError(null);
        }}
        onConfirm={confirmDelete}
      >
        Are you sure you want to delete{" "}
        <span className="font-medium text-[var(--color-text-primary)]">
          {pendingDelete?.title}
        </span>
        ? This will also delete all columns and cards inside it. This action
        cannot be undone.
      </ConfirmDialog>
    </>
  );
}
