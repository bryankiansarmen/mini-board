"use client";

import { useCardField } from "@/lib/cards/useCardField";
import type { CardRow } from "@/types";
import { SaveIndicator } from "@/components/board/card-detail/save-indicator";

// Always-editable title: saves on Enter or blur, cancels with Escape. The
// input doubles as the dialog's accessible name via the modal's aria-labelledby.
export function TitleField({ card }: { card: CardRow }) {
  const { draft, setDraft, save, cancel, pending, error } = useCardField({
    cardId: card.id,
    version: card.updated_at,
    saved: card.title,
    toUpdate: (title) => ({ title: title.trim() }),
    validate: (title) => (title.trim() ? null : "Card title is required."),
    isEqual: (a, b) => a.trim() === b.trim(),
  });

  return (
    <div>
      <input
        id="card-detail-title"
        value={draft}
        maxLength={200}
        aria-label="Card title"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            if (event.nativeEvent.isComposing) return;
            event.preventDefault();
            void save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
            event.currentTarget.blur();
          }
        }}
        onBlur={() => void save()}
        className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border)] focus:border-[var(--color-accent)] focus:bg-[var(--color-surface)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
      />
      <SaveIndicator pending={pending} error={error} />
    </div>
  );
}