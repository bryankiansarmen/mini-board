import { describe, expect, it } from "vitest";
import { createRespacingGate } from "@/lib/board/respacingGate";

function deferred() {
  let resolve = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createRespacingGate", () => {
  it("asks nobody to wait while nothing is running", async () => {
    const gate = createRespacingGate();
    expect(gate.wait()).toBeNull();
    await gate.run(async () => {});
    expect(gate.wait()).toBeNull();
  });

  it("releases waiting moves in the order they were made", async () => {
    const gate = createRespacingGate();
    const task = deferred();
    const seen: string[] = [];
    const running = gate.run(async () => {
      await task.promise;
      seen.push("respaced");
    });
    const first = gate.wait()!.then(() => seen.push("first"));
    const second = gate.wait()!.then(() => seen.push("second"));
    await Promise.resolve();
    expect(seen).toEqual([]);

    task.resolve();
    await Promise.all([running, first, second]);
    expect(seen).toEqual(["respaced", "first", "second"]);
  });

  it("holds every move until the last overlapping re-spacing ends", async () => {
    const gate = createRespacingGate();
    const one = deferred();
    const two = deferred();
    const seen: string[] = [];
    const runOne = gate.run(() => one.promise);
    const first = gate.wait()!.then(() => seen.push("first"));
    const runTwo = gate.run(() => two.promise);
    const second = gate.wait()!.then(() => seen.push("second"));

    one.resolve();
    await runOne;
    expect(seen).toEqual([]);
    two.resolve();
    await Promise.all([runTwo, first, second]);
    expect(seen).toEqual(["first", "second"]);
  });

  it("releases the moves when a re-spacing throws", async () => {
    const gate = createRespacingGate();
    const task = deferred();
    const running = gate.run(() => task.promise);
    const waiting = gate.wait()!;
    task.reject(new Error("offline"));
    await expect(running).rejects.toThrow("offline");
    await waiting;
    expect(gate.wait()).toBeNull();
  });
});
