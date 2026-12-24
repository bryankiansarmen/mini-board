import { describe, expect, it } from "vitest";
import { cardDropTarget, type DropColumn } from "@/lib/board/dropTarget";

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

// Two columns 100 wide with a 20 gap. Each list starts at 50, below a header.
// Cards are 40 high and 10 apart.
const cardAt = (id: string, left: number, top: number) => ({
  id,
  rect: box(left + 5, top, 90, 40),
});
const full: DropColumn = { id: "drop-1", list: box(0, 50, 100, 160) };
const empty: DropColumn = { id: "drop-2", list: box(120, 50, 100, 60) };
const cards = [
  cardAt("a", 0, 60),
  cardAt("b", 0, 110),
  cardAt("c", 0, 160),
];

function target(x: number, y: number, activeId = "other", list = cards) {
  return cardDropTarget({ x, y }, activeId, [full, empty], list);
}

describe("cardDropTarget", () => {
  it("picks the card under the point, even at the center of its column", () => {
    expect(target(50, 130)).toBe("b");
    expect(target(50, 80, "other", [cards[0]])).toBe("a");
  });

  it("does not depend on the order of the cards", () => {
    expect(target(50, 105, "other", [...cards].reverse())).toBe("b");
    expect(target(50, 105, "a", [...cards].reverse())).toBe("a");
  });

  it("returns the dragged card over its own place", () => {
    expect(target(50, 130, "b")).toBe("b");
  });

  it("picks the card that makes a drop in a gap land in that gap", () => {
    // Coming from elsewhere or from below, the card goes before its target.
    expect(target(50, 105)).toBe("b");
    expect(target(50, 105, "c")).toBe("b");
    // Moving down, it goes after its target.
    expect(target(50, 155, "a")).toBe("b");
    // Beside its own place, nothing changes.
    expect(target(50, 105, "a")).toBe("a");
    expect(target(50, 105, "b")).toBe("b");
  });

  it("picks the first card from the header", () => {
    expect(target(50, 20)).toBe("a");
  });

  it("picks the column below its last card and when it shows none", () => {
    expect(target(50, 205)).toBe("drop-1");
    expect(target(50, 400)).toBe("drop-1");
    expect(target(170, 80)).toBe("drop-2");
    expect(target(170, 20)).toBe("drop-2");
  });

  it("picks the nearest column from between or beside the columns", () => {
    expect(target(105, 130)).toBe("b");
    expect(target(118, 130)).toBe("drop-2");
    expect(target(900, 130)).toBe("drop-2");
  });

  it("ignores cards scrolled out of their list", () => {
    // The list ends at 210, with cards past both of its edges.
    const scrolled = [-40, 10, 60, 110, 160, 210, 260].map((top) =>
      cardAt(`at ${top}`, 0, top),
    );
    expect(target(50, 230, "other", scrolled)).toBe("drop-1");
    expect(target(50, 20, "other", scrolled)).toBe("at 60");
  });

  it("returns null without columns", () => {
    expect(cardDropTarget({ x: 0, y: 0 }, "a", [], cards)).toBeNull();
  });
});
