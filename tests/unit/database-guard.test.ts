import { describe, expect, it, vi } from "vitest";
import { miniBoardDatabase } from "../e2e/database-guard";

const local = "http://127.0.0.1:1234";
const lists =
  (...names: string[]) =>
  () =>
    names;

describe("miniBoardDatabase", () => {
  it.each([
    ["supabase_kong_mini-board", "supabase_db_mini-board"],
    ["supabase_kong_mini-board-test", "supabase_db_mini-board-test"],
  ])("maps the gateway %s to its database", (gateway, database) => {
    expect(miniBoardDatabase(local, lists(gateway))).toBe(database);
    expect(miniBoardDatabase("http://localhost:1234", lists(gateway))).toBe(
      database,
    );
  });

  it.each([
    "supabase_kong_quick-reserve",
    "supabase_kong_mini-board-2",
    "supabase_kong_mini-board-test-old",
    "supabase_kong_my-mini-board",
    "supabase_db_mini-board",
  ])("refuses %s and names it", (gateway) => {
    expect(() => miniBoardDatabase(local, lists(gateway))).toThrow(gateway);
  });

  it("refuses when no container or more than one publishes the port", () => {
    expect(() => miniBoardDatabase(local, lists())).toThrow("none");
    expect(() =>
      miniBoardDatabase(
        local,
        lists("supabase_kong_mini-board", "supabase_kong_mini-board-test"),
      ),
    ).toThrow("supabase_kong_mini-board, supabase_kong_mini-board-test");
  });

  it.each([
    undefined,
    "https://abc.supabase.co",
    "http://192.168.1.5:54321",
    "http://127.0.0.1.example.com:54321",
    "http://localhost",
  ])("does not even list containers for %s", (url) => {
    const list = vi.fn(() => ["supabase_kong_mini-board"]);
    expect(() => miniBoardDatabase(url, list)).toThrow();
    expect(list).not.toHaveBeenCalled();
  });
});
