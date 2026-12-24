"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { createCard } from "@/lib/cards/actions";
import { SAVE_FAILED } from "@/components/board/card-detail/thread-error";

export function CreateCardForm({
  columnId,
  onRevealNext,
}: {
  columnId: string;
  // Called with true when a card is submitted, and false if it was not saved.
  onRevealNext: (reveal: boolean) => void;
}) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Set at once, unlike `pending`, so that a second Enter cannot slip through.
  const saving = useRef(false);

  // Submitted by hand: a form action would reset the form, and a request that
  // never arrives would replace the board with an error page.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    setError(null);
    onRevealNext(true);

    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        const result = await createCard(columnId, {}, formData);
        if (result.error) {
          setError(result.error);
          onRevealNext(false);
        } else {
          setTitle("");
        }
      } catch {
        setError(SAVE_FAILED);
        onRevealNext(false);
      } finally {
        saving.current = false;
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-1">
      <input
        name="title"
        type="text"
        required
        maxLength={200}
        placeholder="Card title…"
        aria-label="Card title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        readOnly={pending}
        className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] read-only:opacity-60 focus:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
      />

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-raised)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Adding…" : "+ Add card"}
      </button>

      {error && (
        <p role="alert" className="text-xs text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </form>
  );
}
