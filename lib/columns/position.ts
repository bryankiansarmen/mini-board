export type Positioned = { id: string; position: number };

// Fractional position insertion logic. `position` is a float; reordering
// inserts a value between two neighbors instead of shifting every row.
// When two neighbors drift within 0.0001 the app re-normalizes.
//
//   calculateInsertPosition(null, 1)  -> 0   (insert before first)
//   calculateInsertPosition(1, null)  -> 2   (insert after last)
//   calculateInsertPosition(1, 2)     -> 1.5 (insert between)
//   calculateInsertPosition(null, null) -> 0  (empty list)

export function calculateInsertPosition(
  prev: number | null,
  next: number | null,
): number {
  if (prev === null && next === null) {
    return 0;
  }
  if (prev === null) {
    return next! - 1;
  }
  if (next === null) {
    return prev + 1;
  }
  return (prev + next) / 2;
}

// Given the full ordered list (with the moved item already at `index`),
// returns the position the item at `index` should take so it sorts between
// its new neighbors. `ordered` must be sorted by position.
export function calculatePositionAt(
  ordered: Positioned[],
  index: number,
): number {
  const prev = index > 0 ? (ordered[index - 1]?.position ?? null) : null;
  const next =
    index < ordered.length - 1 ? (ordered[index + 1]?.position ?? null) : null;
  return calculateInsertPosition(prev, next);
}

// The save that moves a column one step left or right, or null at either end.
// Columns with equal positions are ordered by id, so placing the moved column
// may not change the order. Its neighbor is then moved past it instead, and
// failing that the column goes on to the next slot that does change the order.
export function neighborColumnMove(
  columns: Positioned[],
  columnId: string,
  direction: "left" | "right",
): { columnId: string; position: number } | null {
  const sorted = sortByPosition(columns);
  const from = sorted.findIndex((c) => c.id === columnId);
  const step = direction === "left" ? -1 : 1;
  const to = from + step;
  if (from === -1 || to < 0 || to >= sorted.length) return null;

  // The move of one column to one slot, with the order it actually produces.
  function place(id: string, index: number) {
    const moved = sorted.find((c) => c.id === id)!;
    const reordered = sorted.filter((c) => c.id !== id);
    reordered.splice(index, 0, moved);
    const position = calculatePositionAt(reordered, index);
    const order = sortByPosition(
      sorted.map((c) => (c.id === id ? { id, position } : c)),
    );
    return { move: { columnId: id, position }, order };
  }

  const neighborId = sorted[to]!.id;
  for (const { move, order } of [
    place(columnId, to),
    place(neighborId, from),
  ]) {
    if (order[to]?.id === columnId && order[from]?.id === neighborId) {
      return move;
    }
  }

  for (let index = to; index >= 0 && index < sorted.length; index += step) {
    const { move, order } = place(columnId, index);
    const landed = order.findIndex((c) => c.id === columnId);
    if (Math.sign(landed - from) === step) return move;
  }
  return null;
}

function sortByPosition(columns: Positioned[]): Positioned[] {
  return [...columns].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  );
}
