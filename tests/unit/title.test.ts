import { describe, expect, it } from "vitest";
import { CARD_TITLE_MAX, NAME_MAX, parseTitle } from "@/lib/shared/title";

describe("parseTitle", () => {
  it("trims the title", () => {
    expect(parseTitle("  Hi ", "Card title", 200)).toEqual({
      ok: true,
      title: "Hi",
    });
  });

  it.each(["   ", "", null, undefined])("requires a title, given %j", (raw) => {
    expect(parseTitle(raw, "Card title", 200)).toEqual({
      ok: false,
      error: "Card title is required.",
    });
  });

  it("rejects a title over the limit", () => {
    expect(parseTitle("x".repeat(201), "Card title", 200)).toEqual({
      ok: false,
      error: "Card title must be 200 characters or fewer.",
    });
  });

  it("counts the trimmed length", () => {
    const title = "x".repeat(80);
    expect(parseTitle(`  ${title}  `, "Board title", 80)).toEqual({
      ok: true,
      title,
    });
  });

  it("limits cards to 200 characters and names to 80", () => {
    expect(CARD_TITLE_MAX).toBe(200);
    expect(NAME_MAX).toBe(80);
  });
});
