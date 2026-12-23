"use client";

import { useState, useTransition } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { createComment, deleteComment } from "@/lib/comments/actions";
import { reconcileComments } from "@/lib/realtime/reconcile";
import { useCardThread } from "@/lib/realtime/useCardThread";
import { listComments, MAX_COMMENT_LENGTH } from "@/lib/comments/service";
import {
  SAVE_FAILED,
  ThreadError,
} from "@/components/board/card-detail/thread-error";
import { SkeletonRows } from "@/components/ui/skeleton-rows";
import type { CommentRow } from "@/types";

const COUNTDOWN_THRESHOLD = 200;

// Comment thread for a single card, shown inside the card detail modal. Members
// append comments; only the author can delete their own (enforced by RLS, and
// surfaced here as a delete button rendered only on the caller's comments).
// The thread loads when the card opens and stays in step with other clients
// viewing the same card.
export function CommentsField({
  cardId,
  currentUserId,
}: {
  cardId: string;
  currentUserId: string;
}) {
  const {
    rows: comments,
    setRows: setComments,
    status,
    reload,
    beginWrite,
  } = useCardThread({
    cardId,
    table: "comments",
    load: listComments,
    reconcile: reconcileComments,
  });

  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingCommentId, setPendingCommentId] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();

  const showCountdown =
    input.length > MAX_COMMENT_LENGTH - COUNTDOWN_THRESHOLD;

  function addComment() {
    const trimmed = input.trim();
    if (!trimmed || saving) return;
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      setError(`Comment must be ${MAX_COMMENT_LENGTH} characters or fewer.`);
      return;
    }

    setError(null);
    const write = beginWrite();
    startTransition(async () => {
      try {
        const result = await createComment(cardId, trimmed);
        if (result.error) {
          setError(result.error);
          return;
        }
        setInput("");
        const { comment } = result;
        if (comment) {
          // Shows it in case no live echo does.
          await write.settle(comment.id, (current) =>
            reconcileComments(current, {
              eventType: "INSERT",
              new: comment,
            } as RealtimePostgresChangesPayload<CommentRow>),
          );
        }
      } catch {
        setError(SAVE_FAILED);
      } finally {
        write.cancel();
      }
    });
  }

  function removeComment(comment: CommentRow) {
    setError(null);
    setPendingCommentId(comment.id);
    startTransition(async () => {
      try {
        const result = await deleteComment(comment.id);
        if (result.error) {
          setError(result.error);
          return;
        }
        setComments((prev) =>
          prev.filter((existing) => existing.id !== comment.id),
        );
      } catch {
        setError(SAVE_FAILED);
      } finally {
        setPendingCommentId(null);
      }
    });
  }

  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-secondary)]">
        Comments
      </p>

      {status === "error" && (
        <ThreadError message="Couldn't load comments." onRetry={reload} />
      )}
      {status === "loading" && <SkeletonRows label="Loading comments" />}

      <div className="space-y-2">
        {comments.map((comment) => {
          const isOwn = comment.author_id === currentUserId;
          return (
            <div
              key={comment.id}
              className="group rounded-md border border-[var(--color-border)] p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="whitespace-pre-wrap break-words text-sm text-[var(--color-text-primary)]">
                  {comment.body}
                </p>
                {isOwn && (
                  <button
                    type="button"
                    aria-label="Delete comment"
                    onClick={() => removeComment(comment)}
                    disabled={pendingCommentId === comment.id}
                    className="shrink-0 rounded p-0.5 text-[var(--color-text-secondary)] opacity-0 transition-opacity hover:text-[var(--color-danger)] focus:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--color-danger)] group-hover:opacity-100 disabled:opacity-50"
                  >
                    {pendingCommentId === comment.id ? (
                      <span className="inline-block h-3 w-3 animate-spin rounded-full border-[1.5px] border-[var(--color-text-secondary)] border-t-transparent" />
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <line x1="18" x2="6" y1="6" y2="18" />
                        <line x1="6" x2="18" y1="6" y2="18" />
                      </svg>
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 space-y-2">
        <textarea
          value={input}
          maxLength={MAX_COMMENT_LENGTH + 1}
          aria-label="Add comment"
          placeholder="Write a comment…"
          rows={3}
          disabled={saving}
          onChange={(event) => {
            setInput(event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(event) => {
            // Enter alone starts a new line; Cmd/Ctrl+Enter submits, matching
            // chat-app conventions for multi-line input.
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              addComment();
            }
          }}
          className="w-full resize-none rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] focus:border-[var(--color-accent)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] disabled:opacity-50"
        />
        <div className="flex items-center justify-between">
          <span className="text-xs text-[var(--color-text-secondary)]">
            Cmd/Ctrl+Enter to submit
          </span>
          <div className="flex items-center gap-2">
            {showCountdown && (
              <span
                className={`text-xs tabular-nums ${
                  input.length > MAX_COMMENT_LENGTH
                    ? "text-[var(--color-danger)]"
                    : "text-[var(--color-text-secondary)]"
                }`}
              >
                {input.length}/{MAX_COMMENT_LENGTH}
              </span>
            )}
            <button
              type="button"
              onClick={addComment}
              disabled={saving || !input.trim()}
              className="shrink-0 rounded-md bg-[var(--color-accent)] px-3 py-1 text-sm font-medium text-[var(--color-on-accent)] transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Comment
            </button>
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-1.5 text-xs text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}