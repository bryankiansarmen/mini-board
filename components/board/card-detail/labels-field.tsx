"use client";

import { useRef, useState } from "react";
import { useCardField } from "@/lib/cards/useCardField";
import type { CardRow } from "@/types";
import { SaveIndicator } from "@/components/board/card-detail/save-indicator";

export function LabelsField({
  card,
  suggestions,
}: {
  card: CardRow;
  suggestions: string[];
}) {
  const [input, setInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [focusInput, setFocusInput] = useState(true);
  // Set by Escape so that the blur it triggers adds nothing.
  const discardRef = useRef(false);
  const { draft, save, cancel, pending, error } = useCardField({
    cardId: card.id,
    saved: card.labels,
    toUpdate: (labels) => ({ labels }),
    isEqual: (a, b) =>
      a.length === b.length && a.every((label, index) => label === b[index]),
  });

  // Each change builds on the newest list. After a failure that is the saved
  // one, so a rejected list is never written over a teammate's labels later.
  const labels = error ? card.labels : draft;

  async function addLabel() {
    const discarded = discardRef.current;
    discardRef.current = false;
    const trimmed = input.trim();
    setInput("");
    setAdding(false);
    if (discarded || !trimmed) return;
    if (labels.some((label) => label.toLowerCase() === trimmed.toLowerCase())) {
      return;
    }
    if (await save([...labels, trimmed])) return;
    // Hand the text back for another try without taking focus.
    setInput((current) => current || trimmed);
    setFocusInput(false);
    setAdding(true);
  }

  function removeLabel(label: string) {
    void save(labels.filter((existing) => existing !== label));
  }

  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
        Labels
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {labels.map((label) => (
          <span
            key={label}
            className="inline-flex items-center gap-1 rounded bg-[var(--color-surface-raised)] px-1.5 py-0.5 text-xs font-medium text-[var(--color-text-primary)]"
          >
            {label}
            <button
              type="button"
              aria-label={`Remove label ${label}`}
              onClick={() => removeLabel(label)}
              className="rounded p-0.5 text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-danger)] focus-visible:outline-2 focus-visible:outline-[var(--color-danger)]"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="18" x2="6" y1="6" y2="18" />
                <line x1="6" x2="18" y1="6" y2="18" />
              </svg>
            </button>
          </span>
        ))}

        {adding ? (
          <span className="inline-flex items-center gap-1">
            <input
              autoFocus={focusInput}
              value={input}
              list={`label-suggestions-${card.id}`}
              aria-label="Add label"
              placeholder="Label…"
              maxLength={30}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  discardRef.current = true;
                  cancel();
                  event.currentTarget.blur();
                }
              }}
              onBlur={() => void addLabel()}
              className="w-32 rounded-md border border-[var(--color-accent)] bg-[var(--color-surface)] px-2 py-0.5 text-xs text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
            />
            <datalist id={`label-suggestions-${card.id}`}>
              {suggestions.map((suggestion) => (
                <option key={suggestion} value={suggestion} />
              ))}
            </datalist>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => {
              setFocusInput(true);
              setAdding(true);
            }}
            className="rounded border border-dashed border-[var(--color-border)] px-2 py-0.5 text-xs text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
          >
            + Label
          </button>
        )}
      </div>
      <div className="mt-1">
        <SaveIndicator pending={pending} error={error} />
      </div>
    </div>
  );
}