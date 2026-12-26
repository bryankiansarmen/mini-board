import type { CardRow } from "@/types";
import { moveByStep, moveToIndex, type ListMove } from "@/lib/shared/listMove";
import { sortCards } from "@/lib/realtime/reconcile";

export type CardMove = ListMove & { columnId: string };

function cardsIn(cards: CardRow[], columnId: string) {
  return sortCards(cards.filter((card) => card.column_id === columnId));
}

// Computes the move for a card drop.
//   cards          - every card currently on the board
//   activeCardId   - the card being dragged
//   targetColumnId - the column the drag ended over
//   overCardId     - the card the drag ended over, or null if over empty space
// Returns null when the drop leaves the order unchanged (no DB write needed).
export function computeCardMove(
  cards: CardRow[],
  activeCardId: string,
  targetColumnId: string,
  overCardId: string | null,
): CardMove | null {
  const active = cards.find((c) => c.id === activeCardId);
  if (!active) return null;

  // Dropping a card onto itself is always a no-op.
  if (overCardId === activeCardId) return null;

  const column = cardsIn(cards, targetColumnId);
  const dest = column.filter((c) => c.id !== activeCardId);

  let targetIndex = dest.length;
  const overIndex = dest.findIndex((c) => c.id === overCardId);
  if (overIndex !== -1) {
    // Dragging down within a column lands after the target, anything else
    // lands before it.
    const activeIndex = column.findIndex((c) => c.id === activeCardId);
    const movingDown =
      activeIndex !== -1 &&
      activeIndex < column.findIndex((c) => c.id === overCardId);
    targetIndex = movingDown ? overIndex + 1 : overIndex;
  }

  // No-op when the card already occupies exactly this position.
  if (column.findIndex((c) => c.id === activeCardId) === targetIndex) {
    return null;
  }

  return {
    columnId: targetColumnId,
    ...moveToIndex(dest, activeCardId, targetIndex),
  };
}

// The move to the end of another column, or null if the card is already there.
export function moveToColumn(
  cards: CardRow[],
  cardId: string,
  columnId: string,
): CardMove | null {
  const card = cards.find((c) => c.id === cardId);
  if (!card || card.column_id === columnId) return null;
  return computeCardMove(cards, cardId, columnId, null);
}

// The move one step up or down the card's column, or null at the end of it.
export function neighborMove(
  cards: CardRow[],
  cardId: string,
  direction: "up" | "down",
): CardMove | null {
  const card = cards.find((c) => c.id === cardId);
  if (!card) return null;
  const { column_id: columnId } = card;
  const step = direction === "up" ? -1 : 1;
  const move = moveByStep(cardsIn(cards, columnId), cardId, step);
  return move && { columnId, ...move };
}
