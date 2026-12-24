import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";
import BoardsPage from "@/app/workspaces/[wsId]/boards/page";
import MembersPage from "@/app/workspaces/[wsId]/members/page";
import WorkspacesPage from "@/app/workspaces/page";

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));

const params = Promise.resolve({ wsId: "w" });

describe.each([
  ["workspaces", () => WorkspacesPage()],
  ["boards", () => BoardsPage({ params })],
  ["members", () => MembersPage({ params })],
])("the %s page", (_name, render) => {
  beforeEach(() => {
    getUser.mockReset();
  });

  it("shows its error page when auth cannot be reached", async () => {
    const error = new AuthRetryableFetchError("fetch failed", 0);
    getUser.mockResolvedValue({ data: { user: null }, error });
    await expect(render()).rejects.toBe(error);
  });

  it("sends a signed-out visitor to the login page", async () => {
    getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthSessionMissingError(),
    });
    await expect(render()).rejects.toMatchObject({
      digest: expect.stringContaining("/login"),
    });
  });
});
