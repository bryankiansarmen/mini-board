import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import type {
  ActivityLogRow,
  CardRow,
  ChecklistItemRow,
  ColumnRow,
  CommentRow,
} from "@/types";

// Pure, framework-agnostic reconciliation helpers (mirrors
// lib/shared/normalize.ts). They take a Realtime Postgres Changes payload and
// return a NEW list; the caller (the store / hook) owns committing the result.
// Server data is the source of truth: an INSERT/UPDATE replaces or appends the
// row by id, a DELETE drops it. No client-side conflict resolution, so the last
// committed write wins.

// Ties on position break by id so every client renders the same order.
export function sortCards(cards: CardRow[]): CardRow[] {
  return [...cards].sort((a, b) => {
    if (a.column_id !== b.column_id) {
      return a.column_id < b.column_id ? -1 : 1;
    }
    return a.position - b.position || a.id.localeCompare(b.id);
  });
}

function sortChecklistItems(items: ChecklistItemRow[]): ChecklistItemRow[] {
  return [...items].sort((a, b) => a.position - b.position);
}

export function sortColumns(columns: ColumnRow[]): ColumnRow[] {
  return [...columns].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  );
}

export function reconcileCardList(
  cards: CardRow[],
  payload: RealtimePostgresChangesPayload<CardRow>,
): CardRow[] {
  if (payload.eventType === "DELETE") {
    const id = payload.old?.id;
    return id ? cards.filter((card) => card.id !== id) : cards;
  }

  const incoming = payload.new;
  const exists = cards.some((card) => card.id === incoming.id);
  const next = exists
    ? cards.map((card) => (card.id === incoming.id ? incoming : card))
    : [...cards, incoming];
  return sortCards(next);
}

export function reconcileColumnList(
  columns: ColumnRow[],
  payload: RealtimePostgresChangesPayload<ColumnRow>,
): ColumnRow[] {
  if (payload.eventType === "DELETE") {
    const id = payload.old?.id;
    return id ? columns.filter((column) => column.id !== id) : columns;
  }

  const incoming = payload.new;
  const exists = columns.some((column) => column.id === incoming.id);
  const next = exists
    ? columns.map((column) => (column.id === incoming.id ? incoming : column))
    : [...columns, incoming];
  return sortColumns(next);
}

export function reconcileChecklistItems(
  items: ChecklistItemRow[],
  payload: RealtimePostgresChangesPayload<ChecklistItemRow>,
): ChecklistItemRow[] {
  if (payload.eventType === "DELETE") {
    const id = payload.old?.id;
    return id ? items.filter((item) => item.id !== id) : items;
  }

  const incoming = payload.new;
  const exists = items.some((item) => item.id === incoming.id);
  const next = exists
    ? items.map((item) => (item.id === incoming.id ? incoming : item))
    : [...items, incoming];
  return sortChecklistItems(next);
}

function sortComments(comments: CommentRow[]): CommentRow[] {
  return [...comments].sort((a, b) => {
    if (a.created_at !== b.created_at) {
      return a.created_at < b.created_at ? -1 : 1;
    }
    // Timestamps tie only at microsecond precision; id keeps the order stable.
    return a.id < b.id ? -1 : 1;
  });
}

export function reconcileComments(
  comments: CommentRow[],
  payload: RealtimePostgresChangesPayload<CommentRow>,
): CommentRow[] {
  if (payload.eventType === "DELETE") {
    const id = payload.old?.id;
    return id ? comments.filter((comment) => comment.id !== id) : comments;
  }

  const incoming = payload.new;
  const exists = comments.some((comment) => comment.id === incoming.id);
  const next = exists
    ? comments.map((comment) =>
        comment.id === incoming.id ? incoming : comment,
      )
    : [...comments, incoming];
  return sortComments(next);
}

function sortActivities(activities: ActivityLogRow[]): ActivityLogRow[] {
  return [...activities].sort((a, b) => {
    if (a.created_at !== b.created_at) {
      return b.created_at < a.created_at ? -1 : 1;
    }
    return b.id < a.id ? -1 : 1;
  });
}

// Activity log is append-only: only INSERT events are meaningful. UPDATE and
// DELETE are ignored (the table has no such RLS policies). Sorted newest-first.
export function reconcileActivities(
  activities: ActivityLogRow[],
  payload: RealtimePostgresChangesPayload<ActivityLogRow>,
): ActivityLogRow[] {
  if (payload.eventType !== "INSERT") {
    return activities;
  }

  const incoming = payload.new;
  const exists = activities.some((activity) => activity.id === incoming.id);
  if (exists) {
    return activities;
  }

  return sortActivities([...activities, incoming]);
}

// The log is append-only, so a snapshot can only add entries. Replacing the
// list with one would drop entries that arrived live after it was read.
export function mergeActivities(
  activities: ActivityLogRow[],
  loaded: ActivityLogRow[],
): ActivityLogRow[] {
  const known = new Set(activities.map((activity) => activity.id));
  const added = loaded.filter((activity) => !known.has(activity.id));
  return added.length === 0
    ? activities
    : sortActivities([...activities, ...added]);
}
