// Re-spacing gives every item in a list a new position, so a place worked out
// from the old ones means something else afterwards. Moves made while one runs
// wait here and are let through together, in the order they were made.
export function createRespacingGate() {
  let running = 0;
  let waiting: (() => void)[] = [];

  return {
    // Null when there is nothing to wait for, so that a caller can go on without
    // giving up its turn.
    wait(): Promise<void> | null {
      if (running === 0) return null;
      return new Promise((resolve) => waiting.push(resolve));
    },

    async run(respace: () => Promise<void>) {
      running += 1;
      try {
        await respace();
      } finally {
        running -= 1;
        if (running === 0) {
          const released = waiting;
          waiting = [];
          for (const release of released) release();
        }
      }
    },
  };
}
