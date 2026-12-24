import { calculatePositionAt, type Positioned } from "@/lib/columns/position";
import {
  detectPositionDrift,
  renormalizePositions,
} from "@/lib/shared/normalize";

// Ties on position break by id, so the order is the same everywhere.
export function sortBoards<T extends Positioned>(boards: T[]): T[] {
  return [...boards].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  );
}

// Respaces to whole numbers, keeping the order, once positions are too close to
// fit another one between them. Tied positions count as too close.
function respaceIfDrifted<T extends Positioned>(sorted: T[]): T[] {
  if (!detectPositionDrift(sorted.map((board) => board.position))) {
    return sorted;
  }
  const respaced = renormalizePositions(sorted);
  return sorted.map((board, index) => ({
    ...board,
    position: respaced[index]!.position,
  }));
}

// The boards after one is saved at a new position. The screen and the server
// both apply this, so a position picked from one means the same on the other.
export function placeBoard<T extends Positioned>(
  boards: T[],
  id: string,
  position: number,
): T[] {
  const spaced = respaceIfDrifted(sortBoards(boards));
  return respaceIfDrifted(
    sortBoards(
      spaced.map((board) =>
        board.id === id ? { ...board, position } : board,
      ),
    ),
  );
}

// The position that moves a board one step earlier (-1) or later (1), or null
// when it has nowhere to go.
export function positionForStep(
  boards: Positioned[],
  id: string,
  step: 1 | -1,
): number | null {
  const spaced = respaceIfDrifted(sortBoards(boards));
  const from = spaced.findIndex((board) => board.id === id);
  const to = from + step;
  if (from === -1 || to < 0 || to >= spaced.length) return null;

  const reordered = [...spaced];
  reordered.splice(to, 0, ...reordered.splice(from, 1));
  return calculatePositionAt(reordered, to);
}
