import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { subscribeToTables } from "@/lib/realtime/subscribe";

function createFakeClient() {
  const calls: string[] = [];
  let statusCallback: (status: string) => void = () => {};

  const channel = {
    on: vi.fn(() => channel),
    subscribe: vi.fn((callback: (status: string) => void) => {
      calls.push("subscribe");
      statusCallback = callback;
      return channel;
    }),
  };

  const createChannel = vi.fn(() => {
    calls.push("channel");
    return channel;
  });
  const removeChannel = vi.fn();

  const client = {
    auth: {
      getSession: async () => {
        calls.push("getSession");
        return { data: { session: { access_token: "token" } } };
      },
    },
    realtime: {
      setAuth: async () => {
        // Recorded after a tick, so a caller that does not await it would
        // create the channel first.
        await new Promise((resolve) => setTimeout(resolve, 0));
        calls.push("setAuth");
      },
    },
    channel: createChannel,
    removeChannel,
  } as unknown as SupabaseClient;

  return {
    client,
    calls,
    channel,
    createChannel,
    removeChannel,
    emitStatus: (status: string) => statusCallback(status),
  };
}

// Two ticks: one for setAuth, one for the work that follows it.
const flush = async () => {
  for (let tick = 0; tick < 2; tick += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const onChange = () => {};
const bindings = [{ table: "cards", filter: "column_id=in.(a)", onChange }];

describe("subscribeToTables", () => {
  it("authenticates before subscribing", async () => {
    const fake = createFakeClient();

    subscribeToTables(fake.client, { channelName: "board-1", bindings });
    await flush();

    expect(fake.calls).toEqual([
      "getSession",
      "setAuth",
      "channel",
      "subscribe",
    ]);
  });

  it("registers each binding, listening to every event unless told otherwise", async () => {
    const fake = createFakeClient();

    subscribeToTables(fake.client, {
      channelName: "board-1",
      bindings: [
        ...bindings,
        { table: "activity_log", filter: "board_id=eq.1", event: "INSERT", onChange },
      ],
    });
    await flush();

    expect(fake.createChannel).toHaveBeenCalledWith("board-1");
    expect(fake.channel.on.mock.calls).toEqual([
      [
        "postgres_changes",
        { event: "*", schema: "public", table: "cards", filter: "column_id=in.(a)" },
        onChange,
      ],
      [
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "activity_log", filter: "board_id=eq.1" },
        onChange,
      ],
    ]);
  });

  it("never subscribes when unsubscribed during authentication", async () => {
    const fake = createFakeClient();

    const unsubscribe = subscribeToTables(fake.client, {
      channelName: "board-1",
      bindings,
    });
    unsubscribe();
    await flush();

    expect(fake.createChannel).toHaveBeenCalledTimes(0);
    expect(fake.removeChannel).toHaveBeenCalledTimes(0);
  });

  it("removes the channel from the client on unsubscribe", async () => {
    const fake = createFakeClient();

    const unsubscribe = subscribeToTables(fake.client, {
      channelName: "board-1",
      bindings,
    });
    await flush();
    unsubscribe();

    expect(fake.removeChannel).toHaveBeenCalledWith(fake.channel);
  });

  it("ignores status callbacks after unsubscribe", async () => {
    const fake = createFakeClient();
    const onStatus = vi.fn();

    const unsubscribe = subscribeToTables(fake.client, {
      channelName: "board-1",
      bindings,
      onStatus,
    });
    await flush();
    fake.emitStatus("SUBSCRIBED");
    unsubscribe();
    fake.emitStatus("CLOSED");

    expect(onStatus.mock.calls).toEqual([["SUBSCRIBED"]]);
  });

  it("reports a channel error when authentication fails", async () => {
    const fake = createFakeClient();
    vi.spyOn(fake.client.auth, "getSession").mockRejectedValue(
      new Error("offline"),
    );
    const onStatus = vi.fn();

    subscribeToTables(fake.client, {
      channelName: "board-1",
      bindings,
      onStatus,
    });
    await flush();

    expect(onStatus.mock.calls).toEqual([["CHANNEL_ERROR"]]);
    expect(fake.createChannel).toHaveBeenCalledTimes(0);
  });

  it("stays quiet when authentication fails after unsubscribe", async () => {
    const fake = createFakeClient();
    vi.spyOn(fake.client.auth, "getSession").mockRejectedValue(
      new Error("offline"),
    );
    const onStatus = vi.fn();

    const unsubscribe = subscribeToTables(fake.client, {
      channelName: "board-1",
      bindings,
      onStatus,
    });
    unsubscribe();
    await flush();

    expect(onStatus).toHaveBeenCalledTimes(0);
  });
});
