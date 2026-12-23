"use client";

import { useEffect, useState } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import {
  mergeActivities,
  reconcileActivities,
} from "@/lib/realtime/reconcile";
import { subscribeToTables } from "@/lib/realtime/subscribe";
import {
  formatActivityMessage,
  formatRelativeTime,
} from "@/lib/activity/format";
import type { ActivityLogRow, MemberListItem } from "@/types";

// Activity feed panel: subscribes to activity_log INSERT events scoped to the
// board, renders a newest-first list with formatted messages and relative
// timestamps.

export function ActivityFeed({
  boardId,
  activities: initialActivities,
  members,
}: {
  boardId: string;
  activities: ActivityLogRow[];
  members: MemberListItem[];
}) {
  const [activities, setActivities] = useState(initialActivities);

  // Take in fresh data when the server round-trip delivers it.
  const [prevInitial, setPrevInitial] = useState(initialActivities);
  if (initialActivities !== prevInitial) {
    setPrevInitial(initialActivities);
    setActivities((prev) => mergeActivities(prev, initialActivities));
  }

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    // Entries are written after the server has rendered the page, so the props
    // can lack the latest ones. Reading once the channel is live picks up
    // whatever was written before it could be delivered as an event.
    async function load() {
      const { data, error } = await supabase
        .from("activity_log")
        .select("*")
        .eq("board_id", boardId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (cancelled) return;
      if (error) {
        console.error(`Failed to load activity: ${error.message}`);
        return;
      }
      setActivities((prev) => mergeActivities(prev, data as ActivityLogRow[]));
    }

    const unsubscribe = subscribeToTables(supabase, {
      channelName: `activity-${boardId}`,
      bindings: [
        {
          table: "activity_log",
          event: "INSERT",
          filter: `board_id=eq.${boardId}`,
          onChange: (payload) => {
            setActivities((prev) =>
              reconcileActivities(
                prev,
                payload as RealtimePostgresChangesPayload<ActivityLogRow>,
              ),
            );
          },
        },
      ],
      onStatus: (status) => {
        if (status === "SUBSCRIBED") void load();
      },
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [boardId]);

  // Build a lookup map from user_id to email for actor display.
  const memberEmails = new Map<string, string>();
  for (const m of members) {
    memberEmails.set(m.user_id, m.email ?? "Unknown");
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--color-border)] px-4 py-3">
        <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
          Activity
        </h3>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-2" role="log" aria-label="Activity feed">
        {activities.length === 0 && (
          <p className="py-8 text-center text-xs text-[var(--color-text-secondary)]">
            No activity yet.
          </p>
        )}
        <ul className="space-y-3">
          {activities.map((activity) => {
            const actorEmail = memberEmails.get(activity.actor_id) ?? "Unknown";
            return (
              <li
                key={activity.id}
                className="flex items-start gap-2 text-xs text-[var(--color-text-secondary)]"
              >
                <span
                  title={actorEmail}
                  aria-label={actorEmail}
                  className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-[10px] font-semibold text-white"
                >
                  {actorEmail[0]?.toUpperCase() ?? "?"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="leading-relaxed">
                    {formatActivityMessage(activity, actorEmail)}
                  </p>
                  <time
                    dateTime={activity.created_at}
                    className="text-[10px] text-[var(--color-text-secondary)]"
                  >
                    {formatRelativeTime(activity.created_at)}
                  </time>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
