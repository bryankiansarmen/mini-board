import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isAuthRetryableFetchError, type User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { CreateColumnForm } from "@/components/board/create-column-form";
import { BoardView } from "@/components/board/board-view";
import { KeepLastGood } from "@/components/board/keep-last-good";
import { loadBoard } from "@/lib/boards/queries";

export const metadata: Metadata = {
  title: "Board | MiniBoard",
};

export const dynamic = "force-dynamic";

export default async function BoardPage({
  params,
}: {
  params: Promise<{ boardId: string }>;
}) {
  const { boardId } = await params;

  const supabase = await createClient();

  let user: User | null = null;
  let loaded: Awaited<ReturnType<typeof loadBoard>> = null;
  try {
    const auth = await supabase.auth.getUser();
    // An auth server that cannot be reached says nothing about whether the
    // user is signed out, so it counts as a failed load.
    if (isAuthRetryableFetchError(auth.error)) throw auth.error;
    user = auth.error ? null : auth.data.user;
    if (user) loaded = await loadBoard(supabase, boardId);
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
    board,
    workspace,
    columns,
    cards,
    badgesByCard,
    members,
    activities,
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
              badgesByCard={badgesByCard}
              members={members}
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
