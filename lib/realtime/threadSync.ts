export type RowsUpdate<T> = (rows: T[]) => T[];

// Combines snapshots of a list with the changes made to it meanwhile. A
// snapshot can be read before a change that has already been applied here, so
// whatever is applied while a load is in flight is applied again on top of its
// result. Updates therefore have to give the same outcome when repeated.
export function createThreadSync<T>(opts: {
  load: () => Promise<T[]>;
  commit: (update: RowsUpdate<T>) => void;
  onLoaded: () => void;
  onFailed: (error: unknown) => void;
}) {
  // Changes made since the latest load started, or null when none is running.
  // Each load has its own array, which also tells whether it is still the
  // latest one.
  let pending: RowsUpdate<T>[] | null = null;

  return {
    apply(update: RowsUpdate<T>) {
      pending?.push(update);
      opts.commit(update);
    },

    async load() {
      const changes: RowsUpdate<T>[] = [];
      pending = changes;
      let loaded: T[];
      try {
        loaded = await opts.load();
      } catch (error) {
        if (pending !== changes) return;
        pending = null;
        opts.onFailed(error);
        return;
      }
      if (pending !== changes) return;
      pending = null;
      const next = changes.reduce((rows, update) => update(rows), loaded);
      opts.commit(() => next);
      opts.onLoaded();
    },

    // Makes any load still running come to nothing.
    close() {
      pending = null;
    },
  };
}
