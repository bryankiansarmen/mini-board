"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/auth/action-context";
import { NAME_MAX, parseTitle } from "@/lib/shared/title";

export type WorkspaceFormState = {
  error?: string;
};

export async function createWorkspace(
  _prevState: WorkspaceFormState,
  formData: FormData,
): Promise<WorkspaceFormState> {
  const parsed = parseTitle(formData.get("name"), "Workspace name", NAME_MAX);
  if (!parsed.ok) {
    return { error: parsed.error };
  }
  const { title: name } = parsed;

  const context = await getActionContext("create a workspace");
  if (!context.ok) {
    return { error: context.error };
  }
  const { supabase, user } = context;

  const { data: workspace, error: workspaceError } = await supabase
    .from("workspaces")
    .insert({ name, owner_id: user.id })
    .select("id")
    .single();

  if (workspaceError || !workspace) {
    return { error: workspaceError?.message ?? "Failed to create workspace." };
  }

  const { error: memberError } = await supabase
    .from("workspace_members")
    .insert({
      workspace_id: workspace.id,
      user_id: user.id,
      role: "member",
    });

  if (memberError) {
    // Keep the schema consistent: a workspace must always have its owner as a
    // member, otherwise the SELECT policy hides it from them. Best-effort
    // cleanup of the orphaned workspace.
    await supabase.from("workspaces").delete().eq("id", workspace.id);
    return { error: memberError.message };
  }

  revalidatePath("/workspaces");
  return {};
}
