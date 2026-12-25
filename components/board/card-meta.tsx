"use client";

import { formatDueDate, isOverdue } from "@/lib/cards/dates";

// Small display-only pieces shared by the card list item and the card detail
// modal. Color is never the sole signal for overdue: the chip also changes
// text and keeps a calendar icon.

export function initialsFromEmail(email: string): string {
  const local = (email.split("@")[0] ?? email).trim();
  if (!local) return "?";
  return local[0]!.toUpperCase();
}

export function LabelBadge({ label }: { label: string }) {
  return (
    <span className="inline-block max-w-[8rem] truncate rounded bg-[var(--color-surface-raised)] px-1.5 py-0.5 text-xs font-medium text-[var(--color-text-primary)]">
      {label}
    </span>
  );
}

export function DueDateChip({ dueDate }: { dueDate: string }) {
  const overdue = isOverdue(dueDate);
  return (
    <span
      aria-label={`Due ${formatDueDate(dueDate)}`}
      title={overdue ? "Overdue" : undefined}
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${
        overdue
          ? "bg-[var(--color-warning)] text-[var(--color-on-warning)]"
          : "bg-[var(--color-surface-raised)] text-[var(--color-text-primary)]"
      }`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" x2="16" y1="2" y2="6" />
        <line x1="8" x2="8" y1="2" y2="6" />
        <line x1="3" x2="21" y1="10" y2="10" />
      </svg>
      {formatDueDate(dueDate)}
    </span>
  );
}

export function ChecklistBadge({
  done,
  total,
}: {
  done: number;
  total: number;
}) {
  return (
    <CountBadge
      label={`${done} of ${total} checklist items done`}
      text={`${done}/${total}`}
    >
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </CountBadge>
  );
}

export function CommentsBadge({ count }: { count: number }) {
  return (
    <CountBadge
      label={`${count} comment${count === 1 ? "" : "s"}`}
      text={String(count)}
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </CountBadge>
  );
}

// The number means nothing without its icon, so both are read out as one label.
function CountBadge({
  label,
  text,
  children,
}: {
  label: string;
  text: string;
  children: React.ReactNode;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex items-center gap-1 rounded bg-[var(--color-surface-raised)] px-1.5 py-0.5 text-xs font-medium text-[var(--color-text-primary)]"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
      {text}
    </span>
  );
}

export function AssigneeAvatar({ email }: { email: string }) {
  return (
    <span
      title={email}
      aria-label={email}
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-[10px] font-semibold text-[var(--color-on-accent)]"
    >
      {initialsFromEmail(email)}
    </span>
  );
}
