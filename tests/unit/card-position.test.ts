import { describe, expect, it } from "vitest";
import {
  calculateCardPosition,
  computeCardMove,
  neighborMove,
} from "@/lib/cards/position";
import { sortCards } from "@/lib/realtime/reconcile";
import type { CardRow } from "@/types";

const card = (id: string, columnId: string, position: number): CardRow => ({
  id,
  column_id: columnId,
  title: `Card ${id}`,
  description: null,
  position,
  due_date: null,
  assignee_id: null,
  labels: [],
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

describe("calculateCardPosition", () => {
  it("returns 0 for an empty destination", () => {
    expect(calculateCardPosition([], 0)).toBe(0);
  });

  it("inserts at the front of a non-empty destination", () => {
    const dest = [card("a", "col", 0), card("b", "col", 1)];
    expect(calculateCardPosition(dest, 0)).toBe(-1);
  });

  it("inserts at the end of a non-empty destination", () => {
    const dest = [card("a", "col", 0), card("b", "col", 1)];
    expect(calculateCardPosition(dest, 2)).toBe(2);
  });

  it("inserts at the midpoint between two neighbors", () => {
    const dest = [card("a", "col", 0), card("b", "col", 1)];
    expect(calculateCardPosition(dest, 1)).toBe(0.5);
  });
});

describe("computeCardMove", () => {
  it("returns null when the card is unknown", () => {
    const cards = [card("a", "col-1", 0)];
    expect(computeCardMove(cards, "missing", "col-1", null)).toBeNull();
  });

  it("returns null when dropping a card onto itself", () => {
    const cards = [card("a", "col-1", 0), card("b", "col-1", 1)];
    expect(computeCardMove(cards, "a", "col-1", "a")).toBeNull();
  });

  it("moves a card into a different column (append when no over card)", () => {
    const cards = [
      card("a", "col-1", 0),
      card("b", "col-1", 1),
      card("c", "col-2", 0),
    ];
    const move = computeCardMove(cards, "a", "col-2", null);
    expect(move).toEqual({ columnId: "col-2", position: 1 });
  });

  it("moves a card into a different column before an existing card", () => {
    const cards = [
      card("a", "col-1", 0),
      card("b", "col-2", 0),
      card("c", "col-2", 1),
    ];
    const move = computeCardMove(cards, "a", "col-2", "c");
    expect(move).toEqual({ columnId: "col-2", position: 0.5 });
  });

  it("reorders within the same column", () => {
    const cards = [
      card("a", "col-1", 0),
      card("b", "col-1", 1),
      card("c", "col-1", 2),
    ];
    // Drag c to the front (over a).
    const move = computeCardMove(cards, "c", "col-1", "a");
    expect(move).toEqual({ columnId: "col-1", position: -1 });
  });

  it("drops after the target when dragging down a column", () => {
    const cards = [card("a", "c1", 0), card("b", "c1", 1), card("c", "c1", 2)];
    expect(computeCardMove(cards, "b", "c1", "c")).toEqual({
      columnId: "c1",
      position: 3,
    });
    expect(computeCardMove(cards, "a", "c1", "b")).toEqual({
      columnId: "c1",
      position: 1.5,
    });
  });

  // With b hidden by a filter, a and c look like neighbors.
  it("lands directly next to the target when a hidden card is nearby", () => {
    const cards = [
      card("a", "col-2", 0),
      card("b", "col-2", 1),
      card("c", "col-2", 2),
      card("x", "col-1", 0),
    ];
    expect(computeCardMove(cards, "x", "col-2", "c")).toEqual({
      columnId: "col-2",
      position: 1.5,
    });
  });
});

describe("neighborMove", () => {
  const cards = [card("a", "c1", 0), card("b", "c1", 1), card("c", "c1", 2)];

  // The order on screen once the move has been applied.
  function orderAfter(
    list: CardRow[],
    cardId: string,
    direction: "up" | "down",
  ) {
    const place = neighborMove(list, cardId, direction);
    return sortCards(
      list.map((c) =>
        c.id === cardId && place ? { ...c, position: place.position } : c,
      ),
    )
      .map((c) => c.id)
      .join("");
  }

  it("moves one place up or down within the column", () => {
    expect(neighborMove(cards, "c", "up")).toEqual({
      columnId: "c1",
      position: 0.5,
    });
    expect(neighborMove(cards, "a", "down")).toEqual({
      columnId: "c1",
      position: 1.5,
    });
  });

  it("moves to either end of the column", () => {
    expect(neighborMove(cards, "b", "up")).toEqual({
      columnId: "c1",
      position: -1,
    });
    expect(neighborMove(cards, "b", "down")).toEqual({
      columnId: "c1",
      position: 3,
    });
  });

  it("returns null at the ends and for an unknown card", () => {
    expect(neighborMove(cards, "a", "up")).toBeNull();
    expect(neighborMove(cards, "c", "down")).toBeNull();
    expect(neighborMove(cards, "missing", "up")).toBeNull();
  });

  it("ignores the cards of other columns", () => {
    const others = [card("x", "c0", 0), ...cards, card("y", "c2", 9)];
    expect(neighborMove(others, "a", "up")).toBeNull();
    expect(neighborMove(others, "c", "down")).toBeNull();
  });

  it("changes the order when positions are tied", () => {
    const tied = [card("a", "c1", 1), card("b", "c1", 1), card("c", "c1", 1)];
    // Between two tied cards there is no room, so it goes past both.
    expect(orderAfter(tied, "c", "up")).toBe("cab");
    expect(orderAfter(tied, "a", "down")).toBe("bca");
    expect(orderAfter(tied, "b", "up")).toBe("bac");
    expect(orderAfter(tied, "b", "down")).toBe("acb");
  });

  it("changes the order when the gap is too small to divide", () => {
    const close = [
      card("b", "c1", 1),
      card("c", "c1", 1 + Number.EPSILON),
      card("a", "c1", 2),
      card("d", "c1", 3),
    ];
    expect(orderAfter(close, "d", "up")).toBe("bcda");
    expect(orderAfter(close, "a", "up")).toBe("abcd");
  });
});
