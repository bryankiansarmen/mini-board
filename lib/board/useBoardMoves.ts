"use client";

import { useState } from "react";
import { createRespacingGate } from "@/lib/board/respacingGate";
import { moveCard, renormalizeCardPositions } from "@/lib/cards/actions";
import {
  renormalizeColumnPositions,
  reorderColumn,
} from "@/lib/columns/actions";
import { detectPositionDrift } from "@/lib/shared/normalize";
import {
  cardPlaces,
  columnPositions,
  useBoardStore,
  type CardPlace,
} from "@/lib/store/board";
import type { CardRow, ColumnRow } from "@/types";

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

// Applies what a re-spacing wrote, some of it even if it failed part of the way.
// The move that asked for it is already saved, so a failure is only logged and
// the next move asks again.
async function respace<T extends { error?: string }>(
  action: () => Promise<T>,
  apply: (result: T) => void,
) {
  try {
    const result = await action();
    apply(result);
    if (result.error) {
      console.error("Failed to re-space positions:", result.error);
    }
  } catch (error) {
    console.error(
      "Failed to re-space positions:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
}

// Optimistic card and column moves. Each move updates the store at once and
// saves. A failure puts back only the item it moved, to the last place that was
// saved, once that item has no other save in flight. State is read from the
// store at call time because several moves can be in flight together. For the
// same reason a move is given as a function that picks the place from the rows
// it is passed: during a re-spacing the move waits, and the rows change.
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

  async function moveCardTo(
    cardId: string,
    pickPlace: (cards: CardRow[]) => CardPlace | null,
  ) {
    const respaced = cardRespacing.wait();
    if (respaced) await respaced;

    const { cards } = useBoardStore.getState();
    const card = cards.find((c) => c.id === cardId);
    const place = pickPlace(cards);
    if (!card || !place) return;
    cardPlaces.start(
      cardId,
      { columnId: card.column_id, position: card.position },
      place,
    );
    useBoardStore
      .getState()
      .moveCardOptimistic(cardId, place.columnId, place.position);
    onCardsChange(useBoardStore.getState().cards);

    const saved = await save(() =>
      moveCard(cardId, place.columnId, place.position),
    );
    // Before settling, which stops guarding the card's place: from then on only
    // its version tells that a late live event is older than this move.
    if (saved?.card) {
      useBoardStore.getState().applySavedCard(saved.card);
      onCardsChange(useBoardStore.getState().cards);
    }
    const revert = cardPlaces.settle(cardId, place, saved !== null);
    if (revert) {
      useBoardStore
        .getState()
        .revertCardMove(cardId, revert.attempted, revert.previous);
      onCardsChange(useBoardStore.getState().cards);
    }
    if (!saved) {
      onError(CARD_MOVE_FAILED);
      return;
    }

    // Repeated midpoint drops eventually exhaust the gap between neighbors.
    const positions = useBoardStore
      .getState()
      .cards.filter((c) => c.column_id === place.columnId)
      .map((c) => c.position);
    if (detectPositionDrift(positions)) {
      await cardRespacing.run(() =>
        respace(
          () => renormalizeCardPositions(place.columnId),
          ({ positions: written }) => {
            if (!written) return;
            useBoardStore.getState().respaceCards(place.columnId, written);
            onCardsChange(useBoardStore.getState().cards);
          },
        ),
      );
    }
  }

  // The column to move is picked too, because swapping two columns with the same
  // position can take moving the other one.
  async function moveColumnTo(
    pickMove: (
      columns: ColumnRow[],
    ) => { columnId: string; position: number } | null,
  ) {
    const respaced = columnRespacing.wait();
    if (respaced) await respaced;

    const { columns } = useBoardStore.getState();
    const move = pickMove(columns);
    const column = columns.find((c) => c.id === move?.columnId);
    if (!move || !column) return;
    const { columnId, position } = move;
    columnPositions.start(columnId, column.position, position);
    useBoardStore.getState().moveColumnOptimistic(columnId, position);
    onColumnsChange(useBoardStore.getState().columns);

    const saved = await save(() => reorderColumn(columnId, position));
    // Before settling, for the same reason as a card.
    if (saved?.column) {
      useBoardStore.getState().applySavedColumns([saved.column]);
      onColumnsChange(useBoardStore.getState().columns);
    }
    const revert = columnPositions.settle(columnId, position, saved !== null);
    if (revert) {
      useBoardStore
        .getState()
        .revertColumnMove(columnId, revert.attempted, revert.previous);
      onColumnsChange(useBoardStore.getState().columns);
    }
    if (!saved) {
      onError(COLUMN_MOVE_FAILED);
      return;
    }

    const positions = useBoardStore.getState().columns.map((c) => c.position);
    if (detectPositionDrift(positions)) {
      await columnRespacing.run(() =>
        respace(
          () => renormalizeColumnPositions(boardId),
          ({ columns: written }) => {
            if (!written) return;
            useBoardStore.getState().applySavedColumns(written);
            onColumnsChange(useBoardStore.getState().columns);
          },
        ),
      );
    }
  }

  return { moveCardTo, moveColumnTo };
}
