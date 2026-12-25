import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { fetchRetryingFreshToken } from "@/lib/supabase/fetch";

const URL = "http://localhost/rest/v1/cards";

const tooEarly = () =>
  Response.json(
    { code: "PGRST303", message: "JWT issued at future", details: null },
    { status: 401 },
  );

// Answers each request with the next response, and records what was sent.
function serve(...responses: Response[]) {
  const sent: { url: string; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      sent.push({ url: request.url, body: await request.text() });
      return responses.shift()!;
    },
  );
  return sent;
}

async function settled<T>(promise: Promise<T>) {
  await vi.runAllTimersAsync();
  return promise;
}

describe("fetchRetryingFreshToken", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends the same request once more after a second", async () => {
    const sent = serve(tooEarly(), Response.json([{ id: "a" }]));
    const init = { method: "POST", body: JSON.stringify({ title: "A" }) };
    const pending = fetchRetryingFreshToken(URL, init);
    await vi.advanceTimersByTimeAsync(900);
    expect(sent).toHaveLength(1);

    const response = await settled(pending);
    expect(await response.json()).toEqual([{ id: "a" }]);
    expect(sent).toEqual([
      { url: URL, body: init.body },
      { url: URL, body: init.body },
    ]);
  });

  // Next.js answers a repeated GET in one render from memory, unless the request
  // carries a signal.
  it("asks for a new answer while a page renders", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal("fetch", async (_input: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      return signals.length === 1 ? tooEarly() : Response.json([]);
    });
    await settled(fetchRetryingFreshToken(URL, { method: "GET" }));
    expect(signals).toEqual([undefined, expect.any(AbortSignal)]);
  });

  it("sends a Request object with a body twice", async () => {
    const sent = serve(tooEarly(), new Response("ok"));
    const request = new Request(URL, { method: "POST", body: "text" });
    const response = await settled(fetchRetryingFreshToken(request));
    expect(response.status).toBe(200);
    expect(sent.map(({ body }) => body)).toEqual(["text", "text"]);
  });

  it("returns a second failure, still readable", async () => {
    const sent = serve(tooEarly(), tooEarly());
    const response = await settled(fetchRetryingFreshToken(URL));
    expect(sent).toHaveLength(2);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "PGRST303" });
  });

  it.each([
    ["an expired token", { code: "PGRST303", message: "JWT expired" }, 401],
    [
      "another code",
      { code: "PGRST301", message: "JWT issued at future" },
      401,
    ],
    [
      "another status",
      { code: "PGRST303", message: "JWT issued at future" },
      403,
    ],
    [
      "a server error",
      { code: "PGRST303", message: "JWT issued at future" },
      500,
    ],
  ])("does not repeat %s", async (_case, body, status) => {
    const sent = serve(Response.json(body, { status }));
    const response = await settled(fetchRetryingFreshToken(URL));
    expect(sent).toHaveLength(1);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(body);
  });

  it("does not repeat a 401 that is not JSON", async () => {
    const sent = serve(new Response("Unauthorized", { status: 401 }));
    const response = await settled(fetchRetryingFreshToken(URL));
    expect(sent).toHaveLength(1);
    expect(await response.text()).toBe("Unauthorized");
  });

  it("saves a row through a client that uses it", async () => {
    const sent = serve(tooEarly(), new Response(null, { status: 201 }));
    const supabase = createClient("http://localhost", "key", {
      global: { fetch: fetchRetryingFreshToken },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await settled(
      Promise.resolve(supabase.from("cards").insert({ title: "A" })),
    );
    expect(error).toBeNull();
    expect(sent.map(({ body }) => body)).toEqual([
      '{"title":"A"}',
      '{"title":"A"}',
    ]);
  });
});
