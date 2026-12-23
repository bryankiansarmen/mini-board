import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/auth/callback/route";

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { exchangeCodeForSession: async () => ({ error: null }) },
  }),
}));

const ORIGIN = "http://app.test";

describe("GET /auth/callback", () => {
  it.each(["@evil.com", "//evil.com"])(
    "stays on the app when next is %s",
    async (next) => {
      const response = await GET(
        new Request(
          `${ORIGIN}/auth/callback?code=abc&next=${encodeURIComponent(next)}`,
        ),
      );

      expect(response.headers.get("location")).toBe(`${ORIGIN}/workspaces`);
    },
  );
});
