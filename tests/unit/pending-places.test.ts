import { beforeEach, describe, expect, it } from "vitest";
import { createPendingPlaces } from "@/lib/board/pendingPlaces";
import { useBoardStore, type CardPlace } from "@/lib/store/board";
import type { CardRow, ColumnRow } from "@/types";

const store = () => useBoardStore.getState();

const A: CardPlace = { columnId: "a", position: 0 };
const B: CardPlace = { columnId: "b", position: 0 };
const C: CardPlace = { columnId: "c", position: 0 };
const D: CardPlace = { columnId: "d", position: 0 };

const card = (place: CardPlace): CardRow => ({
  id: "card",
  column_id: place.columnId,
  title: "Card",
  description: null,
  position: place.position,
  due_date: null,
  assignee_id: null,
  labels: [],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

const column = (position: number): ColumnRow => ({
  id: "column",
  board_id: "board",
  title: "Column",
  position,
  created_at: "2026-01-01T00:00:00Z",
});

// Drives the tracker against the real store the way a move does: show the
// target at once, then apply whatever revert the settled save asks for.
function cardMoves() {
  const places = createPendingPlaces<CardPlace>(
    (a, b) => a.columnId === b.columnId && a.position === b.position,
  );
  const shown = (): CardPlace => ({
    columnId: store().cards[0].column_id,
    position: store().cards[0].position,
  });
  return {
    shown,
    move(target: CardPlace) {
      places.start("card", shown(), target);
      store().moveCardOptimistic("card", target.columnId, target.position);
      return (ok: boolean) => {
        const revert = places.settle("card", target, ok);
        if (revert) {
          store().revertCardMove("card", revert.attempted, revert.previous);
        }
      };
    },
  };
}

function columnMoves() {
  const places = createPendingPlaces<number>((a, b) => a === b);
  const shown = () => store().columns[0].position;
  return {
    shown,
    move(target: number) {
      places.start("column", shown(), target);
      store().moveColumnOptimistic("column", target);
      return (ok: boolean) => {
        const revert = places.settle("column", target, ok);
        if (revert) {
          store().revertColumnMove("column", revert.attempted, revert.previous);
        }
      };
    },
  };
}

describe("overlapping card moves", () => {
  beforeEach(() => {
    useBoardStore.setState({ cards: [card(A)], columns: [] });
  });

  it("returns to the original place when both saves fail", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    const second = moves.move(C);
    first(false);
    expect(moves.shown()).toEqual(C);
    second(false);
    expect(moves.shown()).toEqual(A);
  });

  it("returns to the first target when only the second save fails", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    const second = moves.move(C);
    first(true);
    second(false);
    expect(moves.shown()).toEqual(B);
  });

  it("keeps the second target when only the first save fails", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    const second = moves.move(C);
    first(false);
    second(true);
    expect(moves.shown()).toEqual(C);
  });

  it("keeps a teammate's move that arrives while saving", () => {
    const moves = cardMoves();
    const only = moves.move(B);
    store().hydrateCards([card(D)]);
    only(false);
    expect(moves.shown()).toEqual(D);
  });

  it("reverts to a teammate's place when a later move starts from it", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    store().hydrateCards([card(D)]);
    const second = moves.move(C);
    first(false);
    second(false);
    expect(moves.shown()).toEqual(D);
  });

  it("starts afresh once nothing is pending", () => {
    const moves = cardMoves();
    moves.move(B)(true);
    moves.move(C)(false);
    expect(moves.shown()).toEqual(B);
  });
});

describe("overlapping column moves", () => {
  beforeEach(() => {
    useBoardStore.setState({ cards: [], columns: [column(0)] });
  });

  it("returns to the original position when both saves fail", () => {
    const moves = columnMoves();
    const first = moves.move(1);
    const second = moves.move(2);
    first(false);
    second(false);
    expect(moves.shown()).toBe(0);
  });

  it("returns to the first target when only the second save fails", () => {
    const moves = columnMoves();
    const first = moves.move(1);
    const second = moves.move(2);
    first(true);
    second(false);
    expect(moves.shown()).toBe(1);
  });
});
