"use client";

import { useRef, useState } from "react";
import { useCardField } from "@/lib/cards/useCardField";
import type { CardRow } from "@/types";
import { SaveIndicator } from "@/components/board/card-detail/save-indicator";

export function DescriptionField({ card }: { card: CardRow }) {
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { draft, setDraft, save, cancel, pending, error } = useCardField({
    cardId: card.id,
    version: card.updated_at,
    saved: card.description ?? "",
    toUpdate: (description) => ({ description: description.trim() || null }),
    isEqual: (a, b) => a.trim() === b.trim(),
  });

  // The user can be back in the box by the time a save finishes.
  async function saveAndClose() {
    if ((await save()) && inputRef.current !== document.activeElement) {
      setEditing(false);
    }
  }

  if (editing || error) {
    return (
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
          Description
        </p>
        <textarea
          ref={inputRef}
          autoFocus={editing}
          value={draft}
          rows={Math.min(10, Math.max(3, Math.ceil(draft.length / 80)))}
          aria-label="Card description"
          placeholder="Add a description…"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
              setEditing(false);
              event.currentTarget.blur();
            }
          }}
          onBlur={() => void saveAndClose()}
          className="w-full resize-y rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] focus:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
        />
        <div className="mt-1">
          <SaveIndicator pending={pending} error={error} />
        </div>
      </div>
    );
  }

  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
        Description
      </p>
      {draft ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="block w-full whitespace-pre-wrap rounded-md border border-transparent px-3 py-2 text-left text-sm text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-surface-raised)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
        >
          {draft}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="block w-full rounded-md border border-dashed border-[var(--color-border)] px-3 py-2 text-left text-sm text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
        >
          Add a description…
        </button>
      )}
      <SaveIndicator pending={pending} error={error} />
    </div>
  );
}
