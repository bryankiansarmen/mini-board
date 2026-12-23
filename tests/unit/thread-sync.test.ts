import { describe, expect, it } from "vitest";
import { createThreadSync } from "@/lib/realtime/threadSync";

type Row = { id: string; body: string };

const row = (id: string, body = id): Row => ({ id, body });
const add = (added: Row) => (rows: Row[]) => [
  ...rows.filter((existing) => existing.id !== added.id),
  added,
];
const remove = (id: string) => (rows: Row[]) =>
  rows.filter((existing) => existing.id !== id);

// Each call to load stays pending until the test settles it.
function setup() {
  const requests: {
    resolve: (rows: Row[]) => void;
    reject: (error: Error) => void;
  }[] = [];
  const state = { rows: [] as Row[], loaded: 0, failed: 0 };
  const sync = createThreadSync<Row>({
    load: () =>
      new Promise((resolve, reject) => requests.push({ resolve, reject })),
    commit: (update) => {
      state.rows = update(state.rows);
    },
    onLoaded: () => {
      state.loaded += 1;
    },
    onFailed: () => {
      state.failed += 1;
    },
  });
  return { sync, state, requests };
}

describe("createThreadSync", () => {
  it("keeps a row added while a load is in flight, once", async () => {
    const { sync, state, requests } = setup();
    const done = sync.load();
    sync.apply(add(row("b")));
    sync.apply(add(row("c")));
    // The snapshot already holds one of them.
    requests[0].resolve([row("a"), row("b")]);
    await done;

    expect(state.rows).toEqual([row("a"), row("b"), row("c")]);
    expect(state.loaded).toBe(1);
  });

  it("does not bring back a row deleted while a load is in flight", async () => {
    const { sync, state, requests } = setup();
    sync.apply(add(row("a")));
    const done = sync.load();
    sync.apply(remove("a"));
    requests[0].resolve([row("a"), row("b")]);
    await done;

    expect(state.rows).toEqual([row("b")]);
  });

  it("replaces what it holds with a newer snapshot", async () => {
    const { sync, state, requests } = setup();
    const first = sync.load();
    requests[0].resolve([row("a"), row("b")]);
    await first;
    const second = sync.load();
    requests[1].resolve([row("b", "edited")]);
    await second;

    expect(state.rows).toEqual([row("b", "edited")]);
  });

  it("ignores an older load that resolves late", async () => {
    const { sync, state, requests } = setup();
    const older = sync.load();
    const newer = sync.load();
    requests[1].resolve([row("new")]);
    await newer;
    requests[0].resolve([row("old")]);
    await older;

    expect(state.rows).toEqual([row("new")]);
    expect(state.loaded).toBe(1);
  });

  it("ignores an older load that fails late", async () => {
    const { sync, state, requests } = setup();
    const older = sync.load();
    const newer = sync.load();
    requests[1].resolve([row("new")]);
    await newer;
    requests[0].reject(new Error("offline"));
    await older;

    expect(state.failed).toBe(0);
  });

  it("keeps the rows it holds when a load fails", async () => {
    const { sync, state, requests } = setup();
    const first = sync.load();
    requests[0].resolve([row("a")]);
    await first;
    const second = sync.load();
    sync.apply(add(row("b")));
    requests[1].reject(new Error("offline"));
    await second;

    expect(state.rows).toEqual([row("a"), row("b")]);
    expect(state.failed).toBe(1);
  });

  it("ignores a load that resolves after closing", async () => {
    const { sync, state, requests } = setup();
    const done = sync.load();
    sync.close();
    requests[0].resolve([row("a")]);
    await done;

    expect(state.rows).toEqual([]);
    expect(state.loaded).toBe(0);
  });
});
