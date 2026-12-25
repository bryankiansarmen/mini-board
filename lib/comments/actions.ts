"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/auth/action-context";
import type { CommentRow } from "@/types";
import {
  createComment as createCommentService,
  deleteComment as deleteCommentService,
} from "@/lib/comments/service";

// Comment add/delete is plain RLS-authorized Supabase CRUD; the business logic
// (validation, author_id enforcement, board resolution) lives in the service so
// integration tests can exercise it without a Next.js request context. Each
// action is a thin wrapper: auth guard -> service -> revalidatePath.

export async function createComment(
  cardId: string,
  body: string,
): Promise<{ error?: string; comment?: CommentRow }> {
  const context = await getActionContext("add a comment");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase, user } = context;

  const result = await createCommentService(supabase, {
    cardId,
    body,
    authorId: user.id,
  });
  if (!result.ok) {
    return { error: result.error };
  }

  revalidatePath(`/boards/${result.boardId}`);
  return { comment: result.comment };
}

export async function deleteComment(
  commentId: string,
): Promise<{ error?: string }> {
  const context = await getActionContext("delete a comment");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase } = context;

  const result = await deleteCommentService(supabase, { commentId });
  if (!result.ok) {
    return { error: result.error };
  }

  revalidatePath(`/boards/${result.boardId}`);
  return {};
}
