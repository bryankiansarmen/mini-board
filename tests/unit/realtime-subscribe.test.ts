import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { subscribeToTables } from "@/lib/realtime/subscribe";

function createFakeClient() {
  const calls: string[] = [];
  const statusCallbacks: ((status: string) => void)[] = [];

  function createFakeChannel() {
    const fakeChannel = {
      on: vi.fn(() => fakeChannel),
      subscribe: vi.fn((callback: (status: string) => void) => {
        calls.push("subscribe");
        statusCallbacks.push(callback);
        return fakeChannel;
      }),
    };
    return fakeChannel;
  }

  // The first channel exists up front so tests can inspect it directly.
  const channel = createFakeChannel();
  const channels: ReturnType<typeof createFakeChannel>[] = [];

  const createChannel = vi.fn(() => {
    calls.push("channel");
    const next = channels.length === 0 ? channel : createFakeChannel();
    channels.push(next);
    return next;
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
    channels,
    createChannel,
    removeChannel,
    // Reports from the newest channel unless an earlier one is named.
    emitStatus: (status: string, index = statusCallbacks.length - 1) =>
      statusCallbacks[index](status),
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
        {
          table: "activity_log",
          filter: "board_id=eq.1",
          event: "INSERT",
          onChange,
        },
      ],
    });
    await flush();

    expect(fake.createChannel).toHaveBeenCalledWith("board-1");
    expect(fake.channel.on.mock.calls).toEqual([
      [
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "cards",
          filter: "column_id=in.(a)",
        },
        onChange,
      ],
      [
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "activity_log",
          filter: "board_id=eq.1",
        },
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

describe("subscribeToTables retries", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Runs the pending authentication ticks without reaching a retry delay.
  const settle = () => vi.advanceTimersByTimeAsync(10);

  async function subscribe(fake = createFakeClient()) {
    const onStatus = vi.fn();
    const unsubscribe = subscribeToTables(fake.client, {
      channelName: "board-1",
      bindings,
      onStatus,
    });
    await settle();
    return { fake, onStatus, unsubscribe };
  }

  it("retries after an authentication rejection", async () => {
    const fake = createFakeClient();
    vi.spyOn(fake.client.auth, "getSession").mockRejectedValueOnce(
      new Error("offline"),
    );
    const { onStatus } = await subscribe(fake);
    expect(fake.createChannel).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(1_000);
    fake.emitStatus("SUBSCRIBED");

    expect(fake.createChannel).toHaveBeenCalledTimes(1);
    expect(onStatus.mock.calls).toEqual([["CHANNEL_ERROR"], ["SUBSCRIBED"]]);
  });

  it("retries with a new channel after an unrequested close", async () => {
    const { fake, onStatus, unsubscribe } = await subscribe();
    fake.emitStatus("SUBSCRIBED");
    fake.emitStatus("CLOSED");

    await vi.advanceTimersByTimeAsync(1_100);
    expect(fake.createChannel).toHaveBeenCalledTimes(2);
    fake.emitStatus("SUBSCRIBED");

    // No status in between, so a lost connection stays reported as lost.
    expect(onStatus.mock.calls).toEqual([
      ["SUBSCRIBED"],
      ["CLOSED"],
      ["SUBSCRIBED"],
    ]);
    // The closed channel is already gone from the client. Removing it again
    // would also drop its replacement, which has the same topic.
    unsubscribe();
    expect(fake.removeChannel.mock.calls).toEqual([[fake.channels[1]]]);
  });

  it("ignores later statuses from a closed channel", async () => {
    const { fake, onStatus } = await subscribe();
    fake.emitStatus("CLOSED", 0);
    fake.emitStatus("CHANNEL_ERROR", 0);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(fake.createChannel).toHaveBeenCalledTimes(2);
    expect(onStatus.mock.calls).toEqual([["CLOSED"]]);
  });

  it("waits longer after each failure, up to 30 seconds", async () => {
    const { fake } = await subscribe();

    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      const created = fake.channels.length;
      fake.emitStatus("CLOSED");
      await vi.advanceTimersByTimeAsync(delay - 100);
      expect(fake.channels).toHaveLength(created);
      await vi.advanceTimersByTimeAsync(200);
      expect(fake.channels).toHaveLength(created + 1);
    }
  });

  it("starts from the shortest delay again once subscribed", async () => {
    const { fake } = await subscribe();
    fake.emitStatus("CLOSED");
    await vi.advanceTimersByTimeAsync(1_100);
    fake.emitStatus("SUBSCRIBED");
    fake.emitStatus("CLOSED");

    await vi.advanceTimersByTimeAsync(1_100);

    expect(fake.channels).toHaveLength(3);
  });

  it("does not retry after unsubscribe", async () => {
    const { fake, unsubscribe } = await subscribe();
    fake.emitStatus("CLOSED");
    unsubscribe();

    await vi.advanceTimersByTimeAsync(60_000);

    expect(fake.createChannel).toHaveBeenCalledTimes(1);
  });

  it("leaves errors and timeouts to the library's own retry", async () => {
    const { fake } = await subscribe();
    fake.emitStatus("CHANNEL_ERROR");
    fake.emitStatus("TIMED_OUT");

    await vi.advanceTimersByTimeAsync(60_000);

    expect(fake.createChannel).toHaveBeenCalledTimes(1);
  });
});
