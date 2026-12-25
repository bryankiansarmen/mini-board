"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/auth/action-context";
import { NAME_MAX, parseTitle } from "@/lib/shared/title";
import {
  detectPositionDrift,
  renormalizePositions,
} from "@/lib/shared/normalize";
import { logActivity } from "@/lib/activity/log";
import type { ColumnRow } from "@/types";

export type ColumnFormState = {
  error?: string;
};

// Column CRUD is plain RLS-authorized Supabase CRUD; no service-role, no
// Route Handler. RLS scopes every operation through the board's workspace
// membership: any workspace member can create/update/delete a column.

export async function createColumn(
  boardId: string,
  _prevState: ColumnFormState,
  formData: FormData,
): Promise<ColumnFormState> {
  const parsed = parseTitle(formData.get("title"), "Column title", NAME_MAX);
  if (!parsed.ok) {
    return { error: parsed.error };
  }
  const { title } = parsed;

  const context = await getActionContext("create a column");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase, user } = context;

  // Append new columns after the current last one so ordering is deterministic.
  const { data: lastColumn } = await supabase
    .from("columns")
    .select("position")
    .eq("board_id", boardId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  const position = (lastColumn?.position ?? -1) + 1;

  const { error: insertError } = await supabase
    .from("columns")
    .insert({ board_id: boardId, title, position });

  if (insertError) {
    return { error: insertError.message ?? "Failed to create column." };
  }

  logActivity(supabase, {
    boardId,
    action: "column_created",
    metadata: { columnTitle: title },
    actorId: user.id,
  });

  revalidatePath(`/boards/${boardId}`);
  return {};
}

export async function renameColumn(
  columnId: string,
  _prevState: ColumnFormState,
  formData: FormData,
): Promise<ColumnFormState> {
  const parsed = parseTitle(formData.get("title"), "Column title", NAME_MAX);
  if (!parsed.ok) {
    return { error: parsed.error };
  }
  const { title } = parsed;

  const context = await getActionContext("rename a column");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const { data: column } = await supabase
    .from("columns")
    .select("board_id")
    .eq("id", columnId)
    .maybeSingle();

  if (!column) {
    return { error: "Column not found." };
  }

  const { error: updateError } = await supabase
    .from("columns")
    .update({ title })
    .eq("id", columnId);

  if (updateError) {
    return { error: updateError.message ?? "Failed to rename column." };
  }

  revalidatePath(`/boards/${column.board_id}`);
  return {};
}

export async function deleteColumn(
  columnId: string,
): Promise<{ error?: string }> {
  const context = await getActionContext("delete a column");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase, user } = context;

  const { data: column } = await supabase
    .from("columns")
    .select("board_id, title")
    .eq("id", columnId)
    .maybeSingle();

  if (!column) {
    return { error: "Column not found." };
  }

  // Fetch card count before delete for the activity log metadata.
  const { count: cardCount } = await supabase
    .from("cards")
    .select("id", { count: "exact", head: true })
    .eq("column_id", columnId);

  const { error: deleteError } = await supabase
    .from("columns")
    .delete()
    .eq("id", columnId);

  if (deleteError) {
    return { error: deleteError.message ?? "Failed to delete column." };
  }

  logActivity(supabase, {
    boardId: column.board_id,
    action: "column_deleted",
    metadata: { columnTitle: column.title, cardCount: cardCount ?? 0 },
    actorId: user.id,
  });

  revalidatePath(`/boards/${column.board_id}`);
  return {};
}

export async function reorderColumn(
  columnId: string,
  newPosition: number,
): Promise<{ error?: string; column?: ColumnRow }> {
  if (!Number.isFinite(newPosition)) {
    return { error: "Column position must be a number." };
  }

  const context = await getActionContext("reorder a column");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const { data: column } = await supabase
    .from("columns")
    .select("board_id")
    .eq("id", columnId)
    .maybeSingle();

  if (!column) {
    return { error: "Column not found." };
  }

  const { data: moved, error: updateError } = await supabase
    .from("columns")
    .update({ position: newPosition })
    .eq("id", columnId)
    .select("*")
    .maybeSingle();

  if (updateError) {
    return { error: updateError.message ?? "Failed to reorder column." };
  }

  revalidatePath(`/boards/${column.board_id}`);
  return moved ? { column: moved } : {};
}

// Re-normalizes a board's column positions to whole-integer spacing when
// adjacent positions have drifted within DRIFT_THRESHOLD. Same semantics as
// renormalizeCardPositions; no-op when the board is already within bounds.
// Returns the columns as saved. One whose write failed is returned as it was.
export async function renormalizeColumnPositions(
  boardId: string,
): Promise<{ error?: string; columns?: ColumnRow[] }> {
  const context = await getActionContext("re-normalize column positions");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const { data, error: readError } = await supabase
    .from("columns")
    .select("*")
    .eq("board_id", boardId)
    .order("position", { ascending: true })
    .order("id");

  if (readError) {
    return { error: readError.message ?? "Failed to re-normalize columns." };
  }

  const current: ColumnRow[] = data;
  if (!detectPositionDrift(current.map((column) => column.position))) {
    return { columns: current };
  }

  const normalized = renormalizePositions(current);
  const results = await Promise.all(
    normalized.map(({ id, position }) =>
      supabase
        .from("columns")
        .update({ position })
        .eq("id", id)
        .select("*")
        .maybeSingle(),
    ),
  );

  // A failure can leave some rows written, so revalidate either way.
  revalidatePath(`/boards/${boardId}`);

  const failed = results.find((result) => result.error);
  const saved = new Map<string, ColumnRow>();
  for (const { data: row } of results) if (row) saved.set(row.id, row);
  const columns = current.map((column) => saved.get(column.id) ?? column);
  if (failed) {
    return {
      error: failed.error?.message ?? "Failed to re-normalize columns.",
      columns,
    };
  }

  return { columns };
}
