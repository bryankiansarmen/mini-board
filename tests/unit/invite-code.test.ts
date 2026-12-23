import { afterEach, describe, expect, it, vi } from "vitest";
import { generateInviteCode, normalizeInviteCode } from "@/lib/invites/code";

const CODE_PATTERN =
  /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

describe("generateInviteCode", () => {
  it("returns a code in XXXX-XXXX format from the unambiguous alphabet", () => {
    for (let i = 0; i < 50; i++) {
      expect(generateInviteCode()).toMatch(CODE_PATTERN);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not depend on Math.random", () => {
    vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random is predictable");
    });
    expect(generateInviteCode()).toMatch(CODE_PATTERN);
  });

  it("generates distinct codes", () => {
    const codes = new Set(
      Array.from({ length: 1000 }, () => generateInviteCode()),
    );
    expect(codes.size).toBe(1000);
  });
});

describe("normalizeInviteCode", () => {
  it.each([
    [" 7f3k-9qxr ", "7F3K-9QXR"],
    ["7f3k9qxr", "7F3K-9QXR"],
    ["7f3k 9qxr", "7F3K-9QXR"],
    ["nope", "NOPE"],
  ])("normalizes %j", (raw, code) => {
    expect(normalizeInviteCode(raw)).toBe(code);
  });
});
