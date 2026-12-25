"use client";

import { useEffect } from "react";
import FocusTrap from "focus-trap-react";
import type { CardRow, MemberListItem } from "@/types";
import { CLEAR_FILTERS_ID } from "@/components/board/card-filter";
import { TitleField } from "@/components/board/card-detail/title-field";
import { DescriptionField } from "@/components/board/card-detail/description-field";
import { DueDateField } from "@/components/board/card-detail/due-date-field";
import { AssigneeField } from "@/components/board/card-detail/assignee-field";
import { LabelsField } from "@/components/board/card-detail/labels-field";
import { ChecklistField } from "@/components/board/card-detail/checklist-field";
import { CommentsField } from "@/components/board/card-detail/comments-field";

// Card detail modal: each field saves independently with its own inline
// indicator, so an edit never blocks the rest of the modal. Rendered only
// while a card is open (conditional mount), so field state resets on every
// open. Untouched fields follow the card as it changes.
export function CardDetailModal({
  card,
  members,
  labelSuggestions,
  currentUserId,
  onUnknownAuthors,
  onClose,
}: {
  card: CardRow;
  members: MemberListItem[];
  labelSuggestions: string[];
  currentUserId: string;
  // Must be stable.
  onUnknownAuthors: (authorIds: string[]) => void;
  onClose: () => void;
}) {
  // The page behind the dialog stays where it is.
  useEffect(() => {
    const root = document.documentElement;
    const { overflow, paddingRight } = root.style;
    // Keeps the room of a scrollbar that is about to go, so nothing shifts.
    // Padding, unlike a scrollbar gutter, is covered by the overlay.
    root.style.paddingRight = `${window.innerWidth - root.clientWidth}px`;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
      root.style.paddingRight = paddingRight;
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // A field that used the key for itself has already claimed it.
      if (event.key === "Escape" && !event.defaultPrevented) {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <FocusTrap
      focusTrapOptions={{
        allowOutsideClick: true,
        // Escape is handled above; the trap would release focus on its own.
        escapeDeactivates: false,
        returnFocusOnDeactivate: true,
        // An edit made here can leave the card hidden by the filter.
        setReturnFocus: (opener: HTMLElement | SVGElement) =>
          opener.isConnected
            ? opener
            : (document.getElementById(CLEAR_FILTERS_ID) ?? opener),
        initialFocus: "#card-detail-close-button",
      }}
    >
      <div
        className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain p-4 sm:pt-16"
        style={{ backgroundColor: "var(--color-overlay)" }}
        onClick={(event) => {
          // A double-click on a card opens it with the first click, and the
          // second one lands here.
          if (event.detail < 2) onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Card details"
          onClick={(event) => event.stopPropagation()}
          className="flex max-h-full w-full max-w-2xl flex-col rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] shadow-xl focus:outline-none"
        >
          {/* Reversed so that Close comes first in the tab order. */}
          <div className="flex flex-row-reverse items-start gap-2 px-4 pt-4 sm:px-6 sm:pt-6">
            <button
              id="card-detail-close-button"
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="shrink-0 rounded-md p-2 text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-text-primary)]"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
            <div className="min-w-0 flex-1">
              <TitleField card={card} />
            </div>
          </div>

          {/* Only the fields scroll, so the title and Close stay in view. */}
          {/* Focusable, so that the keyboard can scroll text that has no
              control of its own. */}
          <div
            role="region"
            aria-label="Card contents"
            tabIndex={0}
            className="min-h-0 space-y-5 overflow-y-auto overscroll-contain break-words rounded-b-lg p-4 sm:px-6 sm:pb-6"
          >
            <DescriptionField card={card} />
            {/* Lets a long assignee address truncate instead of widening the
                column. */}
            <div className="grid gap-5 *:min-w-0 sm:grid-cols-2 [&_button]:max-w-full">
              <DueDateField card={card} />
              <AssigneeField card={card} members={members} />
            </div>
            <LabelsField card={card} suggestions={labelSuggestions} />
            <ChecklistField cardId={card.id} />
            <CommentsField
              cardId={card.id}
              members={members}
              currentUserId={currentUserId}
              onUnknownAuthors={onUnknownAuthors}
            />
          </div>
        </div>
      </div>
    </FocusTrap>
  );
}
