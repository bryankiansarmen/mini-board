"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/auth/action-context";
import type { ChecklistItemRow } from "@/types";
import {
  createChecklistItem as createChecklistItemService,
  toggleChecklistItem as toggleChecklistItemService,
  deleteChecklistItem as deleteChecklistItemService,
} from "@/lib/checklist/service";

// Checklist item CRUD is plain RLS-authorized Supabase CRUD; the business logic
// (validation, append position, board resolution) lives in the service so
// integration tests can exercise it without a Next.js request context. Each
// action is a thin wrapper: auth guard -> service -> revalidatePath.

export async function createChecklistItem(
  cardId: string,
  content: string,
): Promise<{ error?: string; item?: ChecklistItemRow }> {
  const context = await getActionContext("add a checklist item");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const result = await createChecklistItemService(supabase, {
    cardId,
    content,
  });
  if (!result.ok) {
    return { error: result.error };
  }

  revalidatePath(`/boards/${result.boardId}`);
  return { item: result.item };
}

export async function toggleChecklistItem(
  itemId: string,
  isComplete: boolean,
): Promise<{ error?: string; item?: ChecklistItemRow }> {
  const context = await getActionContext("update a checklist item");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const result = await toggleChecklistItemService(supabase, {
    itemId,
    isComplete,
  });
  if (!result.ok) {
    return { error: result.error };
  }

  revalidatePath(`/boards/${result.boardId}`);
  return { item: result.item };
}

export async function deleteChecklistItem(
  itemId: string,
): Promise<{ error?: string }> {
  const context = await getActionContext("delete a checklist item");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const result = await deleteChecklistItemService(supabase, { itemId });
  if (!result.ok) {
    return { error: result.error };
  }

  revalidatePath(`/boards/${result.boardId}`);
  return {};
}
