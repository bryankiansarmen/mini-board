import { describe, expect, it } from "vitest";
import {
  authErrorMessage,
  firstParam,
  safeNextPath,
} from "@/lib/auth/redirect";

describe("safeNextPath", () => {
  it.each([
    ["/boards/123?x=1", "/boards/123?x=1"],
    [null, "/workspaces"],
    ["", "/workspaces"],
    ["@evil.com", "/workspaces"],
    [".evil.com", "/workspaces"],
    ["//evil.com", "/workspaces"],
    ["/\\evil.com", "/workspaces"],
    ["/\t/evil.com", "/workspaces"],
    ["https://evil.com", "/workspaces"],
  ])("safeNextPath(%j) is %j", (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected);
  });

  // Dot segments collapse during parsing and can leave a protocol-relative path.
  it.each(["/.//evil.com", "/..//evil.com", "/%2e//evil.com", "//["])(
    "rejects %j",
    (raw) => {
      expect(safeNextPath(raw)).toBe("/workspaces");
    },
  );

  it("returns the parsed path, search and hash", () => {
    expect(safeNextPath("/boards/a/../b?q=a b#top")).toBe(
      "/boards/b?q=a%20b#top",
    );
  });

  it.each([
    "/login",
    "/login?next=/boards/1",
    "/signup",
    "/signup/",
    "/auth/callback?code=abc",
    "/boards/../login",
  ])("never sends a signed-in user back to %j", (raw) => {
    expect(safeNextPath(raw)).toBe("/workspaces");
  });

  it("keeps paths that only share a prefix with an auth route", () => {
    expect(safeNextPath("/login-help")).toBe("/login-help");
  });
});

describe("authErrorMessage", () => {
  it("only shows known auth errors", () => {
    expect(authErrorMessage("google_auth_failed")).toBe(
      "Google sign-in didn't complete. Please try again.",
    );
    expect(authErrorMessage("Call 555-0100 now")).toBeUndefined();
    expect(authErrorMessage(undefined)).toBeUndefined();
  });

  it("ignores names inherited from Object", () => {
    expect(authErrorMessage("toString")).toBeUndefined();
    expect(authErrorMessage("__proto__")).toBeUndefined();
  });
});

describe("firstParam", () => {
  it("takes the first value of a repeated query parameter", () => {
    expect(firstParam(["/a", "/b"])).toBe("/a");
    expect(firstParam("/a")).toBe("/a");
    expect(firstParam(undefined)).toBeUndefined();
  });
});
