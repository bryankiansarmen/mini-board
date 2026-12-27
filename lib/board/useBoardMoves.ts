"use client";

import { useState } from "react";
import { createRespacingGate } from "@/lib/board/respacingGate";
import { createSaveQueue } from "@/lib/board/saveQueue";
import { moveCard, respaceCards } from "@/lib/cards/actions";
import type { CardMove } from "@/lib/cards/position";
import { reorderColumn, respaceColumns } from "@/lib/columns/actions";
import { neighborsOf, type ListMove } from "@/lib/shared/listMove";
import { detectPositionDrift } from "@/lib/shared/normalize";
import {
  cardPlaces,
  columnPositions,
  isOlder,
  useBoardStore,
} from "@/lib/store/board";
import type { CardRow, ColumnRow } from "@/types";

// Outside the hook because a save goes on after the board is left, and a delete
// made on return must still wait for it.
const saves = createSaveQueue();

const CARD_MOVE_FAILED = "Couldn't move card. Your change was reverted.";
const COLUMN_MOVE_FAILED = "Couldn't reorder column. Your change was reverted.";

// A Server Action reports failure either by returning an error or, when the
// request itself fails, by throwing. Either way the result is null.
async function save<T extends { error?: string }>(
  action: () => Promise<T>,
): Promise<T | null> {
  try {
    const result = await action();
    return result.error ? null : result;
  } catch {
    return null;
  }
}

// The row a save wrote for an item, or null if it wrote none or the store holds a
// newer version. That version's place has been observed already, and settling on
// this older one would undo a teammate's move.
function writtenUnlessStale<T extends { id: string; updated_at: string }>(
  id: string,
  written: T[],
  held: T[],
): T | null {
  const row = written.find((item) => item.id === id);
  const current = held.find((item) => item.id === id);
  return row && !(current && isOlder(row, current)) ? row : null;
}

// The move that asked for a re-spacing is already saved, so a failure is only
// logged and the next move asks again.
async function respace<T extends { error?: string }>(
  action: () => Promise<T>,
  apply: (result: T) => void,
) {
  try {
    const result = await action();
    if (result.error) {
      console.error("Failed to re-space positions:", result.error);
      return;
    }
    apply(result);
  } catch (error) {
    console.error(
      "Failed to re-space positions:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
}

// Optimistic card and column moves. Each move updates the store at once and
// saves. A failure puts back only what it moved, to the last place that was
// saved, once the item has no other save in flight. State is read from the
// store at call time because several moves can be in flight together. For the
// same reason a move is given as a function that picks the place from the rows
// it is passed: during a re-spacing the move waits, and the rows change. Shown at
// once, its position would be on the old scale when the new ones arrive.
export function useBoardMoves({
  boardId,
  onCardsChange,
  onColumnsChange,
  onError,
}: {
  boardId: string;
  onCardsChange: (c: CardRow[]) => void;
  onColumnsChange: (c: ColumnRow[]) => void;
  onError: (message: string) => void;
}) {
  const [cardRespacing] = useState(createRespacingGate);
  const [columnRespacing] = useState(createRespacingGate);

  // Sent after the moves that are waiting, whose places are on the old scale.
  function runRespacing(
    gate: ReturnType<typeof createRespacingGate>,
    action: () => Promise<void>,
  ) {
    return gate.run(() => saves.add(action));
  }

  async function moveCardTo(pickMove: (cards: CardRow[]) => CardMove | null) {
    const respaced = cardRespacing.wait();
    if (respaced) await respaced;

    const { cards, moveCardOptimistic } = useBoardStore.getState();
    const move = pickMove(cards);
    if (!move) return;
    const { columnId, shown } = move;
    const held = new Map(cards.map((card) => [card.id, card]));
    for (const { id, position } of shown) {
      const card = held.get(id)!;
      cardPlaces.start(
        id,
        { columnId: card.column_id, position: card.position },
        { columnId, position },
      );
      moveCardOptimistic(id, columnId, position);
    }
    onCardsChange(useBoardStore.getState().cards);

    const saved = await saves.add(
      (failed) =>
        save(() =>
          moveCard(move.id, { columnId, ...neighborsOf(move, failed) }),
        ),
      move.id,
    );
    const written = saved?.cards ?? [];
    // Before settling, which stops guarding the places: from then on only its
    // version tells that a live event carries stale data.
    useBoardStore.getState().applySavedCards(written);
    for (const { id } of shown) {
      const card = writtenUnlessStale(
        id,
        written,
        useBoardStore.getState().cards,
      );
      const revert = cardPlaces.settle(
        id,
        card ? { columnId: card.column_id, position: card.position } : null,
      );
      if (revert) {
        useBoardStore
          .getState()
          .revertCardMove(id, revert.attempted, revert.previous);
      }
    }
    onCardsChange(useBoardStore.getState().cards);
    if (!saved) {
      onError(CARD_MOVE_FAILED);
      return;
    }

    // Repeated midpoint drops eventually exhaust the gap between neighbors.
    const positions = useBoardStore
      .getState()
      .cards.filter((c) => c.column_id === columnId)
      .map((c) => c.position);
    if (detectPositionDrift(positions)) {
      await runRespacing(cardRespacing, () =>
        respace(
          () => respaceCards(columnId),
          ({ cards: written }) => {
            if (!written) return;
            useBoardStore.getState().applySavedCards(written);
            onCardsChange(useBoardStore.getState().cards);
          },
        ),
      );
    }
  }

  async function moveColumnTo(
    pickMove: (columns: ColumnRow[]) => ListMove | null,
  ) {
    const respaced = columnRespacing.wait();
    if (respaced) await respaced;

    const { columns, moveColumnOptimistic } = useBoardStore.getState();
    const move = pickMove(columns);
    if (!move) return;
    const { shown } = move;
    const held = new Map(columns.map((column) => [column.id, column]));
    for (const { id, position } of shown) {
      columnPositions.start(id, held.get(id)!.position, position);
      moveColumnOptimistic(id, position);
    }
    onColumnsChange(useBoardStore.getState().columns);

    const saved = await saves.add(
      (failed) => save(() => reorderColumn(move.id, neighborsOf(move, failed))),
      move.id,
    );
    const written = saved?.columns ?? [];
    // Before settling, for the same reason as a card.
    useBoardStore.getState().applySavedColumns(written);
    for (const { id } of shown) {
      const column = writtenUnlessStale(
        id,
        written,
        useBoardStore.getState().columns,
      );
      const revert = columnPositions.settle(id, column?.position ?? null);
      if (revert) {
        useBoardStore
          .getState()
          .revertColumnMove(id, revert.attempted, revert.previous);
      }
    }
    onColumnsChange(useBoardStore.getState().columns);
    if (!saved) {
      onError(COLUMN_MOVE_FAILED);
      return;
    }

    const positions = useBoardStore.getState().columns.map((c) => c.position);
    if (detectPositionDrift(positions)) {
      await runRespacing(columnRespacing, () =>
        respace(
          () => respaceColumns(boardId),
          ({ columns: written }) => {
            if (!written) return;
            useBoardStore.getState().applySavedColumns(written);
            onColumnsChange(useBoardStore.getState().columns);
          },
        ),
      );
    }
  }

  // For a delete. Sent before a move that is waiting, the delete of a column
  // would also delete a card that was moved out of it.
  function saveAfterMoves<T>(action: () => Promise<T>): Promise<T> {
    return saves.add(action);
  }

  return { moveCardTo, moveColumnTo, saveAfterMoves };
}
