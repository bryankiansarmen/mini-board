"use client";

import { useState } from "react";
import { useCardField } from "@/lib/cards/useCardField";
import type { CardRow, MemberListItem } from "@/types";
import { AssigneeAvatar } from "@/components/board/card-meta";
import { SaveIndicator } from "@/components/board/card-detail/save-indicator";

export function AssigneeField({
  card,
  members,
}: {
  card: CardRow;
  members: MemberListItem[];
}) {
  const [editing, setEditing] = useState(false);
  const { draft, save, cancel, pending, error } = useCardField({
    cardId: card.id,
    version: card.updated_at,
    saved: card.assignee_id ?? "",
    toUpdate: (assigneeId) => ({ assignee_id: assigneeId || null }),
  });

  const assignee = members.find((member) => member.user_id === draft);

  async function saveAndClose(next?: string) {
    if (await save(next)) setEditing(false);
  }

  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
        Assignee
      </p>
      {editing || error ? (
        <select
          autoFocus={editing}
          value={draft}
          aria-label="Assignee"
          onChange={(event) => void saveAndClose(event.target.value)}
          onBlur={() => void saveAndClose()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
              setEditing(false);
            }
          }}
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-sm text-[var(--color-text-primary)] focus:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
        >
          <option value="">Unassigned</option>
          {members.map((member) => (
            <option key={member.user_id} value={member.user_id}>
              {member.email ?? "Unknown user"}
            </option>
          ))}
        </select>
      ) : assignee ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex items-center gap-2 rounded-md border border-transparent px-2 py-1 text-sm text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-surface-raised)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
        >
          <AssigneeAvatar email={assignee.email ?? "?"} />
          <span className="truncate">{assignee.email ?? "Unknown user"}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="rounded-md border border-dashed border-[var(--color-border)] px-2.5 py-1 text-sm text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
        >
          Assign
        </button>
      )}
      <div className="mt-1">
        <SaveIndicator pending={pending} error={error} />
      </div>
    </div>
  );
}
