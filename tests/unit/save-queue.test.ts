import { describe, expect, it } from "vitest";
import { createSaveQueue } from "@/lib/board/saveQueue";

// Saves that are held until the test ends them, and what each was told.
function heldSaves() {
  const queue = createSaveQueue();
  const told: string[] = [];
  return {
    told,
    add(movedId: string) {
      const { promise, resolve } = Promise.withResolvers<true | null>();
      const done = queue.add((failed) => {
        told.push(`${movedId}: ${[...failed].join(" ")}`.trim());
        return promise;
      }, movedId);
      return async (ok: boolean) => {
        resolve(ok ? true : null);
        expect(await done).toBe(ok ? true : null);
      };
    },
  };
}

describe("createSaveQueue", () => {
  it("sends a save once the one before it has ended", async () => {
    const saves = heldSaves();
    const first = saves.add("a");
    const second = saves.add("b");
    await Promise.resolve();
    expect(saves.told).toEqual(["a:"]);
    await first(true);
    await second(true);
    expect(saves.told).toEqual(["a:", "b:"]);
  });

  it("tells every save that was waiting which moves failed", async () => {
    const saves = heldSaves();
    const all = ["a", "b", "c"].map((id) => saves.add(id));
    await all[0]!(false);
    await all[1]!(false);
    await all[2]!(true);
    expect(saves.told).toEqual(["a:", "b: a", "c: a b"]);
  });

  it("forgets a failure once the item is moved again", async () => {
    const saves = heldSaves();
    const all = ["a", "a", "b"].map((id) => saves.add(id));
    await all[0]!(false);
    await all[1]!(true);
    await all[2]!(true);
    expect(saves.told.at(-1)).toBe("b:");
  });

  it("still sends the next save when one throws", async () => {
    const queue = createSaveQueue();
    const first = queue.add(() => Promise.reject(new Error("offline")));
    const second = queue.add(async () => "saved");
    await expect(first).rejects.toThrow("offline");
    expect(await second).toBe("saved");
  });

  // The place of such an item was already its saved one when the move was made.
  it("does not tell a save made after the failure", async () => {
    const saves = heldSaves();
    const first = saves.add("a");
    const second = saves.add("b");
    await first(false);
    const third = saves.add("c");
    await second(true);
    await third(true);
    expect(saves.told.at(-1)).toBe("c:");
  });
});
