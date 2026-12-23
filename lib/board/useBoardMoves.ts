"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { moveCard, renormalizeCardPositions } from "@/lib/cards/actions";
import {
  renormalizeColumnPositions,
  reorderColumn,
} from "@/lib/columns/actions";
import { createPendingPlaces } from "@/lib/board/pendingPlaces";
import { detectPositionDrift } from "@/lib/shared/normalize";
import { useBoardStore, type CardPlace } from "@/lib/store/board";
import type { CardRow, ColumnRow } from "@/types";

const CARD_MOVE_FAILED = "Couldn't move card. Your change was reverted.";
const COLUMN_MOVE_FAILED =
  "Couldn't reorder column. Your change was reverted.";

// A Server Action reports failure either by returning an error or, when the
// request itself fails, by throwing.
async function succeeded(action: () => Promise<{ error?: string }>) {
  try {
    return !(await action()).error;
  } catch {
    return false;
  }
}

// Optimistic card and column moves. Each move updates the store at once and
// saves. A failure puts back only the item it moved, to the last place that was
// saved, once that item has no other save in flight. State is read from the
// store at call time because several moves can be in flight together.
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
  const router = useRouter();
  const [cardPlaces] = useState(() =>
    createPendingPlaces<CardPlace>(
      (a, b) => a.columnId === b.columnId && a.position === b.position,
    ),
  );
  const [columnPositions] = useState(() =>
    createPendingPlaces<number>((a, b) => a === b),
  );

  async function moveCardTo(cardId: string, place: CardPlace) {
    const card = useBoardStore.getState().cards.find((c) => c.id === cardId);
    if (!card) return;
    cardPlaces.start(
      cardId,
      { columnId: card.column_id, position: card.position },
      place,
    );
    useBoardStore
      .getState()
      .moveCardOptimistic(cardId, place.columnId, place.position);
    onCardsChange(useBoardStore.getState().cards);

    const saved = await succeeded(() =>
      moveCard(cardId, place.columnId, place.position),
    );
    const revert = cardPlaces.settle(cardId, place, saved);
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

    // Repeated midpoint drops eventually exhaust the gap between neighbors. The
    // move is already saved, so a failed re-spacing is left for the next one.
    const positions = useBoardStore
      .getState()
      .cards.filter((c) => c.column_id === place.columnId)
      .map((c) => c.position);
    if (detectPositionDrift(positions)) {
      await succeeded(() => renormalizeCardPositions(place.columnId));
    }

    router.refresh();
  }

  async function moveColumnTo(columnId: string, position: number) {
    const column = useBoardStore
      .getState()
      .columns.find((c) => c.id === columnId);
    if (!column) return;
    columnPositions.start(columnId, column.position, position);
    useBoardStore.getState().moveColumnOptimistic(columnId, position);
    onColumnsChange(useBoardStore.getState().columns);

    const saved = await succeeded(() => reorderColumn(columnId, position));
    const revert = columnPositions.settle(columnId, position, saved);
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
      await succeeded(() => renormalizeColumnPositions(boardId));
    }

    router.refresh();
  }

  return { moveCardTo, moveColumnTo };
}
