// Sends saves one at a time, in the order they were made. A move is saved by the
// items it goes between, and one of them can be there only because of an earlier
// move that is still being saved. If that move fails, the item goes back, so each
// save is told which items moved before it did not stay where they were shown.
export function createSaveQueue() {
  let last: Promise<unknown> = Promise.resolve();
  const waiting = new Set<Set<string>>();

  // A save of a move gives the moved item's id, and null when it fails.
  function add<T>(
    save: (failed: ReadonlySet<string>) => Promise<T>,
    movedId?: string,
  ): Promise<T> {
    const failed = new Set<string>();
    waiting.add(failed);
    const result = last.then(async () => {
      waiting.delete(failed);
      const saved = await save(failed);
      if (movedId !== undefined) {
        for (const later of waiting) {
          if (saved === null) later.add(movedId);
          else later.delete(movedId);
        }
      }
      return saved;
    });
    // The caller handles an error. The saves after it are still sent.
    last = result.catch(() => {});
    return result;
  }

  return { add };
}
