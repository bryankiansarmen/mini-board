import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBoard } from "@/lib/boards/queries";

// The board is read through user-scoped clients, so RLS decides what each
// caller sees. The service client only seeds data.

const password = "correct-horse-battery-staple";
const stamp = Date.now();

let service: SupabaseClient;
let memberClient: SupabaseClient;
let outsiderClient: SupabaseClient;
const userIds: string[] = [];
let workspaceId: string;
let boardId: string;
let bigBoardId: string;

function anonClient(
  url = process.env.NEXT_PUBLIC_SUPABASE_URL!,
  accessToken?: string,
) {
  return createSupabaseClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: accessToken
      ? { headers: { Authorization: `Bearer ${accessToken}` } }
      : {},
  });
}

async function createUser(email: string) {
  const { data, error } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(`failed to create user ${email}: ${error?.message}`);
  }
  userIds.push(data.user.id);

  const { data: session, error: signInError } =
    await anonClient().auth.signInWithPassword({ email, password });
  if (signInError || !session.session) {
    throw new Error(`failed to sign in ${email}: ${signInError?.message}`);
  }
  return {
    id: data.user.id,
    client: anonClient(undefined, session.session.access_token),
  };
}

async function insert(table: string, rows: object | object[]) {
  const { data, error } = await service.from(table).insert(rows).select("*");
  if (error) throw new Error(`failed to seed ${table}: ${error.message}`);
  return data;
}

beforeAll(async () => {
  service = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const member = await createUser(`int-query-member-${stamp}@example.com`);
  const outsider = await createUser(`int-query-outsider-${stamp}@example.com`);
  memberClient = member.client;
  outsiderClient = outsider.client;

  const [workspace] = await insert("workspaces", {
    name: `Int Query WS ${stamp}`,
    owner_id: member.id,
  });
  workspaceId = workspace.id;
  await insert("workspace_members", {
    workspace_id: workspaceId,
    user_id: member.id,
    role: "member",
  });

  const [board, bigBoard] = await insert("boards", [
    { workspace_id: workspaceId, title: "Query Board", position: 0 },
    { workspace_id: workspaceId, title: "Big Board", position: 1 },
  ]);
  boardId = board.id;
  bigBoardId = bigBoard.id;

  // Inserted out of order, so that only sorting can produce the expected order.
  const columns = await insert("columns", [
    { board_id: boardId, title: "Second", position: 2 },
    { board_id: boardId, title: "First", position: 1 },
  ]);
  const first = columns.find((column) => column.title === "First")!;
  const cards = await insert("cards", [
    { column_id: first.id, title: "Later", position: 2 },
    { column_id: first.id, title: "Sooner", position: 1 },
  ]);
  const sooner = cards.find((card) => card.title === "Sooner")!;

  await insert("checklist_items", [
    { card_id: sooner.id, content: "a", is_complete: true, position: 0 },
    { card_id: sooner.id, content: "b", is_complete: false, position: 1 },
    { card_id: sooner.id, content: "c", is_complete: false, position: 2 },
  ]);
  await insert("comments", [
    { card_id: sooner.id, author_id: member.id, body: "one" },
    { card_id: sooner.id, author_id: member.id, body: "two" },
  ]);
  await insert("activity_log", [
    {
      board_id: boardId,
      actor_id: member.id,
      action: "column_created",
      metadata: { columnTitle: "First" },
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      board_id: boardId,
      actor_id: member.id,
      action: "column_created",
      metadata: { columnTitle: "Second" },
      created_at: "2026-01-02T00:00:00Z",
    },
  ]);
}, 60_000);

afterAll(async () => {
  if (service && workspaceId) {
    await service.from("workspaces").delete().eq("id", workspaceId);
  }
  for (const id of userIds) {
    await service.auth.admin.deleteUser(id);
  }
}, 60_000);

describe("loadBoard", () => {
  it("gives a member the board in position order with badge counts", async () => {
    const data = await loadBoard(memberClient, boardId);
    expect(data).not.toBeNull();

    expect(data!.board).toEqual({
      id: boardId,
      title: "Query Board",
      workspace_id: workspaceId,
    });
    expect(data!.workspace).toEqual({
      id: workspaceId,
      name: `Int Query WS ${stamp}`,
    });
    expect(data!.columns.map((column) => column.title)).toEqual([
      "First",
      "Second",
    ]);
    expect(data!.cards.map((card) => card.title)).toEqual(["Sooner", "Later"]);
    expect(data!.columns[0]).not.toHaveProperty("cards");
    expect(data!.cards[0]).not.toHaveProperty("checklist_items");
    expect(data!.cards[0]).not.toHaveProperty("comments");

    const [sooner, later] = data!.cards;
    expect(data!.badgesByCard).toEqual({
      [sooner.id]: { checklistDone: 1, checklistTotal: 3, commentCount: 2 },
      [later.id]: { checklistDone: 0, checklistTotal: 0, commentCount: 0 },
    });
    expect(data!.members.map((member) => member.user_id)).toEqual([userIds[0]]);
    expect(data!.activities.map((a) => a.metadata.columnTitle)).toEqual([
      "Second",
      "First",
    ]);
  });

  it("returns null for an outsider, a missing board and a malformed id", async () => {
    await expect(loadBoard(outsiderClient, boardId)).resolves.toBeNull();
    await expect(
      loadBoard(memberClient, "00000000-0000-0000-0000-000000000000"),
    ).resolves.toBeNull();
    await expect(loadBoard(memberClient, "not-a-uuid")).resolves.toBeNull();
  });

  it("returns every card of a column larger than one response", async () => {
    const [column] = await insert("columns", {
      board_id: bigBoardId,
      title: "Big",
      position: 0,
    });
    // Positions descend as rows are inserted, so the cards beyond the first
    // response are not simply the last ones written.
    await insert(
      "cards",
      Array.from({ length: 1001 }, (_, index) => ({
        column_id: column.id,
        title: `Card ${1000 - index}`,
        position: 1000 - index,
      })),
    );
    const { data: last } = await service
      .from("cards")
      .select("id")
      .eq("column_id", column.id)
      .eq("position", 1000)
      .single();
    await insert("checklist_items", {
      card_id: last!.id,
      content: "a",
      is_complete: true,
      position: 0,
    });

    const data = await loadBoard(memberClient, bigBoardId);

    expect(data!.cards.map((card) => card.title)).toEqual(
      Array.from({ length: 1001 }, (_, index) => `Card ${index}`),
    );
    expect(Object.keys(data!.badgesByCard)).toHaveLength(1001);
    expect(data!.badgesByCard[last!.id]).toEqual({
      checklistDone: 1,
      checklistTotal: 1,
      commentCount: 0,
    });
  }, 60_000);

  it("rejects when the database cannot be reached", async () => {
    await expect(
      loadBoard(anonClient("http://127.0.0.1:1"), boardId),
    ).rejects.toThrow();
  }, 30_000);
});
