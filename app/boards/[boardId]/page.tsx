import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  isAuthRetryableFetchError,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { CreateColumnForm } from "@/components/board/create-column-form";
import { BoardView } from "@/components/board/board-view";
import { KeepLastGood } from "@/components/board/keep-last-good";
import { loadBoard, unwrap } from "@/lib/boards/queries";
import type { ChecklistItemRow, CommentRow } from "@/types";

export const metadata: Metadata = {
  title: "Board | MiniBoard",
};

export const dynamic = "force-dynamic";

// Keeps the order of the rows within each card.
function groupByCard<T extends { card_id: string }>(
  rows: T[],
): Record<string, T[]> {
  const byCard: Record<string, T[]> = {};
  for (const row of rows) {
    (byCard[row.card_id] ??= []).push(row);
  }
  return byCard;
}

// Everything the board shows, or null when there is no board to show. Throws
// when a query fails.
async function loadPageData(supabase: SupabaseClient, boardId: string) {
  // Checklist items and comments are filtered by board rather than by a list of
  // card ids, which outgrows the request URL on a large board. Their errors are
  // only looked at once the board is known to exist, since a malformed id fails
  // these queries too.
  const [data, checklistResult, commentsResult] = await Promise.all([
    loadBoard(supabase, boardId),
    supabase
      .from("checklist_items")
      .select("*, cards!inner(columns!inner())")
      .eq("cards.columns.board_id", boardId)
      .order("position", { ascending: true }),
    supabase
      .from("comments")
      .select("*, cards!inner(columns!inner())")
      .eq("cards.columns.board_id", boardId)
      .order("created_at", { ascending: true }),
  ]);

  if (!data) return null;

  return {
    data,
    checklistItemsByCard: groupByCard(
      unwrap(checklistResult) as unknown as ChecklistItemRow[],
    ),
    commentsByCard: groupByCard(
      unwrap(commentsResult) as unknown as CommentRow[],
    ),
  };
}

export default async function BoardPage({
  params,
}: {
  params: Promise<{ boardId: string }>;
}) {
  const { boardId } = await params;

  const supabase = await createClient();

  let user: User | null = null;
  let loaded: Awaited<ReturnType<typeof loadPageData>> = null;
  try {
    const auth = await supabase.auth.getUser();
    // An auth server that cannot be reached says nothing about whether the
    // user is signed out, so it counts as a failed load.
    if (isAuthRetryableFetchError(auth.error)) throw auth.error;
    user = auth.error ? null : auth.data.user;
    if (user) loaded = await loadPageData(supabase, boardId);
  } catch (error) {
    console.error(
      "Failed to load a board:",
      error instanceof Error ? error.message : "unknown error",
    );
    return (
      <KeepLastGood key={boardId} failed>
        {null}
      </KeepLastGood>
    );
  }

  // Outside the try: both work by throwing.
  if (!user) {
    redirect("/login");
  }
  if (!loaded) {
    notFound();
  }

  const {
    data: { board, workspace, columns, cards, members, activities },
    checklistItemsByCard,
    commentsByCard,
  } = loaded;

  return (
    <KeepLastGood key={boardId} failed={false}>
      <main className="flex min-h-full flex-1 flex-col">
        <header className="border-b border-[var(--color-border)] px-6 py-4">
          <div className="mx-auto w-full max-w-7xl">
            <div className="flex items-center justify-between">
              <Link
                href={`/workspaces/${workspace.id}/boards`}
                className="text-sm text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-accent)]"
              >
                ← {workspace.name} / Boards
              </Link>
              <Link
                href={`/workspaces/${workspace.id}/members`}
                className="text-sm text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-accent)]"
              >
                Members
              </Link>
            </div>
            <h1 className="mt-1 text-lg font-semibold text-[var(--color-text-primary)]">
              {board.title}
            </h1>
          </div>
        </header>

        <section className="flex-1 px-6 py-6">
          <div className="mx-auto w-full max-w-7xl">
            <div className="mb-6 rounded-lg border border-[var(--color-border)] p-5">
              <h2 className="mb-3 text-base font-semibold text-[var(--color-text-primary)]">
                Add a column
              </h2>
              <CreateColumnForm boardId={board.id} />
            </div>

            <BoardView
              boardId={board.id}
              columns={columns}
              cards={cards}
              members={members}
              checklistItemsByCard={checklistItemsByCard}
              commentsByCard={commentsByCard}
              activities={activities}
              currentUserId={user.id}
              currentUserEmail={user.email ?? "unknown@example.com"}
            />
          </div>
        </section>
      </main>
    </KeepLastGood>
  );
}
