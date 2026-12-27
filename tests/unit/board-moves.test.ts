import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useBoardMoves } from "@/lib/board/useBoardMoves";
import { moveToIndex } from "@/lib/shared/listMove";
import { useBoardStore } from "@/lib/store/board";
import type { CardRow, ColumnRow } from "@/types";

const actions = vi.hoisted(() => ({
  moveCard: vi.fn(),
  reorderColumn: vi.fn(),
}));

vi.mock("@/lib/cards/actions", () => ({
  moveCard: actions.moveCard,
  respaceCards: vi.fn(),
}));
vi.mock("@/lib/columns/actions", () => ({
  reorderColumn: actions.reorderColumn,
  respaceColumns: vi.fn(),
}));

const version = (second: number) => `2026-01-01T00:00:0${second}.000Z`;

const column = (id: string, position: number, second = 1): ColumnRow => ({
  id,
  board_id: "board",
  title: `Column ${id}`,
  position,
  created_at: version(0),
  updated_at: version(second),
});

const store = () => useBoardStore.getState();

// Rendering once is enough: a move reads and writes the store, not React state.
function renderMoves() {
  let moves!: ReturnType<typeof useBoardMoves>;
  function Board() {
    moves = useBoardMoves({
      boardId: "board",
      onCardsChange: () => {},
      onColumnsChange: () => {},
      onError: () => {},
    });
    return null;
  }
  renderToStaticMarkup(createElement(Board));
  return moves;
}

// Holds back the response of the next save until it is given.
function holdResponse<T>(action: {
  mockReturnValueOnce: (p: Promise<T>) => unknown;
}) {
  const { promise, resolve } = Promise.withResolvers<T>();
  action.mockReturnValueOnce(promise);
  return resolve;
}

beforeEach(() => {
  useBoardStore.setState({ cards: [], columns: [] });
});

describe("a card whose save response arrives late", () => {
  // The store remembers what was deleted, so each test needs its own ids.
  let from: string;
  let to: string;
  let cardId: string;

  const card = (
    columnId: string,
    position: number,
    second: number,
  ): CardRow => ({
    id: cardId,
    column_id: columnId,
    title: "Card",
    description: null,
    position,
    due_date: null,
    assignee_id: null,
    labels: [],
    created_at: version(0),
    updated_at: version(second),
  });
  const placeOfCard = () => {
    const shown = store().cards.find(({ id }) => id === cardId);
    return shown && [shown.column_id, shown.position];
  };

  // Moves the card from position 5 of `from` to the empty column `to`.
  function startMove() {
    const respond = holdResponse<{ cards: CardRow[] }>(actions.moveCard);
    const ended = renderMoves().moveCardTo(() => ({
      columnId: to,
      ...moveToIndex([], cardId, 0),
    }));
    return (saved: CardRow) => {
      respond({ cards: [saved] });
      return ended;
    };
  }

  beforeEach(() => {
    from = crypto.randomUUID();
    to = crypto.randomUUID();
    cardId = crypto.randomUUID();
    store().hydrateColumns([column(from, 0), column(to, 1)]);
    store().hydrateCards([card(from, 5, 1)]);
  });

  it("shows where a teammate has since moved it back to", async () => {
    const respond = startMove();
    store().hydrateCards([card(from, 5, 3)]);
    await respond(card(to, 0, 2));
    expect(placeOfCard()).toEqual([from, 5]);
  });

  it("goes back there when the user's next move of it fails", async () => {
    const respond = startMove();
    actions.moveCard.mockResolvedValueOnce({ error: "Failed" });
    const next = renderMoves().moveCardTo(() => ({
      columnId: "next",
      ...moveToIndex([], cardId, 0),
    }));
    store().hydrateCards([card(from, 5, 3)]);
    await respond(card(to, 0, 2));
    await next;
    expect(placeOfCard()).toEqual([from, 5]);
  });

  it("still shows there once the column it was moved to is deleted", async () => {
    const respond = startMove();
    const movedBack = card(from, 5, 3);
    store().hydrateCards([movedBack]);
    await respond(card(to, 0, 2));
    store().reconcileColumn({
      eventType: "DELETE",
      schema: "public",
      table: "columns",
      commit_timestamp: version(4),
      new: {},
      old: { id: to },
      errors: [],
    });
    store().hydrateCards([movedBack]);
    expect(placeOfCard()).toEqual([from, 5]);
  });

  it("shows where it was saved when the response is the newest version", async () => {
    const respond = startMove();
    store().hydrateCards([card(from, 5, 1)]);
    await respond(card(to, 7, 2));
    expect(placeOfCard()).toEqual([to, 7]);
  });

  it("shows where it was saved when a teammate has since only edited it", async () => {
    const respond = startMove();
    store().hydrateCards([{ ...card(to, 7, 3), title: "Renamed" }]);
    await respond(card(to, 7, 2));
    expect(placeOfCard()).toEqual([to, 7]);
    expect(store().cards[0]?.title).toBe("Renamed");
  });
});

describe("a column whose save response arrives late", () => {
  const order = () => store().columns.map(({ id }) => id);

  // Moves column "a" to after "b".
  function startMove() {
    const respond = holdResponse<{ columns: ColumnRow[] }>(
      actions.reorderColumn,
    );
    const ended = renderMoves().moveColumnTo(() =>
      moveToIndex([{ id: "b", position: 1 }], "a", 1),
    );
    return (saved: ColumnRow) => {
      respond({ columns: [saved] });
      return ended;
    };
  }

  beforeEach(() => store().hydrateColumns([column("a", 0), column("b", 1)]));

  it("shows where a teammate has since moved it back to", async () => {
    const respond = startMove();
    store().hydrateColumns([column("a", 0, 3), column("b", 1)]);
    await respond(column("a", 2, 2));
    expect(order()).toEqual(["a", "b"]);
  });

  it("shows where it was saved when the response is the newest version", async () => {
    const respond = startMove();
    store().hydrateColumns([column("a", 0), column("b", 1)]);
    await respond(column("a", 2, 2));
    expect(order()).toEqual(["b", "a"]);
  });
});
