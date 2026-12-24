"use client";

import { useId, useRef } from "react";
import {
  EMPTY_FILTER,
  isFilterActive,
  type CardFilter as Filter,
} from "@/lib/cards/filter";
import type { MemberListItem } from "@/types";

// Where focus goes when the card it belongs to is no longer on the board.
export const CLEAR_FILTERS_ID = "clear-card-filters";

const fieldStyle =
  "flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-[var(--color-text-secondary)] sm:flex-none";
const controlStyle =
  "min-w-0 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)]";

export function CardFilter({
  filter,
  members,
  currentUserId,
  shownCount,
  totalCount,
  onChange,
}: {
  filter: Filter;
  members: MemberListItem[];
  currentUserId: string;
  shownCount: number;
  totalCount: number;
  onChange: (filter: Filter) => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const assigneeId = useId();
  const dueId = useId();
  const active = isFilterActive(filter);

  function clear() {
    onChange(EMPTY_FILTER);
    // The button is about to go, and focus with it.
    searchRef.current?.focus();
  }

  // Autocomplete is off so that a browser which restores form values on reload
  // cannot show a filter that is not applied.
  return (
    <>
      <div
        role="search"
        aria-label="Filter cards"
        className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full sm:gap-3"
      >
        <label className="max-sm:w-full">
          <span className="sr-only">Search cards</span>
          <input
            ref={searchRef}
            type="search"
            placeholder="Search cards"
            autoComplete="off"
            value={filter.text}
            onChange={(event) =>
              onChange({ ...filter, text: event.target.value })
            }
            className={`${controlStyle} w-full sm:w-44`}
          />
        </label>

        <div className="flex min-w-0 gap-2 max-sm:w-full sm:gap-3">
          <div className={fieldStyle}>
            <label htmlFor={assigneeId}>Assignee</label>
            <select
              id={assigneeId}
              autoComplete="off"
              value={filter.assignee ?? ""}
              onChange={(event) =>
                onChange({ ...filter, assignee: event.target.value || null })
              }
              className={`${controlStyle} max-sm:flex-1 sm:w-36`}
            >
              <option value="">Anyone</option>
              <option value={currentUserId}>Assigned to me</option>
              <option value="unassigned">Unassigned</option>
              {members
                .filter((member) => member.user_id !== currentUserId)
                .map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.email ?? "Unknown user"}
                  </option>
                ))}
            </select>
          </div>

          <div className={fieldStyle}>
            <label htmlFor={dueId}>Due</label>
            <select
              id={dueId}
              autoComplete="off"
              value={filter.due ?? ""}
              onChange={(event) =>
                onChange({
                  ...filter,
                  due: (event.target.value || null) as Filter["due"],
                })
              }
              className={`${controlStyle} max-sm:flex-1`}
            >
              <option value="">Any time</option>
              <option value="overdue">Overdue</option>
              <option value="week">Next 7 days</option>
            </select>
          </div>
        </div>
      </div>

      {/* Beside the controls, so that it can share a row with whatever follows
          them. */}
      <div className="flex items-center gap-2">
        {/* The live region stays mounted so that screen readers announce each
            change of the count. */}
        <p role="status" className="text-xs text-[var(--color-text-secondary)]">
          {active && `Showing ${shownCount} of ${totalCount} cards`}
        </p>
        {active && (
          <button
            id={CLEAR_FILTERS_ID}
            type="button"
            onClick={clear}
            className="rounded-md px-2 py-1.5 text-xs font-medium text-[var(--color-accent)] transition-colors hover:bg-[var(--color-surface-raised)]"
          >
            Clear filters
          </button>
        )}
      </div>
    </>
  );
}
