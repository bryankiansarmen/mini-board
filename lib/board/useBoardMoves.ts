"use client";

import { useRouter } from "next/navigation";
import { moveCard, renormalizeCardPositions } from "@/lib/cards/actions";
import {
  renormalizeColumnPositions,
  reorderColumn,
} from "@/lib/columns/actions";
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

// Optimistic card and column moves. Each move updates the store at once, saves,
// and on failure puts back only the item it moved. State is read from the store
// at call time because several moves can be in flight together.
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

  async function moveCardTo(cardId: string, place: CardPlace) {
    const card = useBoardStore.getState().cards.find((c) => c.id === cardId);
    if (!card) return;
    const previous = { columnId: card.column_id, position: card.position };

    useBoardStore
      .getState()
      .moveCardOptimistic(cardId, place.columnId, place.position);
    onCardsChange(useBoardStore.getState().cards);

    if (
      !(await succeeded(() =>
        moveCard(cardId, place.columnId, place.position),
      ))
    ) {
      useBoardStore.getState().revertCardMove(cardId, place, previous);
      onCardsChange(useBoardStore.getState().cards);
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
    const previous = column.position;

    useBoardStore.getState().moveColumnOptimistic(columnId, position);
    onColumnsChange(useBoardStore.getState().columns);

    if (!(await succeeded(() => reorderColumn(columnId, position)))) {
      useBoardStore
        .getState()
        .revertColumnMove(columnId, position, previous);
      onColumnsChange(useBoardStore.getState().columns);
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
