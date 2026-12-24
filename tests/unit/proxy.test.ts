import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  AuthInvalidJwtError,
  AuthRetryableFetchError,
} from "@supabase/supabase-js";
import { proxy } from "@/proxy";

const getClaims = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getClaims } }),
}));

const visit = (path: string) =>
  proxy(new NextRequest(`http://localhost:3000${path}`));

describe("proxy", () => {
  beforeEach(() => {
    getClaims.mockReset();
  });

  it.each(["/workspaces", "/workspaces/w/boards", "/boards/b"])(
    "lets a visit to %s through when auth cannot be reached",
    async (path) => {
      getClaims.mockResolvedValue({
        data: null,
        error: new AuthRetryableFetchError("fetch failed", 0),
      });
      const response = await visit(path);
      expect(response.headers.get("location")).toBeNull();
    },
  );

  it("sends a visitor without a session to the login page", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    const response = await visit("/boards/b?card=1");
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?next=%2Fboards%2Fb%3Fcard%3D1",
    );
  });

  it("sends a visitor with an invalid token to the login page", async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: new AuthInvalidJwtError("Invalid JWT signature"),
    });
    const response = await visit("/workspaces");
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login?next=%2Fworkspaces",
    );
  });

  it("keeps the login page open when auth cannot be reached", async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError("fetch failed", 0),
    });
    const response = await visit("/login");
    expect(response.headers.get("location")).toBeNull();
  });
});
