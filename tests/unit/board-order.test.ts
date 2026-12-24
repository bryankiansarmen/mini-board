import { describe, expect, it } from "vitest";
import { placeBoard, positionForStep, sortBoards } from "@/lib/boards/order";
import type { Positioned } from "@/lib/columns/position";

const boards = (...positions: number[]): Positioned[] =>
  positions.map((position, index) => ({ id: "abcd"[index]!, position }));

const ids = (list: Positioned[]) => list.map((board) => board.id).join("");

// Moves one step the way the list does, then saves the way the action does.
function step(list: Positioned[], id: string, by: 1 | -1) {
  const position = positionForStep(list, id, by);
  return position === null ? list : placeBoard(list, id, position);
}

describe("sortBoards", () => {
  it("orders by position, then by id", () => {
    const list = [
      { id: "c", position: 1 },
      { id: "b", position: 0 },
      { id: "a", position: 1 },
    ];
    expect(ids(sortBoards(list))).toBe("bac");
  });
});

describe("moving a board one step", () => {
  it("swaps it with its neighbor", () => {
    expect(ids(step(boards(0, 1, 2), "a", 1))).toBe("bac");
    expect(ids(step(boards(0, 1, 2), "c", -1))).toBe("acb");
  });

  it("has nowhere to go past either end", () => {
    expect(positionForStep(boards(0, 1), "a", -1)).toBeNull();
    expect(positionForStep(boards(0, 1), "b", 1)).toBeNull();
    expect(positionForStep(boards(0, 1), "missing", 1)).toBeNull();
  });

  it("changes the order when every position is tied", () => {
    const tied = boards(5, 5, 5, 5);
    expect(ids(step(tied, "c", -1))).toBe("acbd");
    expect(ids(step(tied, "b", 1))).toBe("acbd");
    expect(ids(step(tied, "a", 1))).toBe("bacd");
    expect(ids(step(tied, "d", -1))).toBe("abdc");
  });

  it("stays right over repeated moves", () => {
    let list = boards(0, 1, 2, 3);
    for (let i = 0; i < 40; i += 1) {
      const before = ids(list);
      list = step(list, before[2]!, -1);
      expect(ids(list)).toBe(before[0] + before[2] + before[1] + before[3]);
    }
  });
});

describe("placeBoard", () => {
  it("leaves well spaced positions alone", () => {
    expect(placeBoard(boards(0, 4, 9), "c", 2)).toEqual([
      { id: "a", position: 0 },
      { id: "c", position: 2 },
      { id: "b", position: 4 },
    ]);
  });

  it("respaces once positions have drifted", () => {
    expect(placeBoard(boards(0, 1, 2), "c", 0.00001)).toEqual([
      { id: "a", position: 0 },
      { id: "c", position: 1 },
      { id: "b", position: 2 },
    ]);
  });

  it("gives the same result when applied twice", () => {
    const once = placeBoard(boards(0, 1, 2), "a", 1.5);
    expect(placeBoard(once, "a", 1.5)).toEqual(once);
  });
});
