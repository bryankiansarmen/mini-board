import { beforeEach, describe, expect, it } from "vitest";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import {
  cardPlaces,
  columnPositions,
  useBoardStore,
  type CardPlace,
} from "@/lib/store/board";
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
  updated_at: "2026-01-01T00:00:00Z",
});

function echo<T extends { id: string }>(
  table: string,
  row: T,
): RealtimePostgresChangesPayload<T> {
  return {
    eventType: "UPDATE",
    schema: "public",
    table,
    commit_timestamp: "2026-01-01T00:00:00Z",
    new: row,
    old: { id: row.id },
    errors: [],
  } as unknown as RealtimePostgresChangesPayload<T>;
}

// Drives the trackers and the store the way a move does: show the target at
// once, then apply whatever revert the settled save asks for. Every test has to
// settle all its moves, because the trackers outlive it.
function cardMoves() {
  const shown = (): CardPlace => ({
    columnId: store().cards[0].column_id,
    position: store().cards[0].position,
  });
  return {
    shown,
    move(target: CardPlace) {
      cardPlaces.start("card", shown(), target);
      store().moveCardOptimistic("card", target.columnId, target.position);
      return (ok: boolean, saved = target) => {
        const revert = cardPlaces.settle("card", ok ? saved : null);
        if (revert) {
          store().revertCardMove("card", revert.attempted, revert.previous);
        }
      };
    },
  };
}

function columnMoves() {
  const shown = () => store().columns[0].position;
  return {
    shown,
    move(target: number) {
      columnPositions.start("column", shown(), target);
      store().moveColumnOptimistic("column", target);
      return (ok: boolean, saved = target) => {
        const revert = columnPositions.settle("column", ok ? saved : null);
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
    expect(moves.shown()).toEqual(B);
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

  it("stays at the second target while the first save comes back", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    const second = moves.move(C);
    store().hydrateCards([card(B)]);
    expect(moves.shown()).toEqual(C);
    store().reconcileCard(echo("cards", card(B)));
    expect(moves.shown()).toEqual(C);
    first(true);
    store().hydrateCards([card(B)]);
    expect(moves.shown()).toEqual(C);
    second(true);
    expect(moves.shown()).toEqual(C);
  });

  it("applies other fields while a move is pending", () => {
    const moves = cardMoves();
    const only = moves.move(B);
    store().reconcileCard(echo("cards", { ...card(A), title: "Renamed" }));
    expect(store().cards[0].title).toBe("Renamed");
    expect(moves.shown()).toEqual(B);
    store().hydrateCards([{ ...card(A), title: "Again" }]);
    expect(store().cards[0].title).toBe("Again");
    expect(moves.shown()).toEqual(B);
    only(true);
    expect(moves.shown()).toEqual(B);
  });

  it("gives way to a teammate's later place when the response comes first", () => {
    const moves = cardMoves();
    const only = moves.move(B);
    store().reconcileCard(echo("cards", card(B)));
    store().reconcileCard(echo("cards", card(D)));
    store().hydrateCards([card(D)]);
    expect(moves.shown()).toEqual(B);
    only(true);
    expect(moves.shown()).toEqual(D);
  });

  it("gives way to a teammate's later place when the response comes last", () => {
    const moves = cardMoves();
    const only = moves.move(B);
    store().reconcileCard(echo("cards", card(B)));
    store().reconcileCard(echo("cards", card(D)));
    only(true);
    expect(moves.shown()).toEqual(D);
    store().hydrateCards([card(D)]);
    expect(moves.shown()).toEqual(D);
  });

  it("keeps our place when it was saved after a teammate's", () => {
    const moves = cardMoves();
    const only = moves.move(B);
    store().reconcileCard(echo("cards", card(D)));
    store().reconcileCard(echo("cards", card(B)));
    only(true);
    expect(moves.shown()).toEqual(B);
  });

  it("keeps a move made after a teammate's place was seen", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    store().reconcileCard(echo("cards", card(D)));
    const second = moves.move(C);
    first(true);
    second(true);
    expect(moves.shown()).toEqual(C);
  });

  it("does not take the late echo of an earlier save for a teammate's", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    const second = moves.move(C);
    const third = moves.move(A);
    first(true);
    second(true);
    store().reconcileCard(echo("cards", card(B)));
    third(true);
    expect(moves.shown()).toEqual(A);
  });

  it("does not bring back a deleted card", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    const second = moves.move(C);
    store().hydrateCards([]);
    expect(store().cards).toEqual([]);
    first(true);
    second(false);
    expect(store().cards).toEqual([]);
  });

  it("sorts hydrated cards by the places shown", () => {
    const other = { ...card({ columnId: "b", position: 1 }), id: "other" };
    store().hydrateCards([card(A), other]);
    const moves = cardMoves();
    const only = moves.move({ columnId: "b", position: 2 });
    store().hydrateCards([card(A), other]);
    expect(store().cards.map((c) => c.id)).toEqual(["other", "card"]);
    only(true);
  });

  it("takes the place the server gave when it differs from the one shown", () => {
    const moves = cardMoves();
    moves.move(B)(true, D);
    expect(moves.shown()).toEqual(D);
  });

  it("returns to the place the server gave when a later save fails", () => {
    const moves = cardMoves();
    const first = moves.move(B);
    const second = moves.move(C);
    first(true, D);
    expect(moves.shown()).toEqual(C);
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

  it("stays at the second target while the first save comes back", () => {
    const moves = columnMoves();
    const first = moves.move(1);
    const second = moves.move(2);
    store().hydrateColumns([{ ...column(1), title: "Renamed" }]);
    expect(moves.shown()).toBe(2);
    expect(store().columns[0].title).toBe("Renamed");
    store().reconcileColumn(echo("columns", column(1)));
    expect(moves.shown()).toBe(2);
    first(true);
    second(true);
    expect(moves.shown()).toBe(2);
  });

  it("takes a position of 0 from the server", () => {
    const moves = columnMoves();
    moves.move(1)(true, 0);
    expect(moves.shown()).toBe(0);
  });

  it("gives way to a teammate's later place", () => {
    const moves = columnMoves();
    const only = moves.move(1);
    store().reconcileColumn(echo("columns", column(1)));
    store().reconcileColumn(echo("columns", column(7)));
    only(true);
    expect(moves.shown()).toBe(7);
  });
});
