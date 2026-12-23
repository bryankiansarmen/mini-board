import { useLayoutEffect, useRef, useState } from "react";
import { updateCardDetails } from "@/lib/cards/actions";
import type { CardDetailUpdates } from "@/lib/cards/service";

const SAVE_FAILED = "Couldn't save. Check your connection and try again.";

// What the user typed, and the value it was typed over.
type Edit<T> = { value: T; base: T };

// A saved value shown until the props stop reporting an older one.
type Held<T> = { value: T; stale: T[] };

// One editable card field. The draft follows the saved value until the user
// edits it, so an untouched field never writes back over a teammate's change.
export function useCardField<T>({
  cardId,
  saved,
  toUpdate,
  validate,
  isEqual = Object.is,
}: {
  cardId: string;
  saved: T;
  toUpdate: (draft: T) => CardDetailUpdates;
  validate?: (draft: T) => string | null;
  isEqual?: (a: T, b: T) => boolean;
}) {
  const [edit, setEdit] = useState<Edit<T> | null>(null);
  const [held, setHeld] = useState<Held<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  // The blur that follows a cancel runs before React re-renders, so handlers
  // read the edit from here.
  const editRef = useRef<Edit<T> | null>(null);
  const inFlightRef = useRef<{ value: T; done: Promise<boolean> } | null>(null);
  const staleRef = useRef<T[]>([]);
  const savedRef = useRef(saved);

  useLayoutEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  if (held && !held.stale.some((value) => isEqual(value, saved))) {
    setHeld(null);
  }
  const current = held ? held.value : saved;

  function writeEdit(next: Edit<T> | null) {
    editRef.current = next;
    setEdit(next);
  }

  function setDraft(value: T) {
    writeEdit({ value, base: editRef.current?.base ?? current });
  }

  function cancel() {
    writeEdit(null);
    setError(null);
  }

  async function send(value: T) {
    setError(null);
    let failure: string | undefined;
    try {
      failure = (await updateCardDetails(cardId, toUpdate(value))).error;
    } catch {
      failure = SAVE_FAILED;
    }
    if (failure) {
      // After a cancel there is nothing left to retry.
      if (editRef.current) setError(failure);
      return false;
    }

    // The new props can arrive after the request resolves. A value that is
    // neither ours nor an older one is a teammate's, and is shown as it is.
    const latest = savedRef.current;
    const isStale =
      !isEqual(latest, value) &&
      staleRef.current.some((old) => isEqual(old, latest));
    setHeld(isStale ? { value, stale: [...staleRef.current] } : null);

    const typed = editRef.current;
    if (typed) {
      writeEdit(
        isEqual(typed.value, value)
          ? null
          : { value: typed.value, base: value },
      );
    }
    return true;
  }

  function save(next?: T): Promise<boolean> {
    if (next !== undefined) writeEdit({ value: next, base: current });

    const inFlight = inFlightRef.current;
    const typed = editRef.current;
    if (!typed) return inFlight?.done ?? Promise.resolve(true);
    const { value, base } = typed;

    if (inFlight) {
      if (isEqual(inFlight.value, value)) return inFlight.done;
    } else if (isEqual(value, base) || isEqual(value, current)) {
      cancel();
      return Promise.resolve(true);
    }

    const invalid = validate?.(value);
    if (invalid) {
      setError(invalid);
      return Promise.resolve(false);
    }

    if (!inFlight) {
      staleRef.current = held ? [...held.stale, held.value] : [];
    }
    staleRef.current.push(savedRef.current);
    if (inFlight) staleRef.current.push(inFlight.value);

    setPendingCount((count) => count + 1);
    // Saves of one field run in the order they were made.
    const done = (inFlight?.done ?? Promise.resolve(true))
      .then(() => send(value))
      .finally(() => {
        setPendingCount((count) => count - 1);
        if (inFlightRef.current?.done === done) inFlightRef.current = null;
      });
    inFlightRef.current = { value, done };
    return done;
  }

  return {
    draft: edit ? edit.value : current,
    setDraft,
    save,
    cancel,
    pending: pendingCount > 0,
    error,
  };
}
