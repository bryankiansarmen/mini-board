"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/auth/action-context";
import { CARD_TITLE_MAX, parseTitle } from "@/lib/shared/title";
import {
  detectPositionDrift,
  renormalizePositions,
  savedRows,
} from "@/lib/shared/normalize";
import {
  updateCardDetails as updateCardDetailsService,
  type CardDetailUpdates,
} from "@/lib/cards/service";
import { logActivity } from "@/lib/activity/log";
import type { CardRow } from "@/types";

export type CardFormState = {
  error?: string;
};

// Card CRUD is plain RLS-authorized Supabase CRUD; no service-role, no
// Route Handler. RLS scopes every operation through columns -> boards ->
// workspace membership: any workspace member can create/update/delete a card.

export async function createCard(
  columnId: string,
  _prevState: CardFormState,
  formData: FormData,
): Promise<CardFormState> {
  const parsed = parseTitle(
    formData.get("title"),
    "Card title",
    CARD_TITLE_MAX,
  );
  if (!parsed.ok) {
    return { error: parsed.error };
  }
  const { title } = parsed;

  const context = await getActionContext("create a card");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase, user } = context;

  const { data: column } = await supabase
    .from("columns")
    .select("board_id")
    .eq("id", columnId)
    .maybeSingle();

  if (!column) {
    return { error: "Column not found." };
  }

  // Append new cards after the current last one so ordering is deterministic.
  const { data: lastCard } = await supabase
    .from("cards")
    .select("position")
    .eq("column_id", columnId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  const position = (lastCard?.position ?? -1) + 1;

  const { error: insertError } = await supabase
    .from("cards")
    .insert({ column_id: columnId, title, position });

  if (insertError) {
    return { error: insertError.message ?? "Failed to create card." };
  }

  const { data: columnMeta } = await supabase
    .from("columns")
    .select("title")
    .eq("id", columnId)
    .maybeSingle();
  logActivity(supabase, {
    boardId: column.board_id,
    action: "card_created",
    metadata: { cardTitle: title, columnTitle: columnMeta?.title ?? "Unknown" },
    actorId: user.id,
  });

  revalidatePath(`/boards/${column.board_id}`);
  return {};
}

export async function updateCard(
  cardId: string,
  _prevState: CardFormState,
  formData: FormData,
): Promise<CardFormState> {
  const parsed = parseTitle(
    formData.get("title"),
    "Card title",
    CARD_TITLE_MAX,
  );
  if (!parsed.ok) {
    return { error: parsed.error };
  }
  const { title } = parsed;

  const context = await getActionContext("rename a card");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const { data: card } = await supabase
    .from("cards")
    .select("column_id")
    .eq("id", cardId)
    .maybeSingle();

  if (!card) {
    return { error: "Card not found." };
  }

  const { data: column } = await supabase
    .from("columns")
    .select("board_id")
    .eq("id", card.column_id)
    .maybeSingle();

  if (!column) {
    return { error: "Column not found." };
  }

  const { error: updateError } = await supabase
    .from("cards")
    .update({ title })
    .eq("id", cardId);

  if (updateError) {
    return { error: updateError.message ?? "Failed to rename card." };
  }

  revalidatePath(`/boards/${column.board_id}`);
  return {};
}

// Updates the card detail fields (title, description, due date, assignee,
// labels). Thin wrapper around the service so the business logic is testable
// in integration without a Next.js request context.
export async function updateCardDetails(
  cardId: string,
  updates: CardDetailUpdates,
): Promise<{ error?: string; updatedAt?: string }> {
  const context = await getActionContext("update a card");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const result = await updateCardDetailsService(supabase, { cardId, updates });
  if (!result.ok) {
    return { error: result.error };
  }

  revalidatePath(`/boards/${result.boardId}`);
  return { updatedAt: result.updatedAt };
}

