// Tracks, for each item with saves in flight, the last place known to be saved.
// The store only holds what is on screen, which after two quick moves is an
// unsaved place, so it cannot say where a failed move should go back to.
export function createPendingPlaces<T>(same: (a: T, b: T) => boolean) {
  const pending = new Map<string, { saved: T; shown: T; count: number }>();

  return {
    // `current` is where the item is on screen just before moving to `target`.
    start(id: string, current: T, target: T) {
      const entry = pending.get(id);
      if (!entry) {
        pending.set(id, { saved: current, shown: target, count: 1 });
        return;
      }
      // If the item is not where the last local move left it, a Realtime event
      // or server refresh put it there, so that place is a saved one.
      if (!same(current, entry.shown)) entry.saved = current;
      entry.shown = target;
      entry.count += 1;
    },

    // Records how one save ended. Once nothing is left pending, returns the
    // revert needed to bring the screen back to the saved place, if any.
    settle(id: string, target: T, ok: boolean) {
      const entry = pending.get(id);
      if (!entry) return null;
      if (ok) entry.saved = target;
      entry.count -= 1;
      if (entry.count > 0) return null;

      pending.delete(id);
      return same(entry.shown, entry.saved)
        ? null
        : { attempted: entry.shown, previous: entry.saved };
    },
  };
}
