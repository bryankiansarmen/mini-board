import { describe, expect, it } from "vitest";
import { readAllRows } from "@/lib/shared/read-all";

// Stands in for a table behind an API that returns at most `cap` rows.
function table(size: number, cap: number) {
  const rows = Array.from({ length: size }, (_, index) => index);
  const requested: number[] = [];
  return {
    requested,
    page: async (from: number) => {
      requested.push(from);
      return {
        data: rows.slice(from, from + cap),
        count: from === 0 ? size : null,
        error: null,
      };
    },
  };
}

describe("readAllRows", () => {
  it("reads every row past the response cap, newest included", async () => {
    const source = table(25, 10);

    const rows = await readAllRows(source.page);

    expect(rows).toHaveLength(25);
    expect(rows.at(-1)).toBe(24);
    expect(source.requested).toEqual([0, 10, 20]);
  });

  it("asks once when everything fits", async () => {
    const source = table(3, 10);

    expect(await readAllRows(source.page)).toEqual([0, 1, 2]);
    expect(source.requested).toEqual([0]);
  });

  it("stops when rows were deleted since they were counted", async () => {
    const rows = await readAllRows(async (from) => ({
      data: from === 0 ? [1, 2] : [],
      count: from === 0 ? 5 : null,
      error: null,
    }));

    expect(rows).toEqual([1, 2]);
  });

  it("throws when a page fails", async () => {
    await expect(
      readAllRows(async () => ({
        data: null,
        count: null,
        error: { message: "denied" },
      })),
    ).rejects.toThrow("denied");
  });
});
