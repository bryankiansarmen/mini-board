import type { SupabaseClient } from "@supabase/supabase-js";

// The newest entries of a board's activity log. Shared by the server render
// and the live feed so both show the same window.
export function latestActivities(supabase: SupabaseClient, boardId: string) {
  return supabase
    .from("activity_log")
    .select("*")
    .eq("board_id", boardId)
    .order("created_at", { ascending: false })
    .limit(50);
}
