export type RowsUpdate<T> = (rows: T[]) => T[];

// A write by this client that has not been answered yet. The reply holds the row
// as it was committed, which by the time it arrives may no longer be true. It
// only stands in for a live echo that never came.
export type PendingWrite<T> = {
  // Applies the reply for row `id`, or reads the list again when the reply may
  // be out of date. That read starts after the commit, so it settles the matter
  // even if what came in meanwhile was older than the write.
  settle: (id: string, update: RowsUpdate<T>) => Promise<void>;
  // For a write that failed.
  cancel: () => void;
};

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
  // What has happened since each unanswered write began. Nothing is recorded
  // while there is none.
  const writes = new Set<{ changed: Set<string>; reloaded: boolean }>();
  let closed = false;

  function apply(update: RowsUpdate<T>) {
    pending?.push(update);
    opts.commit(update);
  }

  async function load() {
    if (closed) return;
    for (const write of writes) write.reloaded = true;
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
  }

  return {
    apply,
    load,

    // A change reported by Realtime to row `id`.
    receive(id: string | undefined, update: RowsUpdate<T>) {
      if (id) {
        for (const write of writes) write.changed.add(id);
      }
      apply(update);
    },

    beginWrite(): PendingWrite<T> {
      const write = { changed: new Set<string>(), reloaded: false };
      writes.add(write);
      return {
        async settle(id, update) {
          writes.delete(write);
          if (write.reloaded || write.changed.has(id)) await load();
          else apply(update);
        },
        cancel() {
          writes.delete(write);
        },
      };
    },

    // Makes any load still running come to nothing.
    close() {
      closed = true;
      pending = null;
    },
  };
}
