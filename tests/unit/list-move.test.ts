import { describe, expect, it } from "vitest";
import {
  moveByStep,
  moveToIndex,
  neighborsOf,
  type ListMove,
} from "@/lib/shared/listMove";
import type { Positioned } from "@/lib/columns/position";

const list = (positions: Record<string, number>): Positioned[] =>
  Object.entries(positions).map(([id, position]) => ({ id, position }));

// The order on screen once the shown positions are applied.
function orderAfter(items: Positioned[], move: ListMove | null) {
  const shown = new Map(move?.shown.map((item) => [item.id, item.position]));
  return items
    .map(({ id, position }) => ({ id, position: shown.get(id) ?? position }))
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((item) => item.id)
    .join("");
}

describe("moveToIndex", () => {
  const others = list({ a: 0, b: 1 });

  it("puts the item at the index, with a position to match", () => {
    expect(moveToIndex(others, "x", 0)).toEqual({
      id: "x",
      order: ["x", "a", "b"],
      shown: [{ id: "x", position: -1 }],
    });
    expect(moveToIndex(others, "x", 1)).toEqual({
      id: "x",
      order: ["a", "x", "b"],
      shown: [{ id: "x", position: 0.5 }],
    });
    expect(moveToIndex(others, "x", 2)).toEqual({
      id: "x",
      order: ["a", "b", "x"],
      shown: [{ id: "x", position: 2 }],
    });
  });

  it("starts an empty list at 0", () => {
    expect(moveToIndex([], "x", 0)).toEqual({
      id: "x",
      order: ["x"],
      shown: [{ id: "x", position: 0 }],
    });
  });

  it.each([
    ["equal", { a: 1, b: 1 }],
    ["too close to divide", { a: 1, b: 1 + Number.EPSILON }],
    ["too large to add up", { a: 1.7e308, b: 1.75e308 }],
  ])("re-spaces the whole list when positions are %s", (_name, positions) => {
    expect(moveToIndex(list(positions), "x", 1).shown).toEqual([
      { id: "a", position: 0 },
      { id: "x", position: 1 },
      { id: "b", position: 2 },
    ]);
  });

  it("re-spaces when there is no larger or smaller number at an end", () => {
    const far = list({ a: -1e300, b: 1e300 });
    expect(moveToIndex(far, "x", 0).shown).toHaveLength(3);
    expect(moveToIndex(far, "x", 2).shown).toHaveLength(3);
  });
});

describe("neighborsOf", () => {
  const others = list({ a: 0, b: 1, c: 2, d: 3 });
  const between = (index: number, ...passOver: string[]) => {
    const move = moveToIndex(others, "x", index);
    const { afterId, beforeId } = neighborsOf(move, new Set(passOver));
    return [afterId, beforeId];
  };

  it("names the items on either side, and null for an end of the list", () => {
    expect(between(0)).toEqual([null, "a"]);
    expect(between(2)).toEqual(["b", "c"]);
    expect(between(4)).toEqual(["d", null]);
  });

  it("passes over items that did not stay, to the next one that did", () => {
    expect(between(2, "b")).toEqual(["a", "c"]);
    expect(between(2, "b", "c")).toEqual(["a", "d"]);
    expect(between(1, "a")).toEqual([null, "b"]);
    expect(between(4, "d")).toEqual(["c", null]);
  });
});

describe("moveByStep", () => {
  it.each([
    ["apart", { a: 0, b: 1, c: 2, d: 3 }],
    ["equal", { a: 1, b: 1, c: 1, d: 1 }],
  ])("moves exactly one step when positions are %s", (_name, positions) => {
    const items = list(positions);
    const after = (id: string, step: 1 | -1) =>
      orderAfter(items, moveByStep(items, id, step));
    expect(after("d", -1)).toBe("abdc");
    expect(after("c", -1)).toBe("acbd");
    expect(after("b", -1)).toBe("bacd");
    expect(after("a", 1)).toBe("bacd");
    expect(after("b", 1)).toBe("acbd");
    expect(after("c", 1)).toBe("abdc");
  });

  it("has nowhere to go past either end, or for an unknown item", () => {
    const items = list({ a: 0, b: 1 });
    expect(moveByStep(items, "a", -1)).toBeNull();
    expect(moveByStep(items, "b", 1)).toBeNull();
    expect(moveByStep(items, "missing", -1)).toBeNull();
    expect(moveByStep(items, "missing", 1)).toBeNull();
  });
});
