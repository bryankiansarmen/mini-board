"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/auth/action-context";
import { CARD_TITLE_MAX, parseTitle } from "@/lib/shared/title";
import {
  updateCardDetails as updateCardDetailsService,
  type CardDetailUpdates,
} from "@/lib/cards/service";
import { logActivity } from "@/lib/activity/log";
import type { Neighbours } from "@/lib/shared/listMove";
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

// Moves a card between two others in a column, given by id. The database works
// out the position, and refuses a column on another board. Returns every card it
// wrote, which is the whole column when there was no room between the two.
export async function moveCard(
  cardId: string,
  { columnId, afterId, beforeId }: Neighbours & { columnId: string },
): Promise<{ error?: string; cards?: CardRow[] }> {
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
    .select("title")
    .eq("id", columnId)
    .maybeSingle();

  if (!targetColumn) {
    return { error: "Target column not found." };
  }

  const { data: cards, error: moveError } = await supabase.rpc("move_card", {
    moved_id: cardId,
    target_column_id: columnId,
    after_id: afterId,
    before_id: beforeId,
  });

  if (moveError) {
    return { error: moveError.message ?? "Failed to move card." };
  }

  // Reordering within a column is not a move worth reporting.
  if (card.column_id !== columnId) {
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
  return { cards };
}

// Gives a column's cards whole-number positions, keeping their order. All of them
// are saved or none. Returns the cards as saved.
export async function respaceCards(
  columnId: string,
): Promise<{ error?: string; cards?: CardRow[] }> {
  const context = await getActionContext("re-space cards");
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

  const { data: cards, error } = await supabase.rpc("respace_cards", {
    target_column_id: columnId,
  });

  if (error) {
    return { error: error.message ?? "Failed to re-space cards." };
  }

  revalidatePath(`/boards/${column.board_id}`);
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
