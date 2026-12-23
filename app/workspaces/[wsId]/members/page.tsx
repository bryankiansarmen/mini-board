import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MemberList } from "@/components/workspace/member-list";
import { isMalformedId, unwrap } from "@/lib/boards/queries";
import type { MemberListItem } from "@/types";

export const metadata: Metadata = {
  title: "Members | MiniBoard",
};

export const dynamic = "force-dynamic";

export default async function MembersPage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  const { wsId } = await params;

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect("/login");
  }

  const [workspaceResult, membershipResult, membersResult] = await Promise.all([
    supabase
      .from("workspaces")
      .select("id, name, owner_id")
      .eq("id", wsId)
      .maybeSingle(),
    supabase
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", wsId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase.rpc("get_workspace_member_emails", { ws_id: wsId }),
  ]);

  if (isMalformedId(workspaceResult.error)) {
    notFound();
  }

  const workspace = unwrap(workspaceResult);

  if (!workspace) {
    notFound();
  }

  const myRole = unwrap(membershipResult)?.role ?? "member";

  const canManage = workspace.owner_id === user.id || myRole === "admin";
  const members = (unwrap(membersResult) ?? []) as MemberListItem[];

  return (
    <main className="flex min-h-full flex-1 flex-col">
      <header className="border-b border-[var(--color-border)] px-6 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <Link
            href={`/workspaces/${wsId}/boards`}
            className="text-sm text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-accent)]"
          >
            ← {workspace.name}
          </Link>
          <h1 className="mt-1 text-lg font-semibold text-[var(--color-text-primary)]">
            Members
          </h1>
        </div>
      </header>

      <section className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        {members.length > 0 ? (
          <MemberList
            workspaceId={workspace.id}
            members={members}
            canManage={canManage}
            ownerId={workspace.owner_id}
          />
        ) : (
          <p className="rounded-md border border-dashed border-[var(--color-border)] px-4 py-6 text-center text-sm text-[var(--color-text-secondary)]">
            No members yet.
          </p>
        )}
      </section>
    </main>
  );
}