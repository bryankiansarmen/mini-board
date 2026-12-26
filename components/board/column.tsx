"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { useDroppable } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { renameColumn } from "@/lib/columns/actions";
import { listTargetId } from "@/lib/board/dropTarget";
import { Card } from "@/components/board/card";
import { useDragReady } from "@/components/board/drag-ready-area";
import { CreateCardForm } from "@/components/board/create-card-form";
import { SAVE_FAILED } from "@/lib/shared/messages";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { CardBadges, CardRow, ColumnRow, MemberListItem } from "@/types";

export function Column({
  column,
  columns,
  isFirst,
  isLast,
  cards,
  totalCards,
  filterActive,
  badgesByCard,
  members,
  onRequestDelete,
  onOpenDetail,
  deleteCard,
  onDeletingCard,
  onRenamingCard,
  onMoveCard,
  onReorderCard,
  onMoveColumnLeft,
  onMoveColumnRight,
}: {
  column: ColumnRow;
  columns: ColumnRow[];
  isFirst: boolean;
  isLast: boolean;
  // The cards to show, which a filter can make fewer than the column holds.
  cards: CardRow[];
  totalCards: number;
  filterActive: boolean;
  badgesByCard: Record<string, CardBadges>;
  members: MemberListItem[];
  onRequestDelete: (columnId: string) => void;
  onOpenDetail: (cardId: string) => void;
  deleteCard: (cardId: string) => Promise<{ error?: string }>;
  onDeletingCard: (cardId: string, deleting: boolean) => void;
  // Must keep its identity between renders.
  onRenamingCard: (cardId: string, renaming: boolean) => void;
  onMoveCard: (cardId: string, targetColumnId: string) => void;
  onReorderCard: (cardId: string, direction: "up" | "down") => void;
  onMoveColumnLeft: () => void;
  onMoveColumnRight: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(column.title);
  // The title the edit started from. A teammate can change the column's while
  // the input is open, and text nobody touched must not undo that.
  const startTitle = useRef(column.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [cardToDelete, setCardToDelete] = useState<CardRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingCard, startDeleteCard] = useTransition();

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: column.id, disabled: { draggable: !useDragReady() } });

  // The card list is a drop target so cards can be dropped into empty columns
  // and between cards. Its id distinguishes this droppable from
  // the column's own sortable id in the drag-end handler.
  const { setNodeRef: setCardDropRef, isOver } = useDroppable({
    id: listTargetId(column.id),
  });

  // The form stays below the list, so a card added from it can land out of
  // sight. The flag keeps other changes from moving the list. The total also
  // changes when a filter hides the new card, which uses the flag up.
  const listRef = useRef<HTMLDivElement | null>(null);
  const revealNewCard = useRef(false);
  const lastCardId = cards.at(-1)?.id;

  useEffect(() => {
    if (!revealNewCard.current) return;
    revealNewCard.current = false;
    // Only the list: scrolling an element into view also scrolls whatever the
    // list is in.
    const list = listRef.current;
    list?.scrollTo({ top: list.scrollHeight });
  }, [lastCardId, totalCards]);

  const setListRef = useCallback(
    (list: HTMLDivElement | null) => {
      listRef.current = list;
      setCardDropRef(list);
    },
    [setCardDropRef],
  );

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  // While renaming, detach the drag listeners so typing in the input can't
  // accidentally start a drag or trigger the keyboard sensor.
  const handleProps = editing
    ? {}
    : { ref: setActivatorNodeRef, ...attributes, ...listeners };

  function startEditing() {
    startTitle.current = column.title;
    setTitle(column.title);
    setError(null);
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setTitle(column.title);
    setError(null);
  }

  function submitRename() {
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Column title is required.");
      return;
    }
    if (trimmed === startTitle.current) {
      cancelEditing();
      return;
    }

    startTransition(async () => {
      const formData = new FormData();
      formData.set("title", trimmed);
      try {
        const result = await renameColumn(column.id, {}, formData);
        if (result.error) {
          setError(result.error);
          return;
        }
        setEditing(false);
        setError(null);
      } catch {
        setError(SAVE_FAILED);
      }
    });
  }

  function confirmDeleteCard() {
    if (!cardToDelete) return;

    setDeleteError(null);
    onDeletingCard(cardToDelete.id, true);
    startDeleteCard(async () => {
      let failure: string | undefined;
      try {
        failure = (await deleteCard(cardToDelete.id)).error;
      } catch (error) {
        unstable_rethrow(error);
        failure = SAVE_FAILED;
      }
      if (failure) {
        onDeletingCard(cardToDelete.id, false);
        setDeleteError(failure);
        return;
      }
      setCardToDelete(null);
    });
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex max-h-full w-72 shrink-0 flex-col rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)]"
    >
      <div className="group flex items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-2.5">
        <div
          className="flex min-w-0 flex-1 items-center gap-2"
          onDoubleClick={!editing ? startEditing : undefined}
          {...handleProps}
        >
          {editing ? (
            <div className="flex-1 space-y-1">
              <input
                autoFocus
                value={title}
                maxLength={80}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") {
                    if (event.nativeEvent.isComposing) return;
                    submitRename();
                  } else if (event.key === "Escape") {
                    cancelEditing();
                  }
                }}
                onBlur={submitRename}
                aria-label="Rename column"
                className="w-full rounded-md border border-[var(--color-accent)] bg-[var(--color-surface)] px-2 py-1 text-sm text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-focus-ring)]"
              />
              {error && (
                <p role="alert" className="text-xs text-[var(--color-danger)]">
                  {error}
                </p>
              )}
            </div>
          ) : (
            <>
              <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--color-text-primary)]">
                {column.title}
              </h3>
              <span className="shrink-0 rounded bg-[var(--color-surface-raised)] px-1.5 py-0.5 text-xs text-[var(--color-text-secondary)]">
                {filterActive ? `${cards.length} of ${totalCards}` : totalCards}
              </span>
            </>
          )}
        </div>
        {!editing && (
          <div className="flex items-center gap-0.5 shrink-0">
            <ActionMenu
              label={`Actions for ${column.title}`}
              items={[
                { label: "Rename", onSelect: startEditing },
                {
                  label: "Move left",
                  disabled: isFirst,
                  onSelect: onMoveColumnLeft,
                },
                {
                  label: "Move right",
                  disabled: isLast,
                  onSelect: onMoveColumnRight,
                },
                {
                  label: "Delete column",
                  danger: true,
                  onSelect: () => onRequestDelete(column.id),
                },
              ]}
            />
            <button
              type="button"
              aria-label={`Delete ${column.title}`}
              onClick={() => onRequestDelete(column.id)}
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
          </div>
        )}
      </div>

      <div
        ref={setListRef}
        data-card-list
        className={`min-h-0 overflow-y-auto p-2 transition-colors ${
          isOver ? "bg-[var(--color-accent-ghost)]" : ""
        }`}
      >
        {cards.length === 0 ? (
          <div className="flex h-32 items-center justify-center rounded-md border-2 border-dashed border-[var(--color-border)]">
            <p className="px-2 text-center text-xs text-[var(--color-text-secondary)]">
              {filterActive ? "No matching cards" : "Drop cards here"}
            </p>
          </div>
        ) : (
          <SortableContext
            items={cards.map((card) => card.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-2">
              {cards.map((card, index) => (
                <Card
                  key={card.id}
                  card={card}
                  badges={badgesByCard[card.id]}
                  // The neighbor to move past may be hidden by the filter.
                  canMoveUp={!filterActive && index > 0}
                  canMoveDown={!filterActive && index < cards.length - 1}
                  columns={columns}
                  members={members}
                  onRequestDelete={(cardId) =>
                    setCardToDelete(cards.find((c) => c.id === cardId) ?? null)
                  }
                  onOpenDetail={onOpenDetail}
                  onRenaming={onRenamingCard}
                  onMoveCard={onMoveCard}
                  onReorderCard={onReorderCard}
                />
              ))}
            </div>
          </SortableContext>
        )}
      </div>

      <div className="shrink-0 px-2 pb-2">
        <CreateCardForm
          columnId={column.id}
          onRevealNext={(reveal) => {
            revealNewCard.current = reveal;
          }}
        />
      </div>

      {pending && !editing && (
        <p className="px-3 pb-2 text-xs text-[var(--color-text-secondary)]">
          Saving…
        </p>
      )}

      <ConfirmDialog
        open={cardToDelete !== null}
        title="Delete card?"
        confirmLabel="Delete card"
        pendingLabel="Deleting…"
        pending={isDeletingCard}
        error={deleteError}
        onCancel={() => {
          setCardToDelete(null);
          setDeleteError(null);
        }}
        onConfirm={confirmDeleteCard}
      >
        Are you sure you want to delete{" "}
        <span className="font-medium text-[var(--color-text-primary)]">
          {cardToDelete?.title}
        </span>
        ? <span className="block">This action cannot be undone.</span>
      </ConfirmDialog>
    </div>
  );
}
