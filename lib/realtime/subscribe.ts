import type {
  RealtimeChannel,
  RealtimePostgresChangesPayload,
  SupabaseClient,
} from "@supabase/supabase-js";

export type RealtimeStatus =
  | "CONNECTING"
  | "SUBSCRIBED"
  | "CHANNEL_ERROR"
  | "TIMED_OUT"
  | "CLOSED";

export type TableBinding = {
  table: string;
  filter: string;
  event?: "*" | "INSERT";
  onChange: (
    payload: RealtimePostgresChangesPayload<Record<string, unknown>>,
  ) => void;
};

// The socket reads the session asynchronously when it connects. A channel that
// joins before that resolves sends no access token, and row level security then
// silently drops every event, so set the token from a resolved session first.
export async function authenticateRealtime(
  supabase: SupabaseClient,
): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) {
    await supabase.realtime.setAuth(token);
  }
}

export function subscribeToTables(
  supabase: SupabaseClient,
  opts: {
    channelName: string;
    bindings: TableBinding[];
    onStatus?: (status: RealtimeStatus) => void;
  },
): () => void {
  let channel: RealtimeChannel | null = null;
  let cancelled = false;

  void (async () => {
    try {
      await authenticateRealtime(supabase);
    } catch {
      if (!cancelled) opts.onStatus?.("CHANNEL_ERROR");
      return;
    }
    if (cancelled) return;

    channel = supabase.channel(opts.channelName);
    for (const { table, filter, event = "*", onChange } of opts.bindings) {
      channel.on(
        "postgres_changes",
        // The overloads of `on` do not accept a union of event names.
        { event: event as "*", schema: "public", table, filter },
        onChange,
      );
    }

    channel.subscribe((status) => {
      // Removing the channel reports CLOSED, which must not reach a caller
      // that has already moved on.
      if (!cancelled) opts.onStatus?.(status as RealtimeStatus);
    });
  })();

  return () => {
    cancelled = true;
    if (channel) {
      void supabase.removeChannel(channel);
    }
  };
}
