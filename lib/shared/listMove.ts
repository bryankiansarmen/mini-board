import {
  calculateInsertPosition,
  type Positioned,
} from "@/lib/columns/position";

// A move of one item in a list.
export type ListMove = {
  id: string;
  // The ids of the whole list, with the item in its new place.
  order: string[];
  // The positions to show until the move is saved: the moved item's, or the
  // whole list's when there is no room left between the two.
  shown: Positioned[];
};

// The items a move goes between, where null stands for an end of the list. A move
// is saved by these because positions can change before the save arrives. The
// database then works out the position.
export type Neighbors = { afterId: string | null; beforeId: string | null };

// The nearest items on either side of the moved one, passing over any that did
// not stay in the place the move was made from.
export function neighborsOf(
  { id, order }: ListMove,
  passOver: ReadonlySet<string>,
): Neighbors {
  const index = order.indexOf(id);
  const stayed = (other: string) => !passOver.has(other);
  return {
    afterId: order.slice(0, index).findLast(stayed) ?? null,
    beforeId: order.slice(index + 1).find(stayed) ?? null,
  };
}

// Puts an item at an index among the others, which are in order. This follows
// the database functions move_card and move_column, so that what is shown and
// what is saved have the same order.
export function moveToIndex(
  others: Positioned[],
  id: string,
  index: number,
): ListMove {
  const after = others[index - 1] ?? null;
  const before = others[index] ?? null;
  const position = calculateInsertPosition(
    after?.position ?? null,
    before?.position ?? null,
  );
  const fits =
    position > (after?.position ?? -Infinity) &&
    position < (before?.position ?? Infinity);
  const order = others.map((other) => other.id);
  order.splice(index, 0, id);
  return {
    id,
    order,
    shown: fits
      ? [{ id, position }]
      : order.map((id, position) => ({ id, position })),
  };
}

// Moves an item one step earlier (-1) or later (1) in a list that is in order,
// or null when it has nowhere to go.
export function moveByStep(
  items: Positioned[],
  id: string,
  step: 1 | -1,
): ListMove | null {
  const from = items.findIndex((item) => item.id === id);
  const to = from + step;
  if (from === -1 || to < 0 || to >= items.length) return null;
  return moveToIndex(
    items.filter((item) => item.id !== id),
    id,
    to,
  );
}
