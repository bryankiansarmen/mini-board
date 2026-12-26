import { beforeEach, describe, expect, it, vi } from "vitest";
import { renormalizeCardPositions } from "@/lib/cards/actions";
import type { CardRow } from "@/types";

const { db, supabase } = vi.hoisted(() => {
  const db = {
    cards: [] as CardRow[],
    failing: new Set<string>(),
    // Stands in for a teammate's change between the read and the writes.
    afterRead: () => {},
  };

  const cards = {
    select: () => {
      const query = {
        eq: () => query,
        order: () => query,
        then: (resolve: (value: unknown) => void) => {
          const data = [...db.cards];
          db.afterRead();
          resolve({ data, error: null });
        },
      };
      return query;
    },
    // Returns the saved row with a new version, as the database does, or none
    // when no row matches.
    update: (values: Partial<CardRow>) => {
      const filters: Partial<CardRow> = {};
      const result = () => {
        if (db.failing.has(filters.id!)) {
          return { data: null, error: { message: "denied" } };
        }
        const index = db.cards.findIndex((row) =>
          Object.entries(filters).every(
            ([field, value]) => row[field as keyof CardRow] === value,
          ),
        );
        if (index === -1) return { data: null, error: null };
        db.cards[index] = {
          ...db.cards[index]!,
          ...values,
          updated_at: "saved",
        };
        return { data: db.cards[index], error: null };
      };
      const query = {
        eq: (field: string, value: string) => {
          Object.assign(filters, { [field]: value });
          return query;
        },
        select: () => ({ maybeSingle: async () => result() }),
      };
      return query;
    },
  };
  const columns = {
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: { board_id: "board" }, error: null }),
      }),
    }),
  };
  return {
    db,
    supabase: {
      from: (table: string) => (table === "cards" ? cards : columns),
    },
  };
});

vi.mock("@/lib/auth/action-context", () => ({
  getActionContext: async () => ({ ok: true, supabase, user: { id: "u" } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity/log", () => ({ logActivity: vi.fn() }));

const card = (id: string, position: number, columnId = "c1"): CardRow => ({
  id,
  column_id: columnId,
  title: `Card ${id}`,
  description: null,
  position,
  due_date: null,
  assignee_id: null,
  labels: [],
  created_at: "created",
  updated_at: "read",
});

describe("cards saved by a re-spacing", () => {
  beforeEach(() => {
    db.cards = [card("a", 5), card("b", 5.00001)];
    db.failing.clear();
    db.afterRead = () => {};
  });

  it("are returned in full", async () => {
    expect(await renormalizeCardPositions("c1")).toEqual({
      cards: [
        { ...card("a", 0), updated_at: "saved" },
        { ...card("b", 1), updated_at: "saved" },
      ],
    });
  });

  it("keep the old position when their write failed", async () => {
    db.failing.add("b");

    expect(await renormalizeCardPositions("c1")).toEqual({
      error: "denied",
      cards: [{ ...card("a", 0), updated_at: "saved" }, card("b", 5.00001)],
    });
  });

  it("keep their place in another column they were moved to meanwhile", async () => {
    const moved = card("b", 7, "c2");
    db.afterRead = () => {
      db.cards[1] = moved;
    };

    await renormalizeCardPositions("c1");

    expect(db.cards[1]).toEqual(moved);
  });

  it("are returned as read when no re-spacing is needed", async () => {
    db.cards = [card("a", 0), card("b", 1)];

    expect(await renormalizeCardPositions("c1")).toEqual({
      cards: [card("a", 0), card("b", 1)],
    });
  });
});
