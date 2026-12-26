import { create } from "zustand";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { createPendingPlaces } from "@/lib/board/pendingPlaces";
import type { Positioned } from "@/lib/columns/position";
import type { CardRow, ColumnRow } from "@/types";
import {
  reconcileCardList,
  reconcileColumnList,
  sortCards,
  sortColumns,
} from "@/lib/realtime/reconcile";

// Board card + column state, framework-agnostic with no React imports (a lint
// rule enforces this). Holds the flat lists for the current board so
// drag-and-drop can apply optimistic updates immediately and revert the one
// item whose DB write failed, and so Realtime events can be reconciled in
// place. Server data is the source of truth, except for the place of an item
// whose move is still being saved. The board view hydrates this store during
// render whenever its props change.
export type CardPlace = { columnId: string; position: number };

// Only a move adds to these, and moves are made in the browser, so on the server
// they stay empty. Ids are unique across boards.
export const cardPlaces = createPendingPlaces<CardPlace>(
  (a, b) => a.columnId === b.columnId && a.position === b.position,
);
export const columnPositions = createPendingPlaces<number>((a, b) => a === b);

// Live events, renders and save responses arrive in any order, so a row can be
// older than the one held. The database raises `updated_at` on every change. A
// row without one compares as not older, so it is accepted.
function isOlder<T extends { updated_at: string }>(row: T, held: T) {
  return Date.parse(row.updated_at) < Date.parse(held.updated_at);
}

// Every card the server sends goes through here, and every column through
// `receiveColumn`.
function receiveCard(card: CardRow, held: CardRow | undefined): CardRow {
  return held && isOlder(card, held) ? held : placeCard(card);
}

function placeCard(card: CardRow): CardRow {
  const { columnId, position } = cardPlaces.observe(card.id, {
    columnId: card.column_id,
    position: card.position,
  });
  return columnId === card.column_id && position === card.position
    ? card
    : { ...card, column_id: columnId, position };
}

function receiveColumn(
  column: ColumnRow,
  held: ColumnRow | undefined,
): ColumnRow {
  if (held && isOlder(column, held)) return held;
  const position = columnPositions.observe(column.id, column.position);
  return position === column.position ? column : { ...column, position };
}

type BoardCardsState = {
  cards: CardRow[];
  columns: ColumnRow[];
  // Cards and columns this user is deleting, and those a live event reported
  // deleted. They are kept apart so that a failed delete forgets only the first.
  // Ids are never reused, and no card shares one with a column, so both can grow
  // until the page is reloaded.
  deletingIds: ReadonlySet<string>;
  deletedIds: ReadonlySet<string>;
  beginDelete: (id: string) => void;
  cancelDelete: (id: string) => void;
  hydrateCards: (cards: CardRow[]) => void;
  hydrateColumns: (columns: ColumnRow[]) => void;
  moveCardOptimistic: (
    cardId: string,
    columnId: string,
    position: number,
  ) => void;
  revertCardMove: (
    cardId: string,
    attempted: CardPlace,
    previous: CardPlace,
  ) => void;
  applySavedCard: (card: CardRow) => void;
  respaceCards: (columnId: string, positions: Positioned[]) => void;
  moveColumnOptimistic: (columnId: string, position: number) => void;
  revertColumnMove: (
    columnId: string,
    attempted: number,
    previous: number,
  ) => void;
  applySavedColumns: (columns: ColumnRow[]) => void;
  reconcileCard: (payload: RealtimePostgresChangesPayload<CardRow>) => void;
  reconcileColumn: (payload: RealtimePostgresChangesPayload<ColumnRow>) => void;
};

// Once a deleted card or column has left the screen, no version is held to tell
// that a received one is stale, so its id has to.
function isDeleted(state: BoardCardsState, id: string) {
  return state.deletingIds.has(id) || state.deletedIds.has(id);
}

function rememberDeleted(state: BoardCardsState, id: string | undefined) {
  return id ? new Set(state.deletedIds).add(id) : state.deletedIds;
}

