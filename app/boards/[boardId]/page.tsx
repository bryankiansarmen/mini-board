import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isAuthRetryableFetchError, type User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { AppHeader } from "@/components/app-header";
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
      {/* As tall as the viewport, so that the columns scroll and not the page.
          The minimum keeps cards reachable on a very short screen. */}
      <main className="flex h-dvh min-h-[28rem] flex-col">
        <AppHeader
          title={board.title}
          crumbs={[
            { label: "Workspaces", href: "/workspaces" },
            {
              label: workspace.name,
              href: `/workspaces/${workspace.id}/boards`,
            },
          ]}
        >
          <Link
            href={`/workspaces/${workspace.id}/members`}
            className="text-sm text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-accent)]"
          >
            Members
          </Link>
        </AppHeader>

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
      </main>
    </KeepLastGood>
  );
}
