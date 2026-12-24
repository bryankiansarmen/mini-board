"use client";

import { useState, useTransition } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import {
  createChecklistItem,
  deleteChecklistItem,
  toggleChecklistItem,
} from "@/lib/checklist/actions";
import { reconcileChecklistItems } from "@/lib/realtime/reconcile";
import { useCardThread } from "@/lib/realtime/useCardThread";
import {
  listChecklistItems,
  MAX_CHECKLIST_CONTENT_LENGTH,
} from "@/lib/checklist/service";
import { SAVE_FAILED } from "@/lib/shared/messages";
import { ThreadError } from "@/components/board/card-detail/thread-error";
import { SkeletonRows } from "@/components/ui/skeleton-rows";
import type { ChecklistItemRow } from "@/types";

const COUNTDOWN_THRESHOLD = 40;

// Checklist for a single card, shown inside the card detail modal. Appends new
// items at the end (whole-integer positions), toggles complete optimistically,
// deletes on hover. The items load when the card opens and stay in step with
// other clients viewing the same card.
export function ChecklistField({ cardId }: { cardId: string }) {
  const {
    rows: items,
    setRows: setItems,
    status,
    reload,
    beginWrite,
  } = useCardThread({
    cardId,
    table: "checklist_items",
    load: listChecklistItems,
    reconcile: reconcileChecklistItems,
  });

  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The checkbox state of items with a write in flight. It is kept apart from
  // the loaded rows so that a reload cannot undo it, and so that a failed write
  // only has to be forgotten.
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [saving, startTransition] = useTransition();

  const isComplete = (item: ChecklistItemRow) =>
    pending[item.id] ?? item.is_complete;

  function settle(itemId: string) {
    setPending((current) => {
      const next = { ...current };
      delete next[itemId];
      return next;
    });
  }

  // Puts a row this client just wrote in the list, in case no live echo does.
  const upsert =
    (item: ChecklistItemRow) => (current: ChecklistItemRow[]) =>
      reconcileChecklistItems(current, {
        eventType: "UPDATE",
        new: item,
      } as RealtimePostgresChangesPayload<ChecklistItemRow>);

  const completed = items.filter(isComplete).length;
  const showCountdown = input.length > MAX_CHECKLIST_CONTENT_LENGTH - COUNTDOWN_THRESHOLD;

  function addItem() {
    const trimmed = input.trim();
    if (!trimmed || saving) return;
    if (trimmed.length > MAX_CHECKLIST_CONTENT_LENGTH) {
      setError(
        `Checklist item must be ${MAX_CHECKLIST_CONTENT_LENGTH} characters or fewer.`,
      );
      return;
    }

    setError(null);
    const write = beginWrite();
    startTransition(async () => {
      try {
        const result = await createChecklistItem(cardId, trimmed);
        if (result.error) {
          setError(result.error);
          return;
        }
        setInput("");
        if (result.item) {
          await write.settle(result.item.id, upsert(result.item));
        }
      } catch {
        setError(SAVE_FAILED);
      } finally {
        write.cancel();
      }
    });
  }

  function toggleItem(item: ChecklistItemRow) {
    const next = !isComplete(item);
    setError(null);
    setPending((current) => ({ ...current, [item.id]: next }));

    const write = beginWrite();
    startTransition(async () => {
      try {
        const result = await toggleChecklistItem(item.id, next);
        if (result.error) setError(result.error);
        else if (result.item) await write.settle(item.id, upsert(result.item));
      } catch {
        setError(SAVE_FAILED);
      } finally {
        write.cancel();
        settle(item.id);
      }
    });
  }

  function removeItem(item: ChecklistItemRow) {
    setError(null);
    setPending((current) => ({ ...current, [item.id]: isComplete(item) }));
    startTransition(async () => {
      try {
        const result = await deleteChecklistItem(item.id);
        if (result.error) {
          setError(result.error);
        } else {
          setItems((current) =>
            current.filter((existing) => existing.id !== item.id),
          );
        }
      } catch {
        setError(SAVE_FAILED);
      } finally {
        settle(item.id);
      }
    });
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
          Checklist
        </p>
        {items.length > 0 && (
          <span className="text-xs tabular-nums text-[var(--color-text-secondary)]">
            {completed}/{items.length}
          </span>
        )}
      </div>

      {items.length > 0 && (
        <div
          className="mb-2 h-1 overflow-hidden rounded-full bg-[var(--color-surface-raised)]"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={items.length}
          aria-valuenow={completed}
          aria-label={`${completed} of ${items.length} checklist items complete`}
        >
          <div
            className="h-full rounded-full bg-[var(--color-success)] transition-all"
            style={{ width: `${(completed / items.length) * 100}%` }}
          />
        </div>
      )}

      {status === "error" && (
        <ThreadError message="Couldn't load the checklist." onRetry={reload} />
      )}
      {status === "loading" && <SkeletonRows label="Loading checklist" />}

      <ul className="space-y-1">
        {items.map((item) => (
          <li
            key={item.id}
            className="group flex items-start gap-2 rounded px-1.5 py-1 transition-colors hover:bg-[var(--color-surface-raised)]"
          >
            <input
              type="checkbox"
              checked={isComplete(item)}
              aria-label={item.content}
              disabled={item.id in pending}
              onChange={() => toggleItem(item)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--color-border)] text-[var(--color-success)] focus:ring-[var(--color-success)] disabled:opacity-50"
            />
            <span
              className={`min-w-0 flex-1 break-words text-sm ${
                isComplete(item)
                  ? "text-[var(--color-text-secondary)] line-through"
                  : "text-[var(--color-text-primary)]"
              }`}
            >
              {item.content}
            </span>
            {item.id in pending ? (
              <span className="mt-1 inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-[var(--color-text-secondary)] border-t-transparent" />
            ) : (
              <button
                type="button"
                aria-label={`Delete item ${item.content}`}
                onClick={() => removeItem(item)}
                className="shrink-0 rounded p-0.5 text-[var(--color-text-secondary)] opacity-0 transition-opacity hover:text-[var(--color-danger)] focus:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--color-danger)] group-hover:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="18" x2="6" y1="6" y2="18" />
                  <line x1="6" x2="18" y1="6" y2="18" />
                </svg>
              </button>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-2 flex items-center gap-1.5">
        <input
          type="text"
          value={input}
          maxLength={MAX_CHECKLIST_CONTENT_LENGTH + 1}
          aria-label="Checklist item"
          placeholder="Add an item…"
          disabled={saving}
          onChange={(event) => {
            setInput(event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              if (event.nativeEvent.isComposing) return;
              event.preventDefault();
              addItem();
            }
          }}
          className="flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] focus:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] disabled:opacity-50"
        />
        {showCountdown && (
          <span
            className={`shrink-0 text-xs tabular-nums ${
              input.length > MAX_CHECKLIST_CONTENT_LENGTH
                ? "text-[var(--color-danger)]"
                : "text-[var(--color-text-secondary)]"
            }`}
          >
            {input.length}/{MAX_CHECKLIST_CONTENT_LENGTH}
          </span>
        )}
        <button
          type="button"
          onClick={addItem}
          disabled={saving || !input.trim()}
          className="shrink-0 rounded-md bg-[var(--color-accent)] px-3 py-1 text-sm font-medium text-[var(--color-on-accent)] transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Add
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-1.5 text-xs text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
