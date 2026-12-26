import { describe, expect, it } from "vitest";
import {
  computeCardMove,
  moveToColumn,
  neighborMove,
} from "@/lib/cards/position";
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

// A move that needs no re-spacing.
const move = (
  id: string,
  columnId: string,
  [afterId, beforeId]: [string | null, string | null],
  position: number,
) => ({ id, columnId, afterId, beforeId, shown: [{ id, position }] });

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
    const result = computeCardMove(cards, "a", "col-2", null);
    expect(result).toEqual(move("a", "col-2", ["c", null], 1));
  });

  it("moves a card into a different column before an existing card", () => {
    const cards = [
      card("a", "col-1", 0),
      card("b", "col-2", 0),
      card("c", "col-2", 1),
    ];
    const result = computeCardMove(cards, "a", "col-2", "c");
    expect(result).toEqual(move("a", "col-2", ["b", "c"], 0.5));
  });

  it("reorders within the same column", () => {
    const cards = [
      card("a", "col-1", 0),
      card("b", "col-1", 1),
      card("c", "col-1", 2),
    ];
    // Drag c to the front (over a).
    const result = computeCardMove(cards, "c", "col-1", "a");
    expect(result).toEqual(move("c", "col-1", [null, "a"], -1));
  });

  it("drops after the target when dragging down a column", () => {
    const cards = [card("a", "c1", 0), card("b", "c1", 1), card("c", "c1", 2)];
    expect(computeCardMove(cards, "b", "c1", "c")).toEqual(
      move("b", "c1", ["c", null], 3),
    );
    expect(computeCardMove(cards, "a", "c1", "b")).toEqual(
      move("a", "c1", ["b", "c"], 1.5),
    );
  });

  // With b hidden by a filter, a and c look like neighbors.
  it("lands directly next to the target when a hidden card is nearby", () => {
    const cards = [
      card("a", "col-2", 0),
      card("b", "col-2", 1),
      card("c", "col-2", 2),
      card("x", "col-1", 0),
    ];
    expect(computeCardMove(cards, "x", "col-2", "c")).toEqual(
      move("x", "col-2", ["b", "c"], 1.5),
    );
  });
});

describe("moveToColumn", () => {
  const cards = [card("a", "c1", 0), card("b", "c2", 5), card("c", "c2", 5)];

  it("goes after the last card of the column", () => {
    expect(moveToColumn(cards, "a", "c2")).toEqual(
      move("a", "c2", ["c", null], 6),
    );
  });

  it("goes nowhere when already there, or for an unknown card", () => {
    expect(moveToColumn(cards, "a", "c1")).toBeNull();
    expect(moveToColumn(cards, "missing", "c1")).toBeNull();
  });
});

describe("neighborMove", () => {
  // Cards of other columns and an unsorted list make no difference.
  const cards = [
    card("c", "c1", 2),
    card("x", "c0", 0),
    card("a", "c1", 0),
    card("y", "c2", 9),
    card("b", "c1", 1),
  ];

  it("moves one place up or down within the column", () => {
    expect(neighborMove(cards, "c", "up")).toEqual(
      move("c", "c1", ["a", "b"], 0.5),
    );
    expect(neighborMove(cards, "b", "down")).toEqual(
      move("b", "c1", ["c", null], 3),
    );
  });

  it("returns null at the ends and for an unknown card", () => {
    expect(neighborMove(cards, "a", "up")).toBeNull();
    expect(neighborMove(cards, "c", "down")).toBeNull();
    expect(neighborMove(cards, "missing", "up")).toBeNull();
  });
});
