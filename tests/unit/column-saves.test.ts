import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  renormalizeColumnPositions,
  reorderColumn,
} from "@/lib/columns/actions";
import type { ColumnRow } from "@/types";

const { db, supabase } = vi.hoisted(() => {
  const db = { rows: [] as ColumnRow[], failing: new Set<string>() };

  const read = () => {
    const query = {
      eq: () => query,
      order: () => query,
      maybeSingle: async () => ({ data: db.rows[0], error: null }),
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: db.rows, error: null }),
    };
    return query;
  };
  // Returns the saved row with a new version, as the database does.
  const update = (values: Partial<ColumnRow>) => ({
    eq: (_field: string, id: string) => ({
      select: () => ({
        maybeSingle: async () =>
          db.failing.has(id)
            ? { data: null, error: { message: "denied" } }
            : {
                data: {
                  ...db.rows.find((row) => row.id === id),
                  ...values,
                  updated_at: "saved",
                },
                error: null,
              },
      }),
    }),
  });
  return { db, supabase: { from: () => ({ select: read, update }) } };
});

vi.mock("@/lib/auth/action-context", () => ({
  getActionContext: async () => ({ ok: true, supabase, user: { id: "u" } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity/log", () => ({ logActivity: vi.fn() }));

const column = (id: string, position: number): ColumnRow => ({
  id,
  board_id: "board",
  title: `Column ${id}`,
  position,
  created_at: "created",
  updated_at: "read",
});

describe("saved columns", () => {
  beforeEach(() => {
    db.rows = [column("a", 5), column("b", 5.00001)];
    db.failing.clear();
  });

  it("are returned by a reorder", async () => {
    expect(await reorderColumn("a", 9)).toEqual({
      column: { ...column("a", 9), updated_at: "saved" },
    });
  });

  it("are returned in full by a re-spacing", async () => {
    expect(await renormalizeColumnPositions("board")).toEqual({
      columns: [
        { ...column("a", 0), updated_at: "saved" },
        { ...column("b", 1), updated_at: "saved" },
      ],
    });
  });

  it("keep the old position when their write failed", async () => {
    db.failing.add("b");

    expect(await renormalizeColumnPositions("board")).toEqual({
      error: "denied",
      columns: [
        { ...column("a", 0), updated_at: "saved" },
        column("b", 5.00001),
      ],
    });
  });

  it("are returned as read when no re-spacing is needed", async () => {
    db.rows = [column("a", 0), column("b", 1)];

    expect(await renormalizeColumnPositions("board")).toEqual({
      columns: db.rows,
    });
  });
});
