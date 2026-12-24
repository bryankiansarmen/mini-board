import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTER,
  clearFormerAssignees,
  filterCards,
  isFilterActive,
  type CardFilter,
} from "@/lib/cards/filter";
import type { CardRow } from "@/types";

const today = "2026-12-23";

const card = (id: string, fields: Partial<CardRow> = {}): CardRow => ({
  id,
  column_id: "col",
  title: `Card ${id}`,
  description: null,
  position: 0,
  due_date: null,
  assignee_id: null,
  labels: [],
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  ...fields,
});

function matches(cards: CardRow[], filter: Partial<CardFilter>) {
  return filterCards(cards, { ...EMPTY_FILTER, ...filter }, today).map(
    (c) => c.id,
  );
}

describe("isFilterActive", () => {
  it("is false for the empty filter and for blank text", () => {
    expect(isFilterActive(EMPTY_FILTER)).toBe(false);
    expect(isFilterActive({ ...EMPTY_FILTER, text: "  " })).toBe(false);
  });

  it("is true for each part on its own", () => {
    expect(isFilterActive({ ...EMPTY_FILTER, text: "a" })).toBe(true);
    expect(isFilterActive({ ...EMPTY_FILTER, assignee: "unassigned" })).toBe(
      true,
    );
    expect(isFilterActive({ ...EMPTY_FILTER, due: "week" })).toBe(true);
  });
});

describe("filterCards", () => {
  it("returns every card, in order, for the empty filter", () => {
    const cards = [card("b"), card("a", { due_date: "2020-01-01" })];
    expect(matches(cards, {})).toEqual(["b", "a"]);
    expect(matches(cards, { text: "   " })).toEqual(["b", "a"]);
  });

  it("matches title or label, ignoring case and surrounding spaces", () => {
    const cards = [
      card("title", { title: "Fix the Login page" }),
      card("label", { labels: ["ui", "LOGIN"] }),
      card("other", { title: "Something else", description: "login" }),
    ];
    expect(matches(cards, { text: "  logIN " })).toEqual(["title", "label"]);
    expect(matches(cards, { text: "the login" })).toEqual(["title"]);
    expect(matches(cards, { text: "nothing" })).toEqual([]);
  });

  it("matches one assignee, or cards with none", () => {
    const cards = [
      card("mine", { assignee_id: "me" }),
      card("theirs", { assignee_id: "them" }),
      card("free"),
    ];
    expect(matches(cards, { assignee: "me" })).toEqual(["mine"]);
    expect(matches(cards, { assignee: "unassigned" })).toEqual(["free"]);
  });

  const dated = [
    "2026-12-22",
    "2026-12-23",
    "2026-12-29",
    "2026-12-30",
  ].map((due_date) => card(due_date, { due_date }));

  it("finds cards due before today", () => {
    expect(matches([...dated, card("none")], { due: "overdue" })).toEqual([
      "2026-12-22",
    ]);
  });

  it("finds cards due in the seven days from today", () => {
    expect(matches([...dated, card("none")], { due: "week" })).toEqual([
      "2026-12-23",
      "2026-12-29",
    ]);
  });

  it("counts the seven days across a year end", () => {
    const cards = ["2027-01-04", "2027-01-05"].map((due_date) =>
      card(due_date, { due_date }),
    );
    expect(
      filterCards(cards, { ...EMPTY_FILTER, due: "week" }, "2026-12-29").map(
        (c) => c.id,
      ),
    ).toEqual(["2027-01-04"]);
  });

  it("combines filters with AND", () => {
    const all = { title: "Ship", assignee_id: "me", due_date: "2026-12-22" };
    const cards = [
      card("all", all),
      card("text", { ...all, title: "Other" }),
      card("assignee", { ...all, assignee_id: null }),
      card("due", { ...all, due_date: null }),
    ];
    expect(
      matches(cards, { text: "ship", assignee: "me", due: "overdue" }),
    ).toEqual(["all"]);
  });
});

describe("clearFormerAssignees", () => {
  it("treats a card whose assignee has left as unassigned", () => {
    const cards = [
      card("left", { assignee_id: "gone" }),
      card("here", { assignee_id: "me" }),
      card("free"),
    ];
    const cleared = clearFormerAssignees(cards, new Set(["me"]));
    expect(cleared.map((c) => c.assignee_id)).toEqual([null, "me", null]);
    expect(cards[0].assignee_id).toBe("gone");
  });
});
