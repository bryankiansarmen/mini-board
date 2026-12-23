import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// The session-scoped client and signed-in user that a server action works with.
// `attempt` completes the sentence "You must be signed in to ...".
export async function getActionContext(
  attempt: string,
): Promise<
  | { ok: true; supabase: SupabaseClient; user: User }
  | { ok: false; error: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { ok: false, error: `You must be signed in to ${attempt}.` };
  }

  return { ok: true, supabase, user };
}
