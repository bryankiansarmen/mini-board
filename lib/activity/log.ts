import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createActivity,
  type ActivityAction,
  type ActivityMetadata,
} from "@/lib/activity/service";

// Writes an activity entry once the response has been sent. after() keeps a
// serverless invocation alive until the insert settles, so the user neither
// waits for it nor loses it. A failure is only reported, never surfaced.
export function logActivity<T extends ActivityAction>(
  supabase: SupabaseClient,
  input: {
    boardId: string;
    action: T;
    metadata: ActivityMetadata[T];
    actorId: string;
  },
): void {
  // Only the action name and the error message are reported, so card titles
  // and session tokens stay out of server logs.
  const report = (reason: string) =>
    console.error(`Failed to log ${input.action} activity: ${reason}`);

  after(async () => {
    try {
      const result = await createActivity(supabase, input);
      if (!result.ok) report(result.error);
    } catch (error) {
      report(error instanceof Error ? error.message : "unknown error");
    }
  });
}
