"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  RealtimePostgresChangesPayload,
  SupabaseClient,
} from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import {
  createThreadSync,
  type PendingWrite,
} from "@/lib/realtime/threadSync";
import {
  isConnectionLost,
  subscribeToTables,
} from "@/lib/realtime/subscribe";

export type CardThreadStatus = "loading" | "ready" | "error";

// The rows one card owns in a table, loaded while the card is open and kept
// current by Realtime. `load` and `reconcile` must keep the same identity
// between renders, or the subscription starts over.
export function useCardThread<T extends { id: string }>({
  cardId,
  table,
  load,
  reconcile,
}: {
  cardId: string;
  table: "checklist_items" | "comments";
  load: (supabase: SupabaseClient, cardId: string) => Promise<T[]>;
  reconcile: (rows: T[], payload: RealtimePostgresChangesPayload<T>) => T[];
}): {
  rows: T[];
  setRows: Dispatch<SetStateAction<T[]>>;
  status: CardThreadStatus;
  reload: () => void;
  beginWrite: () => PendingWrite<T>;
} {
  const [rows, setState] = useState<T[]>([]);
  const [status, setStatus] = useState<CardThreadStatus>("loading");
  const syncRef = useRef<ReturnType<typeof createThreadSync<T>> | null>(null);

  useEffect(() => {
    const supabase = createClient();
    const sync = createThreadSync<T>({
      load: () => load(supabase, cardId),
      commit: setState,
      onLoaded: () => setStatus("ready"),
      onFailed: (error) => {
        console.error(
          `Failed to load ${table}:`,
          error instanceof Error ? error.message : "unknown error",
        );
        // Rows that loaded before stay on screen as they are.
        setStatus((current) => (current === "ready" ? current : "error"));
      },
    });
    syncRef.current = sync;

    // Loading once the channel is live misses nothing in between, and loading
    // again on every rejoin picks up what a lost connection dropped. A channel
    // that cannot connect must not hold back the first load.
    let requested = false;
    const unsubscribe = subscribeToTables(supabase, {
      channelName: `${table}-${cardId}`,
      bindings: [
        {
          table,
          filter: `card_id=eq.${cardId}`,
          onChange: (payload) => {
            const change =
              payload as unknown as RealtimePostgresChangesPayload<T>;
            const row = change.eventType === "DELETE" ? change.old : change.new;
            sync.receive((row as Partial<T>).id, (current) =>
              reconcile(current, change),
            );
          },
        },
      ],
      onStatus: (next) => {
        if (next === "SUBSCRIBED" || (!requested && isConnectionLost(next))) {
          requested = true;
          void sync.load();
        }
      },
    });

    return () => {
      sync.close();
      unsubscribe();
    };
  }, [cardId, table, load, reconcile]);

  const setRows = useCallback((action: SetStateAction<T[]>) => {
    syncRef.current?.apply(
      typeof action === "function" ? action : () => action,
    );
  }, []);

  const reload = useCallback(() => {
    setStatus((current) => (current === "error" ? "loading" : current));
    void syncRef.current?.load();
  }, []);

  // Only called from event handlers, by which time the effect has run.
  const beginWrite = useCallback(() => syncRef.current!.beginWrite(), []);

  return { rows, setRows, status, reload, beginWrite };
}
