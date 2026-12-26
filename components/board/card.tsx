"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { updateCard } from "@/lib/cards/actions";
import {
  AssigneeAvatar,
  ChecklistBadge,
  CommentsBadge,
  DueDateChip,
  LabelBadge,
} from "@/components/board/card-meta";
import { useDragReady } from "@/components/board/drag-ready-area";
import { SAVE_FAILED } from "@/lib/shared/messages";
import { ActionMenu } from "@/components/ui/action-menu";
import type { CardBadges, CardRow, ColumnRow, MemberListItem } from "@/types";

export function Card({
  card,
  badges,
  canMoveUp,
  canMoveDown,
  columns,
  members,
  onRequestDelete,
  onOpenDetail,
  onRenaming,
  onMoveCard,
  onReorderCard,
}: {
  card: CardRow;
  badges: CardBadges | undefined;
  canMoveUp: boolean;
  canMoveDown: boolean;
  columns: ColumnRow[];
  members: MemberListItem[];
  onRequestDelete: (cardId: string) => void;
  onOpenDetail: (cardId: string) => void;
  onRenaming: (cardId: string, renaming: boolean) => void;
  onMoveCard: (cardId: string, targetColumnId: string) => void;
  onReorderCard: (cardId: string, direction: "up" | "down") => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(card.title);
  // The title the edit started from. A teammate can change the card's while the
  // input is open, and text nobody touched must not undo that.
  const startTitle = useRef(card.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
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

  useEffect(() => {
    if (!editing) return;
    onRenaming(card.id, true);
    return () => onRenaming(card.id, false);
  }, [editing, card.id, onRenaming]);

  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: card.id, disabled: { draggable: !useDragReady() } });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  // While renaming, detach the drag listeners so typing in the input can't
  // accidentally start a drag or trigger the keyboard sensor. Only `listeners`
  // are spread (not `attributes`): `attributes` adds role="button", and the
  // delete button is a child of this element, a role="button" wrapper around
  // a real button is invalid HTML and collides with Playwright's button role
  // locator (same lesson as the column header).
  const handleProps = editing ? {} : { ...listeners };

  const assignee = members.find(
    (member) => member.user_id === card.assignee_id,
  );

  const labels = card.labels ?? [];
  const hasChecklist = (badges?.checklistTotal ?? 0) > 0;
  const hasComments = (badges?.commentCount ?? 0) > 0;
  const hasMeta =
    labels.length > 0 ||
    card.due_date ||
    card.assignee_id ||
    hasChecklist ||
    hasComments;

  const menuItems = [
    { label: "Open details", onSelect: () => onOpenDetail(card.id) },
    { label: "Rename", onSelect: startEditing },
    {
      label: "Move up",
      disabled: !canMoveUp,
      onSelect: () => onReorderCard(card.id, "up"),
    },
    {
      label: "Move down",
      disabled: !canMoveDown,
      onSelect: () => onReorderCard(card.id, "down"),
    },
    ...columns.map((column) => {
      const isCurrent = column.id === card.column_id;
      return {
        label: `Move to ${column.title}${isCurrent ? " (current)" : ""}`,
        disabled: isCurrent,
        onSelect: () => onMoveCard(card.id, column.id),
      };
    }),
    {
      label: "Delete card",
      danger: true,
      onSelect: () => onRequestDelete(card.id),
    },
  ];

  function startEditing() {
    startTitle.current = card.title;
    setTitle(card.title);
    setError(null);
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setTitle(card.title);
    setError(null);
  }

  function submitRename() {
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Card title is required.");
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
        const result = await updateCard(card.id, {}, formData);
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

  return (
    <div
      ref={setNodeRef}
      data-card-id={card.id}
      style={style}
      tabIndex={editing ? -1 : 0}
      {...handleProps}
      onClick={!editing ? () => onOpenDetail(card.id) : undefined}
      onKeyDown={
        !editing
          ? (event) => {
              if (
                (event.key === "Enter" || event.key === " ") &&
                event.target === event.currentTarget
              ) {
                event.preventDefault();
                onOpenDetail(card.id);
              }
            }
          : undefined
      }
      className="group relative cursor-grab rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5 pr-14 transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-surface-raised)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] active:cursor-grabbing"
    >
      {editing ? (
        <div className="space-y-1">
          <input
            autoFocus
            value={title}
            maxLength={200}
            aria-label="Rename card"
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") {
                if (event.nativeEvent.isComposing) return;
                // Saving can move focus to the menu trigger before the key press
                // ends, and the same Enter would then open the menu.
                event.preventDefault();
                refocusMenu.current = true;
                submitRename();
              } else if (event.key === "Escape") {
                refocusMenu.current = true;
                cancelEditing();
              }
            }}
            onBlur={() => {
              refocusMenu.current = false;
              submitRename();
            }}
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
          <p className="break-words text-sm text-[var(--color-text-primary)]">
            {card.title}
          </p>

          {hasMeta ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {labels.slice(0, 3).map((label) => (
                <LabelBadge key={label} label={label} />
              ))}
              {labels.length > 3 && (
                <span className="text-xs text-[var(--color-text-secondary)]">
                  +{labels.length - 3}
                </span>
              )}
              {card.due_date && <DueDateChip dueDate={card.due_date} />}
              {badges && hasChecklist && (
                <ChecklistBadge
                  done={badges.checklistDone}
                  total={badges.checklistTotal}
                />
              )}
              {badges && hasComments && (
                <CommentsBadge count={badges.commentCount} />
              )}
              {assignee?.email && <AssigneeAvatar email={assignee.email} />}
            </div>
          ) : null}

          <div
            ref={menuRef}
            className="absolute right-1.5 top-1.5 flex items-center gap-0.5"
          >
            <ActionMenu label={`Actions for ${card.title}`} items={menuItems} />

            <button
              type="button"
              aria-label={`Delete ${card.title}`}
              onMouseDown={(event) => event.stopPropagation()}
              onTouchStart={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onRequestDelete(card.id);
              }}
              className="rounded p-1 text-[var(--color-text-secondary)] opacity-0 transition-opacity hover:text-[var(--color-danger)] focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-danger)] group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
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
        </>
      )}
      {pending && !editing && (
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
          Saving…
        </p>
      )}
    </div>
  );
}
