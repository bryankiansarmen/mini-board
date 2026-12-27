import { useLayoutEffect, useRef, useState } from "react";
import { updateCardDetails } from "@/lib/cards/actions";
import type { CardDetailUpdates } from "@/lib/cards/service";
import { SAVE_FAILED } from "@/lib/shared/messages";

// What the user entered, and the value it was typed over. Only an edit that ends
// where it began is skipped. Matching received data is no reason to skip, since
// that can be older than what is stored. The base is null when the edit is a
// change whatever its value: it was passed to save(), or a save of it was sent.
type Edit<T> = { value: T; base: { value: T } | null };

// A value of the field and the card's write time it belongs to.
type Known<T> = { value: T; version: number };

// One editable card field. The draft follows the saved value until the user
// edits it, so an untouched field never writes back over a teammate's change.
export function useCardField<T>({
  cardId,
  saved,
  version,
  toUpdate,
  validate,
  isEqual = Object.is,
}: {
  cardId: string;
  saved: T;
  // When `saved` was written. Lets the field ignore data that is older than
  // what it already has, such as the props still in place after a save.
  version?: string;
  toUpdate: (draft: T) => CardDetailUpdates;
  validate?: (draft: T) => string | null;
  isEqual?: (a: T, b: T) => boolean;
}) {
  const incoming = version ? Date.parse(version) : 0;
  const [newest, setNewest] = useState<Known<T>>({
    value: saved,
    version: incoming,
  });
  const [edit, setEdit] = useState<Edit<T> | null>(null);
  const [changes, setChanges] = useState<((latest: T) => T)[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  // The blur that follows a cancel runs before React re-renders, so handlers
  // read the edit from here.
  const editRef = useRef<Edit<T> | null>(null);
  const newestRef = useRef(newest);
  const inFlightRef = useRef<{ value: T; done: Promise<boolean> } | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  // Data of the same age wins over our own copy, since it is what was stored.
  if (
    incoming > newest.version ||
    (incoming === newest.version && !Object.is(saved, newest.value))
  ) {
    setNewest({ value: saved, version: incoming });
  }
  const current = newest.value;

  useLayoutEffect(() => {
    if (newest.version >= newestRef.current.version) newestRef.current = newest;
  });

  function writeEdit(next: Edit<T> | null) {
    editRef.current = next;
    setEdit(next);
  }

  function setDraft(value: T) {
    const base = editRef.current ? editRef.current.base : { value: current };
    writeEdit({ value, base });
  }

  function cancel() {
    writeEdit(null);
    setError(null);
  }

  // Returns the message to show when the write fails.
  async function write(value: T): Promise<string | null> {
    try {
      const result = await updateCardDetails(cardId, toUpdate(value));
      if (result.error) return result.error;
      if (version && result.updatedAt) {
        const written = { value, version: Date.parse(result.updatedAt) };
        if (written.version > newestRef.current.version) {
          newestRef.current = written;
        }
        setNewest((known) =>
          written.version > known.version ? written : known,
        );
      }
      return null;
    } catch {
      return SAVE_FAILED;
    }
  }

  // Writes of one field run in the order they were made.
  function enqueue(task: () => Promise<boolean>) {
    setPendingCount((count) => count + 1);
    const done = queueRef.current
      .then(task)
      .finally(() => setPendingCount((count) => count - 1));
    queueRef.current = done;
    return done;
  }

  async function send(value: T) {
    setError(null);
    const failure = await write(value);
    if (failure) {
      // After a cancel there is nothing left to retry.
      if (editRef.current) setError(failure);
      return false;
    }
    const typed = editRef.current;
    if (typed) {
      // A save queued behind this one can still fail, so its edit stays a change.
      const latest = inFlightRef.current;
      const queued = latest !== null && !isEqual(latest.value, value);
      writeEdit(
        isEqual(typed.value, value)
          ? null
          : { value: typed.value, base: queued ? null : { value } },
      );
    }
    return true;
  }

  function save(next?: T): Promise<boolean> {
    if (next !== undefined) writeEdit({ value: next, base: null });

    const inFlight = inFlightRef.current;
    const typed = editRef.current;
    if (!typed) return inFlight?.done ?? Promise.resolve(true);
    const { value, base } = typed;

    if (inFlight) {
      if (isEqual(inFlight.value, value)) return inFlight.done;
    } else if (base && isEqual(value, base.value)) {
      cancel();
      return Promise.resolve(true);
    }

    const invalid = validate?.(value);
    if (invalid) {
      setError(invalid);
      return Promise.resolve(false);
    }

    writeEdit({ value, base: null });
    const done: Promise<boolean> = enqueue(() => send(value)).finally(() => {
      if (inFlightRef.current?.done === done) inFlightRef.current = null;
    });
    inFlightRef.current = { value, done };
    return done;
  }

  // Saves a change rather than a value: it is applied to the newest value at
  // the time it is sent, and cancel() does not withdraw it. It must be safe to
  // apply to a value that already includes it, and is sent even then, since
  // that value can be older than what is stored.
  function apply(change: (latest: T) => T): Promise<boolean> {
    setError(null);
    setChanges((queued) => [...queued, change]);
    return enqueue(async () => {
      const failure = await write(change(newestRef.current.value));
      setChanges((queued) => queued.filter((other) => other !== change));
      if (failure) setError(failure);
      return !failure;
    });
  }

  return {
    draft: edit
      ? edit.value
      : changes.reduce((value, change) => change(value), current),
    setDraft,
    save,
    apply,
    cancel,
    pending: pendingCount > 0,
    error,
  };
}
