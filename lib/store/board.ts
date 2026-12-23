import { create } from "zustand";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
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
// place. Server props are the source of truth after any mutation; the board
// view hydrates this store during render whenever the props change.
export type CardPlace = { columnId: string; position: number };

type BoardCardsState = {
  cards: CardRow[];
  columns: ColumnRow[];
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
  moveColumnOptimistic: (columnId: string, position: number) => void;
  revertColumnMove: (
    columnId: string,
    attempted: number,
    previous: number,
  ) => void;
  reconcileCard: (
    payload: RealtimePostgresChangesPayload<CardRow>,
  ) => void;
  reconcileColumn: (
    payload: RealtimePostgresChangesPayload<ColumnRow>,
  ) => void;
};

export const useBoardStore = create<BoardCardsState>((set) => ({
  cards: [],
  columns: [],

  hydrateCards: (cards) => set({ cards }),
  hydrateColumns: (columns) => set({ columns }),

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

  reconcileCard: (payload) =>
    set((state) => ({
      cards: reconcileCardList(state.cards, payload),
    })),

  // Deleting a column cascades to its cards. Their own delete events can be
  // lost while the subscription restarts for the new column set, so drop them
  // here.
  reconcileColumn: (payload) =>
    set((state) => ({
      columns: reconcileColumnList(state.columns, payload),
      cards:
        payload.eventType === "DELETE"
          ? state.cards.filter((card) => card.column_id !== payload.old.id)
          : state.cards,
    })),
}));
