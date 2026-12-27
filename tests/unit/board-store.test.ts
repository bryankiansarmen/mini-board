import { beforeEach, describe, expect, it } from "vitest";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { cardPlaces, columnPositions, useBoardStore } from "@/lib/store/board";
import type { CardRow, ColumnRow } from "@/types";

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

const column = (id: string, boardId: string, position: number): ColumnRow => ({
  id,
  board_id: boardId,
  title: `Column ${id}`,
  position,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

function columnPayload(
  eventType: "INSERT" | "UPDATE" | "DELETE",
  row: ColumnRow,
): RealtimePostgresChangesPayload<ColumnRow> {
  return {
    eventType,
    schema: "public",
    table: "columns",
    commit_timestamp: new Date().toISOString(),
    new: eventType === "DELETE" ? {} : row,
    old: eventType === "INSERT" ? {} : { id: row.id },
    errors: [],
  } as RealtimePostgresChangesPayload<ColumnRow>;
}

function cardPayload(
  eventType: "INSERT" | "UPDATE" | "DELETE",
  row: CardRow | null,
): RealtimePostgresChangesPayload<CardRow> {
  return {
    eventType,
    schema: "public",
    table: "cards",
    commit_timestamp: new Date().toISOString(),
    new: eventType === "DELETE" ? {} : (row ?? {}),
    old: eventType === "INSERT" ? {} : { id: row?.id ?? "" },
    errors: [],
  } as RealtimePostgresChangesPayload<CardRow>;
}

const store = () => useBoardStore.getState();

describe("useBoardStore", () => {
  beforeEach(() => {
    // Reset to a pristine store between tests.
    useBoardStore.setState({ cards: [], columns: [] });
  });

  it("starts empty", () => {
    expect(useBoardStore.getState().cards).toEqual([]);
    expect(useBoardStore.getState().columns).toEqual([]);
  });

  it("hydrates a card list", () => {
    const cards = [card("a", "col-1", 0), card("b", "col-1", 1)];
    useBoardStore.getState().hydrateCards(cards);
    expect(useBoardStore.getState().cards).toEqual(cards);
  });

  it("hydrates a column list", () => {
    const columns = [column("c1", "board-1", 0), column("c2", "board-1", 1)];
    useBoardStore.getState().hydrateColumns(columns);
    expect(useBoardStore.getState().columns).toEqual(columns);
  });

  it("moves a card optimistically (column + position)", () => {
    const cards = [
      card("a", "col-1", 0),
      card("b", "col-1", 1),
      card("c", "col-2", 0),
    ];
    useBoardStore.getState().hydrateCards(cards);

    useBoardStore.getState().moveCardOptimistic("b", "col-2", 1.5);

    const moved = useBoardStore.getState().cards.find((c) => c.id === "b");
    expect(moved?.column_id).toBe("col-2");
    expect(moved?.position).toBe(1.5);

    // Other cards untouched.
    const a = useBoardStore.getState().cards.find((c) => c.id === "a");
    expect(a?.column_id).toBe("col-1");
    expect(a?.position).toBe(0);
  });

  it("re-sorts cards after an optimistic move", () => {
    store().hydrateCards([
      card("a", "c1", 0),
      card("b", "c1", 1),
      card("c", "c1", 2),
    ]);
    store().moveCardOptimistic("c", "c1", 0.5);
    expect(store().cards.map((c) => c.id)).toEqual(["a", "c", "b"]);
  });

  it("reverts only the failed card", () => {
    store().hydrateCards([card("a", "c1", 0), card("b", "c1", 1)]);
    store().moveCardOptimistic("a", "c2", 0);
    store().moveCardOptimistic("b", "c2", 1);
    store().revertCardMove(
      "a",
      { columnId: "c2", position: 0 },
      { columnId: "c1", position: 0 },
    );
    expect(store().cards.find((c) => c.id === "a")).toMatchObject({
      column_id: "c1",
      position: 0,
    });
    expect(store().cards.find((c) => c.id === "b")).toMatchObject({
      column_id: "c2",
      position: 1,
    });
  });

  it("does not revert a card a teammate has since moved", () => {
    store().hydrateCards([card("a", "c3", 5)]);
    store().revertCardMove(
      "a",
      { columnId: "c2", position: 0 },
      { columnId: "c1", position: 0 },
    );
    expect(store().cards[0]).toMatchObject({ column_id: "c3", position: 5 });
  });

  it("moves a column and updates its position", () => {
    store().hydrateColumns([column("x", "b1", 0), column("y", "b1", 1)]);
    store().moveColumnOptimistic("y", -1);
    expect(store().columns.map((c) => [c.id, c.position])).toEqual([
      ["y", -1],
      ["x", 0],
    ]);
  });

  it("reverts a failed column move", () => {
    store().hydrateColumns([column("x", "b1", 0), column("y", "b1", 1)]);
    store().moveColumnOptimistic("y", -1);
    store().revertColumnMove("y", -1, 1);
    expect(store().columns.map((c) => [c.id, c.position])).toEqual([
      ["x", 0],
      ["y", 1],
    ]);
  });

  it("does not revert a column a teammate has since moved", () => {
    store().hydrateColumns([column("y", "b1", 7)]);
    store().revertColumnMove("y", -1, 1);
    expect(store().columns[0].position).toBe(7);
  });

  it("re-spaces cards", () => {
    store().hydrateCards([
      card("a", "c1", 5),
      card("b", "c1", 5.00001),
      card("c", "c2", 7),
    ]);
    store().applySavedCards([card("b", "c1", 0), card("a", "c1", 1)]);
    expect(store().cards.map((c) => [c.id, c.position])).toEqual([
      ["b", 0],
      ["a", 1],
      ["c", 7],
    ]);
  });

  it("re-spaces columns", () => {
    store().hydrateColumns([column("x", "b1", 5), column("y", "b1", 5.00001)]);
    store().applySavedColumns([column("x", "b1", 0), column("y", "b1", 1)]);
    expect(store().columns.map((c) => [c.id, c.position])).toEqual([
      ["x", 0],
      ["y", 1],
    ]);
  });

  it("reconciles a card INSERT/UPDATE via a Realtime payload", () => {
    useBoardStore
      .getState()
      .hydrateCards([card("a", "col-1", 0), card("b", "col-1", 1)]);

    useBoardStore
      .getState()
      .reconcileCard(cardPayload("UPDATE", card("a", "col-2", 2)));

    const moved = useBoardStore.getState().cards.find((c) => c.id === "a");
    expect(moved?.column_id).toBe("col-2");
    expect(useBoardStore.getState().cards).toHaveLength(2);
  });

  describe("a card older than the one held", () => {
    const at = (columnId: string, second: number): CardRow => ({
      ...card("a", columnId, 0),
      updated_at: `2026-01-01T00:00:0${second}.000Z`,
    });
    const columnOfA = () => store().cards.find((c) => c.id === "a")?.column_id;

    it.each(["INSERT", "UPDATE"] as const)("is ignored: %s", (eventType) => {
      store().hydrateCards([at("c1", 1)]);
      store().applySavedCards([at("c2", 2)]);
      store().reconcileCard(cardPayload(eventType, at("c1", 1)));
      expect(columnOfA()).toBe("c2");
    });

    it("is ignored in a board loaded before the change", () => {
      store().hydrateCards([at("c2", 2)]);
      store().hydrateCards([at("c1", 1), card("b", "c1", 1)]);
      expect(columnOfA()).toBe("c2");
      expect(store().cards).toHaveLength(2);
    });

    it("is ignored when a save answers after a teammate's later move", () => {
      store().hydrateCards([at("c1", 1)]);
      store().reconcileCard(cardPayload("UPDATE", at("c3", 3)));
      store().applySavedCards([at("c2", 2)]);
      expect(columnOfA()).toBe("c3");
    });

    it("is ignored when it is from before a re-spacing", () => {
      store().hydrateCards([
        { ...at("c1", 1), position: 5 },
        card("b", "c1", 5.00001),
      ]);
      store().applySavedCards([at("c1", 3), card("b", "c1", 1)]);
      store().reconcileCard(
        cardPayload("UPDATE", { ...at("c1", 2), position: 9 }),
      );
      expect(store().cards.map((c) => [c.id, c.position])).toEqual([
        ["a", 0],
        ["b", 1],
      ]);
    });

    it("is ignored when a re-spacing answers after a teammate's move", () => {
      store().hydrateCards([at("c1", 1)]);
      store().reconcileCard(
        cardPayload("UPDATE", { ...at("c2", 3), position: 7 }),
      );
      store().applySavedCards([at("c1", 2)]);
      expect(store().cards[0]).toMatchObject({ column_id: "c2", position: 7 });
    });
  });

  it("keeps a card in the column it is being moved to during a re-spacing", () => {
    const held = card("a", "c1", 5);
    const from = { columnId: "c1", position: 5 };
    const to = { columnId: "c2", position: 7 };
    store().hydrateCards([held]);
    cardPlaces.start("a", from, to);
    store().moveCardOptimistic("a", to.columnId, to.position);

    store().applySavedCards([{ ...held, position: 0 }]);
    expect(store().cards[0]).toMatchObject({ column_id: "c2", position: 7 });

    // If the move then fails, the card goes back to where the re-spacing put it.
    expect(cardPlaces.settle("a", null)).toEqual({
      attempted: to,
      previous: { columnId: "c1", position: 0 },
    });
  });

  describe("versions of a column", () => {
    const at = (title: string, second: number, position = 0): ColumnRow => ({
      ...column("a", "b1", position),
      title,
      updated_at: `2026-01-01T00:00:0${second}.000Z`,
    });
    const unversioned = (title: string) => {
      const { updated_at: _, ...rest } = at(title, 0);
      return rest as ColumnRow;
    };
    const titleOfA = () => store().columns.find((c) => c.id === "a")?.title;

    const sources: [string, (row: ColumnRow) => void][] = [
      [
        "an INSERT event",
        (row) => store().reconcileColumn(columnPayload("INSERT", row)),
      ],
      [
        "an UPDATE event",
        (row) => store().reconcileColumn(columnPayload("UPDATE", row)),
      ],
      ["a page refresh", (row) => store().hydrateColumns([row])],
      ["a save response", (row) => store().applySavedColumns([row])],
    ];

    describe.each(sources)("from %s", (_source, receive) => {
      it("ignores an older one", () => {
        store().hydrateColumns([at("Held", 2)]);
        receive(at("Older", 1));
        expect(titleOfA()).toBe("Held");
      });

      it("accepts a newer one", () => {
        store().hydrateColumns([at("Held", 2)]);
        receive(at("Newer", 3));
        expect(titleOfA()).toBe("Newer");
      });

      it("accepts one without a version", () => {
        store().hydrateColumns([at("Held", 2)]);
        receive(unversioned("Received"));
        expect(titleOfA()).toBe("Received");
      });

      it("accepts any when the held one has no version", () => {
        store().hydrateColumns([unversioned("Held")]);
        receive(at("Received", 1));
        expect(titleOfA()).toBe("Received");
      });
    });

    it("keeps the other columns of a refresh that has an older one", () => {
      store().hydrateColumns([at("Held", 2)]);
      store().hydrateColumns([at("Older", 1), column("b", "b1", 1)]);
      expect(store().columns.map((c) => c.title)).toEqual(["Held", "Column b"]);
    });

    it("ignores an event from before a re-spacing", () => {
      store().hydrateColumns([at("A", 1, 5), column("b", "b1", 5.00001)]);
      store().applySavedColumns([at("A", 3, 0), column("b", "b1", 1)]);
      store().reconcileColumn(columnPayload("UPDATE", at("A", 2, 9)));
      expect(store().columns.map((c) => [c.id, c.position])).toEqual([
        ["a", 0],
        ["b", 1],
      ]);
    });

    it("ignores an event from before a move whose save has ended", () => {
      store().hydrateColumns([at("A", 1, 0)]);
      columnPositions.start("a", 0, 5);
      store().moveColumnOptimistic("a", 5);
      store().applySavedColumns([at("A", 3, 5)]);
      expect(columnPositions.settle("a", 5)).toBeNull();

      store().reconcileColumn(columnPayload("UPDATE", at("A", 2, 9)));

      expect(store().columns[0]!.position).toBe(5);
    });
  });

  it("does not bring back a column deleted while it was being saved", () => {
    store().hydrateColumns([column("b", "b1", 0)]);
    store().applySavedColumns([column("a", "b1", 1)]);
    expect(store().columns.map((c) => c.id)).toEqual(["b"]);
  });

  describe("a deleted column", () => {
    const kept = column("kept", "b1", 0);
    // The store remembers deleted ids, so each test needs its own.
    let doomed: ColumnRow;
    const ids = () => store().columns.map((c) => c.id);
    const remove = () =>
      store().reconcileColumn(columnPayload("DELETE", doomed));

    beforeEach(() => {
      doomed = column(crypto.randomUUID(), "b1", 1);
      store().hydrateColumns([kept, doomed]);
    });

    const sources: [string, () => void][] = [
      [
        "an INSERT event",
        () => store().reconcileColumn(columnPayload("INSERT", doomed)),
      ],
      [
        "an UPDATE event",
        () => store().reconcileColumn(columnPayload("UPDATE", doomed)),
      ],
      ["a page refresh", () => store().hydrateColumns([kept, doomed])],
      ["a save response", () => store().applySavedColumns([kept, doomed])],
    ];

    describe.each(sources)("is not brought back by %s", (_source, receive) => {
      it("after a delete event", () => {
        remove();
        receive();
        expect(ids()).toEqual(["kept"]);
      });

      it("after the user's delete left it out of a refresh", () => {
        store().beginDelete(doomed.id);
        store().hydrateColumns([kept]);
        receive();
        expect(ids()).toEqual(["kept"]);
      });
    });

    it("stays on screen and up to date while its delete is being saved", () => {
      store().beginDelete(doomed.id);
      expect(ids()).toEqual(["kept", doomed.id]);

      store().hydrateColumns([kept, { ...doomed, title: "Refreshed" }]);
      expect(store().columns[1]!.title).toBe("Refreshed");

      store().reconcileColumn(
        columnPayload("UPDATE", { ...doomed, title: "Renamed" }),
      );
      expect(store().columns[1]!.title).toBe("Renamed");
    });

    it("can be added again once its delete failed", () => {
      store().beginDelete(doomed.id);
      store().cancelDelete(doomed.id);
      store().hydrateColumns([kept]);
      store().hydrateColumns([kept, doomed]);
      expect(ids()).toEqual(["kept", doomed.id]);
    });

    it("stays deleted when the save fails after its delete event", () => {
      store().beginDelete(doomed.id);
      remove();
      store().cancelDelete(doomed.id);
      store().reconcileColumn(columnPayload("UPDATE", doomed));
      expect(ids()).toEqual(["kept"]);
    });

    it("does not stop a new column from being added", () => {
      remove();
      store().reconcileColumn(columnPayload("INSERT", column("new", "b1", 2)));
      expect(ids()).toEqual(["kept", "new"]);
    });
  });

  it("does not bring back a card deleted while it was being saved", () => {
    store().hydrateCards([card("b", "c1", 0)]);
    store().applySavedCards([card("a", "c2", 0)]);
    expect(store().cards.map((c) => c.id)).toEqual(["b"]);
  });

  describe("a deleted card", () => {
    const kept = card("kept", "c1", 0);
    // The store remembers deleted ids, so each test needs its own.
    let doomed: CardRow;
    const ids = () => store().cards.map((c) => c.id);
    const remove = () => store().reconcileCard(cardPayload("DELETE", doomed));

    beforeEach(() => {
      doomed = card(crypto.randomUUID(), "c1", 1);
      store().hydrateCards([kept, doomed]);
    });

    const sources: [string, () => void][] = [
      [
        "an INSERT event",
        () => store().reconcileCard(cardPayload("INSERT", doomed)),
      ],
      [
        "an UPDATE event",
        () => store().reconcileCard(cardPayload("UPDATE", doomed)),
      ],
      ["a page refresh", () => store().hydrateCards([kept, doomed])],
      ["a save response", () => store().applySavedCards([doomed])],
    ];

    describe.each(sources)("is not brought back by %s", (_source, receive) => {
      it("after a delete event", () => {
        remove();
        receive();
        expect(ids()).toEqual(["kept"]);
      });

      it("after the user's delete left it out of a refresh", () => {
        store().beginDelete(doomed.id);
        store().hydrateCards([kept]);
        receive();
        expect(ids()).toEqual(["kept"]);
      });
    });

    it("stays on screen and up to date while its delete is being saved", () => {
      store().beginDelete(doomed.id);
      expect(ids()).toEqual(["kept", doomed.id]);

      store().hydrateCards([kept, { ...doomed, title: "Refreshed" }]);
      expect(store().cards[1]!.title).toBe("Refreshed");

      store().reconcileCard(
        cardPayload("UPDATE", { ...doomed, title: "Renamed" }),
      );
      expect(store().cards[1]!.title).toBe("Renamed");
    });

    it("can be added again once its delete failed", () => {
      store().beginDelete(doomed.id);
      store().cancelDelete(doomed.id);
      store().hydrateCards([kept]);
      store().hydrateCards([kept, doomed]);
      expect(ids()).toEqual(["kept", doomed.id]);
    });

    it("stays deleted when the save fails after its delete event", () => {
      store().beginDelete(doomed.id);
      remove();
      store().cancelDelete(doomed.id);
      store().reconcileCard(cardPayload("UPDATE", doomed));
      expect(ids()).toEqual(["kept"]);
    });

    it("does not stop a new card from being added", () => {
      remove();
      store().reconcileCard(cardPayload("INSERT", card("new", "c1", 2)));
      expect(ids()).toEqual(["kept", "new"]);
    });
  });

  it("reconciles a card DELETE via a Realtime payload", () => {
    useBoardStore
      .getState()
      .hydrateCards([card("a", "col-1", 0), card("b", "col-1", 1)]);

    useBoardStore
      .getState()
      .reconcileCard(cardPayload("DELETE", card("a", "col-1", 0)));

    expect(useBoardStore.getState().cards.map((c) => c.id)).toEqual(["b"]);
  });

  it("drops a deleted column's cards, as the database cascade does", () => {
    store().hydrateColumns([column("a", "b1", 0), column("b", "b1", 1)]);
    store().hydrateCards([card("1", "a", 0), card("2", "b", 0)]);

    store().reconcileColumn(columnPayload("DELETE", column("a", "b1", 0)));

    expect(store().columns.map((c) => c.id)).toEqual(["b"]);
    expect(store().cards.map((c) => c.id)).toEqual(["2"]);
  });

  describe("a card dropped along with its deleted column", () => {
    const kept = card("kept", "old", 0);
    // The store remembers what was deleted, so each test needs its own ids.
    let doomed: ColumnRow;
    let cardId: string;
    const at = (columnId: string, second: number): CardRow => ({
      ...card(cardId, columnId, 1),
      updated_at: `2026-01-01T00:00:0${second}.000Z`,
    });
    const columnOfCard = () =>
      store().cards.find((c) => c.id === cardId)?.column_id;
    const removeColumn = () =>
      store().reconcileColumn(columnPayload("DELETE", doomed));

    beforeEach(() => {
      doomed = column(crypto.randomUUID(), "b1", 1);
      cardId = crypto.randomUUID();
      store().hydrateColumns([column("old", "b1", 0), doomed]);
    });

    const sources: [string, (row: CardRow) => void][] = [
      [
        "an INSERT event",
        (row) => store().reconcileCard(cardPayload("INSERT", row)),
      ],
      [
        "an UPDATE event",
        (row) => store().reconcileCard(cardPayload("UPDATE", row)),
      ],
      ["a board refresh", (row) => store().hydrateCards([kept, row])],
    ];

    describe.each(sources)("and then received from %s", (_source, receive) => {
      beforeEach(() => store().hydrateCards([kept, at(doomed.id, 2)]));

      it("stays gone when the data is from before its move there", () => {
        removeColumn();
        receive(at("old", 1));
        expect(columnOfCard()).toBeUndefined();
      });

      it("stays gone when the data is the version that was dropped", () => {
        removeColumn();
        receive(at(doomed.id, 2));
        expect(columnOfCard()).toBeUndefined();
      });

      it("shows in the column a teammate had just moved it to", () => {
        removeColumn();
        receive(at("old", 3));
        expect(columnOfCard()).toBe("old");
      });

      it("stays gone when a refresh left it out before the delete event", () => {
        store().beginDelete(doomed.id);
        store().hydrateCards([kept]);
        receive(at("old", 1));
        expect(columnOfCard()).toBeUndefined();
      });
    });

    it("stays gone when a refresh left it out before a teammate's delete event", () => {
      store().hydrateCards([kept, at(doomed.id, 2)]);
      store().hydrateCards([kept]);
      removeColumn();
      store().reconcileCard(cardPayload("UPDATE", at("old", 1)));
      expect(columnOfCard()).toBeUndefined();
    });

    it("can be added again once the column's delete failed", () => {
      store().hydrateCards([kept, at(doomed.id, 2)]);
      store().beginDelete(doomed.id);
      // Another board is opened, and then this one again.
      store().hydrateCards([]);
      store().cancelDelete(doomed.id);
      store().hydrateCards([kept, at(doomed.id, 2)]);
      expect(columnOfCard()).toBe(doomed.id);
    });

    describe("while its move there is being saved", () => {
      let to: { columnId: string; position: number };

      beforeEach(() => {
        to = { columnId: doomed.id, position: 1 };
        store().hydrateCards([kept, at("old", 1)]);
        cardPlaces.start(cardId, { columnId: "old", position: 1 }, to);
        store().moveCardOptimistic(cardId, to.columnId, to.position);
      });

      // As useBoardMoves does when a save ends.
      const endSave = (saved: CardRow | null) => {
        store().applySavedCards(saved ? [saved] : []);
        const revert = cardPlaces.settle(cardId, saved && to);
        if (revert) {
          store().revertCardMove(cardId, revert.attempted, revert.previous);
        }
      };

      it("goes back to its old column when the move fails", () => {
        removeColumn();
        endSave(null);
        expect(columnOfCard()).toBe("old");
      });

      it("shows in its old column when the move fails on another board", () => {
        removeColumn();
        store().hydrateCards([]);
        endSave(null);
        store().hydrateCards([kept, at("old", 1)]);
        expect(columnOfCard()).toBe("old");
      });

      it("goes with the column once its move turns out to be saved", () => {
        removeColumn();
        endSave(at(doomed.id, 2));
        expect(columnOfCard()).toBeUndefined();
      });

      it("stays while the user's own delete of the column is being saved", () => {
        store().beginDelete(doomed.id);
        endSave(at(doomed.id, 2));
        expect(columnOfCard()).toBe(doomed.id);
      });

      it("stays gone when the move was saved before the delete", () => {
        removeColumn();
        endSave(at(doomed.id, 2));
        store().hydrateCards([kept]);
        store().reconcileCard(cardPayload("UPDATE", at("old", 1)));
        expect(columnOfCard()).toBeUndefined();
      });

      it("stays gone when a refresh leaves it out before the save answers", () => {
        removeColumn();
        store().hydrateCards([kept]);
        endSave(at(doomed.id, 2));
        store().reconcileCard(cardPayload("UPDATE", at("old", 1)));
        expect(columnOfCard()).toBeUndefined();
      });
    });
  });
});
