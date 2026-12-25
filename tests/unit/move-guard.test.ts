import { beforeEach, describe, expect, it, vi } from "vitest";
import { moveCard } from "@/lib/cards/actions";
import { reorderColumn } from "@/lib/columns/actions";

// A client that finds every row and records what is written.
const { update, supabase } = vi.hoisted(() => {
  const update = vi.fn(() => ({
    eq: () => {
      const result = { data: null, error: null };
      return {
        select: () => ({ maybeSingle: async () => result }),
        then: (resolve: (value: typeof result) => void) => resolve(result),
      };
    },
  }));
  const row = { board_id: "b", column_id: "c", title: "T" };
  const select = () => ({
    eq: () => ({ maybeSingle: async () => ({ data: row }) }),
  });
  return { update, supabase: { from: () => ({ select, update }) } };
});

vi.mock("@/lib/auth/action-context", () => ({
  getActionContext: async () => ({ ok: true, supabase, user: { id: "u" } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity/log", () => ({ logActivity: vi.fn() }));

describe("positions that are not finite numbers", () => {
  beforeEach(() => {
    update.mockClear();
  });

  it.each([NaN, Infinity, -Infinity])("are refused: %s", async (position) => {
    expect((await moveCard("card", "c", position)).error).toBeTruthy();
    expect((await reorderColumn("c", position)).error).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });

  it("does not refuse an ordinary position", async () => {
    expect(await moveCard("card", "c", 1.5)).toEqual({});
    expect(await reorderColumn("c", -1)).toEqual({});
    expect(update).toHaveBeenCalledTimes(2);
  });
});
