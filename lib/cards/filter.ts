import type { CardRow } from "@/types";

export type CardFilter = {
  text: string;
  // A user id, or "unassigned" for cards that nobody has.
  assignee: string | "unassigned" | null;
  due: "overdue" | "week" | null;
};

export const EMPTY_FILTER: CardFilter = {
  text: "",
  assignee: null,
  due: null,
};

export function isFilterActive(filter: CardFilter): boolean {
  return (
    filter.text.trim() !== "" ||
    filter.assignee !== null ||
    filter.due !== null
  );
}

// Due dates are calendar days without a timezone, so this counts in UTC, where
// every day has 24 hours.
function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The cards that match every part of the filter, in the order given.
//   today - the user's local date as YYYY-MM-DD
export function filterCards(
  cards: CardRow[],
  filter: CardFilter,
  today: string,
): CardRow[] {
  const text = filter.text.trim().toLowerCase();
  const weekEnd = addDays(today, 6);

  function matchesText(card: CardRow) {
    return [card.title, ...(card.labels ?? [])].some((value) =>
      value.toLowerCase().includes(text),
    );
  }

  function matchesAssignee(card: CardRow) {
    if (filter.assignee === null) return true;
    if (filter.assignee === "unassigned") return card.assignee_id === null;
    return card.assignee_id === filter.assignee;
  }

  function matchesDue(card: CardRow) {
    if (filter.due === null) return true;
    if (!card.due_date) return false;
    if (filter.due === "overdue") return card.due_date < today;
    return card.due_date >= today && card.due_date <= weekEnd;
  }

  return cards.filter(
    (card) => matchesText(card) && matchesAssignee(card) && matchesDue(card),
  );
}

// A card keeps the id of an assignee who has left the workspace, but the board
// shows it as unassigned. This lets the filter find it the same way.
export function clearFormerAssignees(
  cards: CardRow[],
  memberIds: ReadonlySet<string>,
): CardRow[] {
  return cards.map((card) =>
    card.assignee_id && !memberIds.has(card.assignee_id)
      ? { ...card, assignee_id: null }
      : card,
  );
}