export async function moveCard(
  cardId: string,
  toColumnId: string,
  newPosition: number,
): Promise<{ error?: string; card?: CardRow }> {
  if (!Number.isFinite(newPosition)) {
    return { error: "Card position must be a number." };
  }

  const context = await getActionContext("move a card");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase, user } = context;

  const { data: card } = await supabase
    .from("cards")
    .select("column_id, title")
    .eq("id", cardId)
    .maybeSingle();

  if (!card) {
    return { error: "Card not found." };
  }

  const { data: sourceColumn } = await supabase
    .from("columns")
    .select("board_id, title")
    .eq("id", card.column_id)
    .maybeSingle();

  if (!sourceColumn) {
    return { error: "Column not found." };
  }

  const { data: targetColumn } = await supabase
    .from("columns")
    .select("board_id, title")
    .eq("id", toColumnId)
    .maybeSingle();

  if (!targetColumn) {
    return { error: "Target column not found." };
  }

  if (targetColumn.board_id !== sourceColumn.board_id) {
    return { error: "Cannot move a card across boards." };
  }

  const { data: moved, error: updateError } = await supabase
    .from("cards")
    .update({ column_id: toColumnId, position: newPosition })
    .eq("id", cardId)
    .select("*")
    .maybeSingle();

  if (updateError) {
    return { error: updateError.message ?? "Failed to move card." };
  }

  // Reordering within a column is not a move worth reporting.
  if (card.column_id !== toColumnId) {
    logActivity(supabase, {
      boardId: sourceColumn.board_id,
      action: "card_moved",
      metadata: {
        cardTitle: card.title,
        fromColumn: sourceColumn.title,
        toColumn: targetColumn.title,
      },
      actorId: user.id,
    });
  }

  revalidatePath(`/boards/${sourceColumn.board_id}`);
  return moved ? { card: moved } : {};
}

// Re-normalizes a column's card positions to whole-integer spacing when its
// adjacent positions have drifted within DRIFT_THRESHOLD (repeated midpoint
// drops between the same two neighbors exhaust the gap). No-op when the
// column is already within bounds; idempotent and safe to call defensively.
// Returns the cards as saved. One that was not written is returned as it was read.
export async function renormalizeCardPositions(
  columnId: string,
): Promise<{ error?: string; cards?: CardRow[] }> {
  const context = await getActionContext("re-normalize card positions");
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

  const { data, error: readError } = await supabase
    .from("cards")
    .select("*")
    .eq("column_id", columnId)
    .order("position", { ascending: true })
    // Clients break ties by id, and re-spacing must keep the order they show.
    .order("id");

  if (readError) {
    return { error: readError.message ?? "Failed to re-normalize cards." };
  }

  const current: CardRow[] = data;
  if (!detectPositionDrift(current.map((card) => card.position))) {
    return { cards: current };
  }

  // Renormalize preserves relative order, then write every card's new whole-
  // integer position. RLS scopes each update through the column's board.
  const normalized = renormalizePositions(current);
  const results = await Promise.all(
    normalized.map(({ id, position }) =>
      supabase
        .from("cards")
        .update({ position })
        .eq("id", id)
        // A card moved out since the read keeps the position it has there.
        .eq("column_id", columnId)
        .select("*")
        .maybeSingle(),
    ),
  );

  // A failure can leave some rows written, so revalidate either way.
  revalidatePath(`/boards/${column.board_id}`);

  const failed = results.find((result) => result.error);
  const cards = savedRows(current, results);
  if (failed) {
    return {
      error: failed.error?.message ?? "Failed to re-normalize cards.",
      cards,
    };
  }

  return { cards };
}

export async function deleteCard(cardId: string): Promise<{ error?: string }> {
  const context = await getActionContext("delete a card");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase, user } = context;

  const { data: card } = await supabase
    .from("cards")
    .select("column_id, title")
    .eq("id", cardId)
    .maybeSingle();

  if (!card) {
    return { error: "Card not found." };
  }

  const { data: column } = await supabase
    .from("columns")
    .select("board_id, title")
    .eq("id", card.column_id)
    .maybeSingle();

  if (!column) {
    return { error: "Column not found." };
  }

  const { error: deleteError } = await supabase
    .from("cards")
    .delete()
    .eq("id", cardId);

  if (deleteError) {
    return { error: deleteError.message ?? "Failed to delete card." };
  }

  logActivity(supabase, {
    boardId: column.board_id,
    action: "card_deleted",
    metadata: { cardTitle: card.title, columnTitle: column.title },
    actorId: user.id,
  });

  revalidatePath(`/boards/${column.board_id}`);
  return {};
}