export const useBoardStore = create<BoardCardsState>((set) => ({
  cards: [],
  columns: [],
  deletingIds: new Set(),
  deletedIds: new Set(),

  // The card or column stays on screen until the server reports it gone.
  beginDelete: (id) =>
    set((state) => ({
      deletingIds: new Set(state.deletingIds).add(id),
    })),
  cancelDelete: (id) =>
    set((state) => {
      const deletingIds = new Set(state.deletingIds);
      deletingIds.delete(id);
      return { deletingIds };
    }),

  hydrateCards: (cards) =>
    set((state) => {
      const held = new Map(state.cards.map((card) => [card.id, card]));
      return {
        cards: sortCards(
          cards
            .filter(({ id }) => held.has(id) || !isDeleted(state, id))
            .map((card) => receiveCard(card, held.get(card.id))),
        ),
      };
    }),
  hydrateColumns: (columns) =>
    set((state) => {
      const held = new Map(state.columns.map((column) => [column.id, column]));
      return {
        columns: sortColumns(
          columns
            .filter(({ id }) => held.has(id) || !isDeleted(state, id))
            .map((column) => receiveColumn(column, held.get(column.id))),
        ),
      };
    }),

  moveCardOptimistic: (cardId, columnId, position) =>
    set((state) => ({
      cards: sortCards(
        state.cards.map((card) =>
          card.id === cardId
            ? { ...card, column_id: columnId, position }
            : card,
        ),
      ),
    })),

  // Reverts apply only while the row still sits where this client put it, so a
  // teammate's later move is never overwritten.
  revertCardMove: (cardId, attempted, previous) =>
    set((state) => ({
      cards: sortCards(
        state.cards.map((card) =>
          card.id === cardId &&
          card.column_id === attempted.columnId &&
          card.position === attempted.position
            ? {
                ...card,
                column_id: previous.columnId,
                position: previous.position,
              }
            : card,
        ),
      ),
    })),

  // A card deleted while it was being saved stays deleted.
  applySavedCard: (saved) =>
    set((state) => ({
      cards: sortCards(
        state.cards.map((card) =>
          card.id === saved.id ? receiveCard(saved, card) : card,
        ),
      ),
    })),

  // A card moved out of the column since keeps the position it has there.
  respaceCards: (columnId, positions) =>
    set((state) => {
      const byId = new Map(positions.map((p) => [p.id, p.position]));
      return {
        cards: sortCards(
          state.cards.map((card) =>
            card.column_id === columnId && byId.has(card.id)
              ? placeCard({ ...card, position: byId.get(card.id)! })
              : card,
          ),
        ),
      };
    }),

  moveColumnOptimistic: (columnId, position) =>
    set((state) => ({
      columns: sortColumns(
        state.columns.map((column) =>
          column.id === columnId ? { ...column, position } : column,
        ),
      ),
    })),

  revertColumnMove: (columnId, attempted, previous) =>
    set((state) => ({
      columns: sortColumns(
        state.columns.map((column) =>
          column.id === columnId && column.position === attempted
            ? { ...column, position: previous }
            : column,
        ),
      ),
    })),

  // A column deleted while it was being saved stays deleted.
  applySavedColumns: (columns) =>
    set((state) => {
      const saved = new Map(columns.map((column) => [column.id, column]));
      return {
        columns: sortColumns(
          state.columns.map((column) =>
            saved.has(column.id)
              ? receiveColumn(saved.get(column.id)!, column)
              : column,
          ),
        ),
      };
    }),

  reconcileCard: (payload) =>
    set((state) => {
      if (payload.eventType === "DELETE") {
        return {
          cards: reconcileCardList(state.cards, payload),
          deletedIds: rememberDeleted(state, payload.old.id),
        };
      }

      const held = state.cards.find((card) => card.id === payload.new.id);
      if (!held && isDeleted(state, payload.new.id)) return state;
      return {
        cards: reconcileCardList(state.cards, {
          ...payload,
          new: receiveCard(payload.new, held),
        }),
      };
    }),

  // Deleting a column cascades to its cards. Their own delete events can be
  // lost while the subscription restarts for the new column set, so drop them
  // here.
  reconcileColumn: (payload) =>
    set((state) => {
      if (payload.eventType === "DELETE") {
        const { id } = payload.old;
        return {
          columns: reconcileColumnList(state.columns, payload),
          cards: state.cards.filter((card) => card.column_id !== id),
          deletedIds: rememberDeleted(state, id),
        };
      }

      const held = state.columns.find((column) => column.id === payload.new.id);
      if (!held && isDeleted(state, payload.new.id)) return state;
      return {
        columns: reconcileColumnList(state.columns, {
          ...payload,
          new: receiveColumn(payload.new, held),
        }),
      };
    }),
}));
