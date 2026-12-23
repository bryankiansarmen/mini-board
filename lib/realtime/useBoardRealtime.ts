"use client";

import { useEffect, useState } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useBoardStore } from "@/lib/store/board";
import {
  subscribeToTables,
  type RealtimeStatus,
  type TableBinding,
} from "@/lib/realtime/subscribe";
import type { CardRow, ColumnRow } from "@/types";

// Board-scoped Realtime subscription: one Postgres Changes channel per board,
// not per row. Subscribes to `columns` filtered by `board_id` and to `cards`
// filtered by `column_id=in.(...)`, then reconciles each event into the
// Zustand store via getState()/setState, never through a selector, so no
// component re-renders during the store write. The store owns the reconciled
// list; the callbacks mirror it into the board view's local render state.
export function useBoardRealtime({
  boardId,
  columnIds,
  onCardsChange,
  onColumnsChange,
}: {
  boardId: string;
  columnIds: string[];
  onCardsChange: (cards: CardRow[]) => void;
  onColumnsChange: (columns: ColumnRow[]) => void;
}): RealtimeStatus {
  const [status, setStatus] = useState<RealtimeStatus>("CONNECTING");

  // Resubscribe only when the *set* of columns changes, not on every render.
  // Sorting makes the key order-independent: adding/removing a column changes
  // the key; reordering columns does not.
  const columnKey = [...columnIds].sort().join(",");

  useEffect(() => {
    const applyCards: TableBinding["onChange"] = (payload) => {
      const store = useBoardStore.getState();
      store.reconcileCard(payload as RealtimePostgresChangesPayload<CardRow>);
      onCardsChange(useBoardStore.getState().cards);
    };

    const applyColumns: TableBinding["onChange"] = (payload) => {
      const store = useBoardStore.getState();
      store.reconcileColumn(
        payload as RealtimePostgresChangesPayload<ColumnRow>,
      );
      onColumnsChange(useBoardStore.getState().columns);
    };

    // Columns change within the board (create/rename/reorder/delete).
    const bindings: TableBinding[] = [
      {
        table: "columns",
        filter: `board_id=eq.${boardId}`,
        onChange: applyColumns,
      },
    ];

    // Cards are scoped by their column ids (they have no board_id column).
    // Skip the cards subscription entirely when the board has no columns;
    // `column_id=in.()` with zero ids is an invalid Realtime filter.
    if (columnKey) {
      bindings.push({
        table: "cards",
        filter: `column_id=in.(${columnKey})`,
        onChange: applyCards,
      });
    }

    const unsubscribe = subscribeToTables(createClient(), {
      channelName: `board-${boardId}`,
      bindings,
      onStatus: setStatus,
    });

    return () => {
      unsubscribe();
      // The next channel has not joined yet, so stop reporting the old status.
      setStatus("CONNECTING");
    };
    // columnKey encodes the full column-id set, so it is the correct dependency
    // for resubscribing when that set changes.
  }, [boardId, columnKey, onCardsChange, onColumnsChange]);

  return status;
}
