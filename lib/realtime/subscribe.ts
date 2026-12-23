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

export function isConnectionLost(status: RealtimeStatus): boolean {
  return (
    status === "CHANNEL_ERROR" ||
    status === "TIMED_OUT" ||
    status === "CLOSED"
  );
}

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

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
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = FIRST_RETRY_MS;

  // The library rejoins a channel after a dropped socket, a join error or a
  // join timeout. It never does after failed authentication or after a channel
  // closes, so only those two start over here.
  function retryLater() {
    retryTimer = setTimeout(() => void join(), retryDelay);
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
  }

  async function join() {
    try {
      await authenticateRealtime(supabase);
    } catch {
      if (cancelled) return;
      opts.onStatus?.("CHANNEL_ERROR");
      retryLater();
      return;
    }
    if (cancelled) return;

    const joining = supabase.channel(opts.channelName);
    channel = joining;
    for (const { table, filter, event = "*", onChange } of opts.bindings) {
      joining.on(
        "postgres_changes",
        // The overloads of `on` do not accept a union of event names.
        { event: event as "*", schema: "public", table, filter },
        onChange,
      );
    }

    joining.subscribe((status) => {
      // Ignores a caller that has already moved on, and a channel that has
      // already closed.
      if (cancelled || channel !== joining) return;
      if (status === "SUBSCRIBED") {
        retryDelay = FIRST_RETRY_MS;
      } else if (status === "CLOSED") {
        // The client has already dropped this channel. Removing it again would
        // also drop its replacement, which has the same topic.
        channel = null;
        retryLater();
      }
      opts.onStatus?.(status as RealtimeStatus);
    });
  }

  void join();

  return () => {
    cancelled = true;
    clearTimeout(retryTimer);
    if (channel) {
      void supabase.removeChannel(channel);
    }
  };
}
