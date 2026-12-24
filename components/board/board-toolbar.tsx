import type { ReactNode } from "react";
import { PresenceStack } from "@/components/board/presence-stack";
import type { PresenceState } from "@/types";

export function BoardToolbar({
  presenceList,
  showActivity,
  onToggleActivity,
  children,
}: {
  presenceList: PresenceState[];
  showActivity: boolean;
  onToggleActivity: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2 sm:px-6">
      {children}
      <div className="ml-auto flex items-center gap-3">
        <PresenceStack presenceList={presenceList} />
        <button
          type="button"
          onClick={onToggleActivity}
          className="shrink-0 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-raised)]"
          aria-expanded={showActivity}
          aria-controls="activity-feed-panel"
        >
          {showActivity ? "Hide Activity" : "Activity"}
        </button>
      </div>
    </div>
  );
}
