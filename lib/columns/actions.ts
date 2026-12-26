"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/auth/action-context";
import { NAME_MAX, parseTitle } from "@/lib/shared/title";
import { logActivity } from "@/lib/activity/log";
import type { Neighbours } from "@/lib/shared/listMove";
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

// Moves a column between two others on its board, by the same rules as a card.
export async function reorderColumn(
  columnId: string,
  { afterId, beforeId }: Neighbours,
): Promise<{ error?: string; columns?: ColumnRow[] }> {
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

  const { data: columns, error } = await supabase.rpc("move_column", {
    moved_id: columnId,
    after_id: afterId,
    before_id: beforeId,
  });

  if (error) {
    return { error: error.message ?? "Failed to reorder column." };
  }

  revalidatePath(`/boards/${column.board_id}`);
  return { columns };
}

// Re-spaces a board's columns, by the same rules as a column's cards.
export async function respaceColumns(
  boardId: string,
): Promise<{ error?: string; columns?: ColumnRow[] }> {
  const context = await getActionContext("re-space columns");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const { data: columns, error } = await supabase.rpc("respace_columns", {
    target_board_id: boardId,
  });

  if (error) {
    return { error: error.message ?? "Failed to re-space columns." };
  }

  revalidatePath(`/boards/${boardId}`);
  return { columns };
}
