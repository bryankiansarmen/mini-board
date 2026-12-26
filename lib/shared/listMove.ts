import {
  calculateInsertPosition,
  type Positioned,
} from "@/lib/columns/position";

// A move of one item in a list. It is saved by the items it goes between, where
// null stands for an end of the list, because positions can change before the
// save arrives. The database then works out the position.
export type ListMove = {
  id: string;
  afterId: string | null;
  beforeId: string | null;
  // The positions to show until the move is saved: the moved item's, or the
  // whole list's when there is no room left between the two.
  shown: Positioned[];
};

// The place part of a move, as the server takes it.
export type Neighbours = Pick<ListMove, "afterId" | "beforeId">;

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
  const ids = others.map((other) => other.id);
  return {
    id,
    afterId: after?.id ?? null,
    beforeId: before?.id ?? null,
    shown: fits
      ? [{ id, position }]
      : [...ids.slice(0, index), id, ...ids.slice(index)].map(
          (id, position) => ({ id, position }),
        ),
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
