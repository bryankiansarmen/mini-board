type Pending<T> = {
  // The last place known to be saved, where a failed move goes back to.
  saved: T;
  // Where the item is on screen until its saves have ended.
  shown: T;
  // Every place moved to since the item was last at rest.
  targets: T[];
  settled: number;
  // How many moves had been made when somebody else's place last came in. It
  // wins over those moves, and any move made since wins over it. Zero if none.
  foreignAfter: number;
};

// Tracks the items with saves in flight. While an item has one, the server can
// only send places that are behind the screen: saves run one at a time, and each
// response and live event describes a moment before the later moves were saved.
export function createPendingPlaces<T>(same: (a: T, b: T) => boolean) {
  const pending = new Map<string, Pending<T>>();

  return {
    // `current` is where the item is on screen just before moving to `target`.
    start(id: string, current: T, target: T) {
      const entry = pending.get(id);
      if (entry) {
        entry.shown = target;
        entry.targets.push(target);
        return;
      }
      pending.set(id, {
        saved: current,
        shown: target,
        targets: [target],
        settled: 0,
        foreignAfter: 0,
      });
    },

    // Takes a place the server sent and returns the one to show. Seeing the
    // same place again changes nothing, so this may run during a render.
    observe(id: string, place: T): T {
      const entry = pending.get(id);
      if (!entry) return place;
      if (entry.targets.some((target) => same(target, place))) {
        entry.saved = place;
        entry.foreignAfter = 0;
      } else if (!same(place, entry.saved)) {
        entry.saved = place;
        entry.foreignAfter = entry.targets.length;
      }
      return entry.shown;
    },

    // The last place known to be saved, if the item has a save in flight.
    savedPlace(id: string): T | undefined {
      return pending.get(id)?.saved;
    },

    // Records how one save ended, in the order the moves were made. `saved` is the
    // place the server gave the item, which can differ from the one shown, or null
    // if it wrote none. Once nothing is left pending, returns the revert needed to
    // bring the screen back to the saved place, if any.
    settle(id: string, saved: T | null) {
      const entry = pending.get(id);
      if (!entry) return null;
      if (saved !== null && entry.settled >= entry.foreignAfter) {
        entry.saved = saved;
      }
      entry.settled += 1;
      if (entry.settled < entry.targets.length) return null;

      pending.delete(id);
      return same(entry.shown, entry.saved)
        ? null
        : { attempted: entry.shown, previous: entry.saved };
    },
  };
}
