import { describe, expect, it } from "vitest";
import { nextEnabledIndex } from "@/lib/shared/menu";

describe("nextEnabledIndex", () => {
  it("skips disabled items", () => {
    expect(nextEnabledIndex([{}, { disabled: true }, {}], 0, 1)).toBe(2);
  });

  it("wraps past either end", () => {
    expect(nextEnabledIndex([{ disabled: true }, {}, {}], 1, -1)).toBe(2);
    expect(nextEnabledIndex([{ disabled: true }, {}, {}], 2, 1)).toBe(1);
  });

  it("stays put when every item is disabled", () => {
    expect(nextEnabledIndex([{ disabled: true }], 0, 1)).toBe(0);
  });

  it("stays on the only enabled item", () => {
    expect(nextEnabledIndex([{ disabled: true }, {}], 1, 1)).toBe(1);
  });

  it("finds the first and last enabled items from outside the list", () => {
    const items = [{ disabled: true }, {}, {}, { disabled: true }];
    expect(nextEnabledIndex(items, -1, 1)).toBe(1);
    expect(nextEnabledIndex(items, items.length, -1)).toBe(2);
  });
});
