import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logActivity } from "@/lib/activity/log";
import { moveCard, respaceCards } from "@/lib/cards/actions";
import { reorderColumn, respaceColumns } from "@/lib/columns/actions";

import {
  alterTable,
  connect,
  holdOpen,
  inRolledBackTransaction,
  statementFor,
  type Call,
} from "./session";

// Moves and re-spacings of the same list by different people, at the same time.
// The server actions run for real, except for what needs a Next.js request.

// Waiting for another transaction can take longer than the default 5 seconds.
vi.setConfig({ testTimeout: 20_000 });

const caller = vi.hoisted(() => ({ client: null as unknown, id: "" }));
vi.mock("@/lib/auth/action-context", () => ({
  getActionContext: async () => ({
    ok: true,
    supabase: caller.client,
    user: { id: caller.id },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity/log", () => ({ logActivity: vi.fn() }));

const password = "correct-horse-battery-staple";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

type Person = { id: string; token: string; client: SupabaseClient };

let service: SupabaseClient;
let member: Person;
let teammate: Person;
let outsider: Person;
let workspaceId: string;
let boardId: string;
let columnId: string;

function clientFor(token: string, fetch = globalThis.fetch) {
  return createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` }, fetch },
  });
}

// A client whose first write starts `before`. All its writes wait for that to
// finish, so `before` happens between what the client read and what it writes.
function clientWritingAfter(person: Person, before: () => Promise<unknown>) {
  let done: Promise<unknown> | undefined;
  return clientFor(person.token, async (input, init) => {
    if (String(input).includes("/rpc/")) await (done ??= before());
    return fetch(input, init);
  });
}

// Actions ask for their client before anything else, so two can overlap.
function as<T>(client: SupabaseClient, action: () => Promise<T>): Promise<T> {
  caller.client = client;
  return action();
}

async function createPerson(name: string): Promise<Person> {
  const email = `int-moves-${name}-${Date.now()}@example.com`;
  const { data, error } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  const signedIn = await createClient(url, anonKey).auth.signInWithPassword({
    email,
    password,
  });
  if (signedIn.error) throw signedIn.error;
  const token = signedIn.data.session.access_token;
  return { id: data.user.id, token, client: clientFor(token) };
}

async function insert(table: string, values: Record<string, unknown>) {
  const { data, error } = await service
    .from(table)
    .insert(values)
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

beforeAll(async () => {
  connect();
  service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  member = await createPerson("member");
  teammate = await createPerson("teammate");
  outsider = await createPerson("outsider");
  workspaceId = await insert("workspaces", {
    name: "Int Moves",
    owner_id: member.id,
  });
  const { error } = await service.from("workspace_members").insert([
    { workspace_id: workspaceId, user_id: member.id },
    { workspace_id: workspaceId, user_id: teammate.id },
  ]);
  if (error) throw error;
});

afterAll(async () => {
  await service.from("workspaces").delete().eq("id", workspaceId);
  for (const { id } of [member, teammate, outsider]) {
    await service.auth.admin.deleteUser(id);
  }
});

// Every test gets a board of its own with one column for cards.
beforeEach(async () => {
  boardId = await insert("boards", {
    workspace_id: workspaceId,
    title: "Moves",
    position: 0,
  });
  columnId = await insert("columns", {
    board_id: boardId,
    title: "List",
    position: 0,
  });
});

type ActionResult = {
  error?: string;
  rows?: { title: string; position: number }[];
};

// Cards in a column and columns on a board follow the same rules.
const kinds = [
  {
    table: "cards",
    parent: "column_id",
    newList: () =>
      insert("columns", { board_id: boardId, title: "New", position: 1 }),
    saveMove: async (
      id: string,
      listId: string,
      afterId: string | null,
      beforeId: string | null,
    ): Promise<ActionResult> => {
      const place = { columnId: listId, afterId, beforeId };
      const { error, cards } = await moveCard(id, place);
      return { error, rows: cards };
    },
    saveRespacing: async (listId: string): Promise<ActionResult> => {
      const { error, cards } = await respaceCards(listId);
      return { error, rows: cards };
    },
    move: (
      moved_id: string,
      target_column_id: string,
      after_id: string | null,
      before_id: string | null,
    ) => ({
      name: "move_card",
      args: { moved_id, target_column_id, after_id, before_id },
    }),
    respace: (target_column_id: string) => ({
      name: "respace_cards",
      args: { target_column_id },
    }),
    notFound: "Card not found.",
    moveDenied: "Target column not found.",
    respaceDenied: "Column not found.",
  },
  {
    table: "columns",
    parent: "board_id",
    newList: () =>
      insert("boards", { workspace_id: workspaceId, title: "B", position: 1 }),
    saveMove: async (
      id: string,
      _listId: string,
      afterId: string | null,
      beforeId: string | null,
    ): Promise<ActionResult> => {
      const { error, columns } = await reorderColumn(id, { afterId, beforeId });
      return { error, rows: columns };
    },
    saveRespacing: async (listId: string): Promise<ActionResult> => {
      const { error, columns } = await respaceColumns(listId);
      return { error, rows: columns };
    },
    move: (
      moved_id: string,
      _listId: string,
      after_id: string | null,
      before_id: string | null,
    ) => ({ name: "move_column", args: { moved_id, after_id, before_id } }),
    respace: (target_board_id: string) => ({
      name: "respace_columns",
      args: { target_board_id },
    }),
    notFound: "Column not found.",
    moveDenied: "Column not found.",
    respaceDenied: "Board not found.",
  },
];

type Kind = (typeof kinds)[number];
type Row = {
  id: string;
  column_id?: string;
  title: string;
  position: number;
  updated_at: string;
};
type Saved = { data: Row[] | null; error: { message: string } | null };

function send(client: SupabaseClient, { name, args }: Call): Promise<Saved> {
  return Promise.resolve(client.rpc(name, args));
}

// The rows of a list, in the order the board shows them.
async function rowsOf({ table, parent }: Kind, listId: string) {
  const { data, error } = await service
    .from(table)
    .select("*")
    .eq(parent, listId)
    .order("position")
    .order("id");
  if (error) throw error;
  return data as Row[];
}

async function titlesOf(kind: Kind, listId: string) {
  return (await rowsOf(kind, listId)).map((row) => row.title).join(" ");
}

// Creates one row for each title and returns their ids by title.
async function fill(
  { table, parent }: Kind,
  listId: string,
  positions: Record<string, number>,
) {
  const ids: Record<string, string> = {};
  for (const [title, position] of Object.entries(positions)) {
    ids[title] = await insert(table, { [parent]: listId, title, position });
  }
  return ids;
}

describe.each(kinds)("$table: saved by the server actions", (kind) => {
  const { saveMove, saveRespacing } = kind;
  let listId: string;
  let ids: Record<string, string>;

  beforeEach(async () => {
    listId = await kind.newList();
    ids = await fill(kind, listId, { A: 5, B: 5.00001, C: 9, D: 20 });
  });

  it("keep a move made while a re-spacing is being saved", async () => {
    const move = vi.fn(() =>
      as(teammate.client, () => saveMove(ids.A!, listId, ids.D!, null)),
    );
    const client = clientWritingAfter(member, move);

    const result = await as(client, () => saveRespacing(listId));

    expect(result.error).toBeUndefined();
    expect(move).toHaveBeenCalledOnce();
    expect((await move.mock.results[0]!.value).error).toBeUndefined();
    expect(await titlesOf(kind, listId)).toBe("B C D A");
  });

  it("place a move saved after a re-spacing it did not know of", async () => {
    const client = clientWritingAfter(teammate, () =>
      as(member.client, () => saveRespacing(listId)),
    );

    const result = await as(client, () =>
      saveMove(ids.D!, listId, ids.B!, ids.C!),
    );

    expect(result.error).toBeUndefined();
    expect(await titlesOf(kind, listId)).toBe("A B D C");
  });

  it("return every row a move wrote", async () => {
    const saved = async (after: string, before: string) => {
      const { rows } = await as(member.client, () =>
        saveMove(ids.D!, listId, ids[after]!, ids[before]!),
      );
      return rows!
        .map(({ title, position }) => `${title}${position}`)
        .sort()
        .join(" ");
    };
    expect(await saved("B", "C")).toMatch(/^D7\.\d+$/);

    await service
      .from(kind.table)
      .update({ position: 5 })
      .eq(kind.parent, listId);
    const [first, second] = await rowsOf(kind, listId).then((rows) =>
      rows.filter((row) => row.title !== "D"),
    );
    expect((await saved(first!.title, second!.title)).split(" ")).toHaveLength(
      4,
    );
  });

  it("return the error of a move or re-spacing that is refused", async () => {
    const before = await rowsOf(kind, listId);
    const move = await as(outsider.client, () =>
      saveMove(ids.A!, listId, ids.D!, null),
    );
    const respacing = await as(outsider.client, () => saveRespacing(listId));

    expect(move).toEqual({ error: kind.notFound, rows: undefined });
    expect(respacing).toEqual({ error: kind.respaceDenied, rows: undefined });
    expect(await rowsOf(kind, listId)).toEqual(before);
  });
});

describe("the activity log", () => {
  it("records a move to another column, but not within one", async () => {
    vi.mocked(logActivity).mockClear();
    caller.id = member.id;
    const cards = kinds[0]!;
    const other = await cards.newList();
    const ids = await fill(cards, columnId, { A: 0, B: 1 });
    const move = (to: string, afterId: string | null) =>
      as(member.client, () =>
        moveCard(ids.A!, { columnId: to, afterId, beforeId: null }),
      );

    expect((await move(columnId, ids.B!)).error).toBeUndefined();
    expect(logActivity).not.toHaveBeenCalled();

    expect((await move(other, null)).error).toBeUndefined();
    expect(logActivity).toHaveBeenCalledExactlyOnceWith(member.client, {
      boardId,
      action: "card_moved",
      metadata: { cardTitle: "A", fromColumn: "List", toColumn: "New" },
      actorId: member.id,
    });
  });
});

describe.each(kinds)("$table: saved by the database functions", (kind) => {
  let listId: string;
  let ids: Record<string, string>;

  // A move between two others, given by title. Null is an end of the list.
  function moving(title: string, after: string | null, before: string | null) {
    const idOf = (name: string | null) => (name === null ? null : ids[name]!);
    return kind.move(ids[title]!, listId, idOf(after), idOf(before));
  }

  const respacing = () => kind.respace(listId);
  const titles = () => titlesOf(kind, listId);

  async function positions() {
    return (await rowsOf(kind, listId)).map((row) => row.position);
  }

  async function startWith(start: Record<string, number>) {
    listId = await kind.newList();
    ids = await fill(kind, listId, start);
  }

  beforeEach(() => startWith({ A: 5, B: 5.00001, C: 9, D: 20 }));

  describe("moving", () => {
    it.each([
      ["between two others", "D", "B", "C", "A B D C"],
      ["to the start", "D", null, "A", "D A B C"],
      ["to the end", "A", "D", null, "B C D A"],
      ["past the next one", "A", "B", "C", "B A C D"],
      ["where it already is", "B", "A", "C", "A B C D"],
    ])("puts it %s", async (_place, title, after, before, order) => {
      const { error } = await send(member.client, moving(title, after, before));

      expect(error).toBeNull();
      expect(await titles()).toBe(order);
    });

    it("writes and returns only the moved row when there is room", async () => {
      const before = await rowsOf(kind, listId);

      const { data } = await send(member.client, moving("D", "B", "C"));

      const after = await rowsOf(kind, listId);
      const others = (rows: Row[]) => rows.filter((row) => row.title !== "D");
      const moved = (rows: Row[]) => rows.find((row) => row.title === "D")!;
      expect(others(after)).toEqual(others(before));
      expect(data).toEqual([moved(after)]);
      expect(Date.parse(moved(after).updated_at)).toBeGreaterThan(
        Date.parse(moved(before).updated_at),
      );
    });

    it.each([
      ["equal", { A: 1, B: 1, C: 1 }],
      ["too close to divide", { A: 0, B: 1, C: 1 + Number.EPSILON }],
      ["too small to divide", { A: -1, B: 0, C: Number.MIN_VALUE }],
      ["too large to add up", { A: 0, B: 1e308, C: 1.5e308 }],
    ])("makes room between positions that are %s", async (_case, start) => {
      await startWith(start);
      // Equal positions are ordered by id, so the order has to be read.
      const [first, second, third] = await rowsOf(kind, listId);

      const { data, error } = await send(
        member.client,
        moving(first!.title, second!.title, third!.title),
      );

      expect(error).toBeNull();
      const saved = await rowsOf(kind, listId);
      expect(saved.map((row) => row.id)).toEqual([
        second!.id,
        first!.id,
        third!.id,
      ]);
      expect(new Set(saved.map((row) => row.position)).size).toBe(3);
      expect(data).toHaveLength(3);
      expect(data).toEqual(expect.arrayContaining(saved));
    });

    it("makes room after a position too large to add one to", async () => {
      await startWith({ A: 0, B: 1e17 });

      await send(member.client, moving("A", "B", null));

      expect(await titles()).toBe("B A");
      expect(new Set(await positions()).size).toBe(2);
    });

    it.each([
      ["the one before is deleted", ["B"], "D", "B", "C", "A D C"],
      ["the one after is deleted", ["C"], "D", "A", "C", "A D B"],
      ["both are deleted", ["A", "B"], "C", "A", "B", "D C"],
      [
        "it goes first and the first is deleted",
        ["A"],
        "D",
        null,
        "A",
        "D B C",
      ],
      ["it goes last and the last is deleted", ["D"], "A", "D", null, "B C A"],
    ])(
      "has a place when %s",
      async (_case, gone, title, after, before, order) => {
        const { error: deleteError } = await service
          .from(kind.table)
          .delete()
          .in(
            "id",
            gone.map((name) => ids[name]!),
          );
        expect(deleteError).toBeNull();

        const { error } = await send(
          member.client,
          moving(title, after, before),
        );

        expect(error).toBeNull();
        expect(await titles()).toBe(order);
      },
    );

    it("follows the one before when the two are no longer side by side", async () => {
      await send(teammate.client, moving("B", "D", null));

      await send(member.client, moving("A", "B", "C"));

      expect(await titles()).toBe("C D B A");
    });

    it("reports a row that is gone", async () => {
      await service.from(kind.table).delete().eq("id", ids.A!);

      const { error } = await send(member.client, moving("A", "B", "C"));

      expect(error?.message).toBe(kind.notFound);
    });
  });

  describe("re-spacing", () => {
    it("spaces the list evenly, keeps the order and returns every row", async () => {
      const before = await rowsOf(kind, listId);

      const { data, error } = await send(member.client, respacing());

      expect(error).toBeNull();
      const after = await rowsOf(kind, listId);
      expect(after.map((row) => [row.title, row.position])).toEqual([
        ["A", 0],
        ["B", 1],
        ["C", 2],
        ["D", 3],
      ]);
      expect(data).toEqual(after);
      after.forEach((row, index) =>
        expect(Date.parse(row.updated_at)).toBeGreaterThan(
          Date.parse(before[index]!.updated_at),
        ),
      );
    });

    it("breaks ties by id", async () => {
      await startWith({ A: 1, B: 1, C: 1, D: 1, E: 0 });

      await send(member.client, respacing());

      const { E, ...tied } = ids;
      expect((await rowsOf(kind, listId)).map((row) => row.id)).toEqual([
        E,
        ...Object.values(tied).sort(),
      ]);
      expect(await positions()).toEqual([0, 1, 2, 3, 4]);
    });

    it("saves none of the positions when one can't be saved", async () => {
      const before = await rowsOf(kind, listId);

      // The last row refuses its new position.
      await alterTable(
        `alter table ${kind.table} add constraint refused
           check (id <> '${ids.D}' or position <> 3) not valid`,
      );
      try {
        const { error } = await send(member.client, respacing());
        expect(error?.message).toContain("refused");
      } finally {
        await alterTable(`alter table ${kind.table} drop constraint refused`);
      }

      expect(await rowsOf(kind, listId)).toEqual(before);
    });

    it("writes nothing when the list is already evenly spaced", async () => {
      await send(member.client, respacing());
      const before = await rowsOf(kind, listId);

      const { data } = await send(teammate.client, respacing());

      expect(data).toEqual(before);
      expect(await rowsOf(kind, listId)).toEqual(before);
    });
  });

  // The first one is held open until the database reports that the second waits
  // for it, so the two overlap on every run.
  describe("at the same time", () => {
    it("keeps a move that starts during a re-spacing", async () => {
      const first = await holdOpen(member, respacing());
      const second = send(teammate.client, moving("D", "B", "C"));
      await first.commitOnceBlocking();

      expect((await second).error).toBeNull();
      expect(await titles()).toBe("A B D C");
    });

    it("keeps a move that is being saved when a re-spacing starts", async () => {
      const first = await holdOpen(teammate, moving("A", "D", null));
      const second = send(member.client, respacing());
      await first.commitOnceBlocking();

      expect((await second).error).toBeNull();
      expect(await titles()).toBe("B C D A");
      expect(await positions()).toEqual([0, 1, 2, 3]);
    });

    it("keeps two moves into the same gap", async () => {
      const first = await holdOpen(teammate, moving("D", "B", "C"));
      const second = send(member.client, moving("A", "B", "C"));
      await first.commitOnceBlocking();

      expect((await second).error).toBeNull();
      expect(await titles()).toBe("B A D C");
      expect(new Set(await positions()).size).toBe(4);
    });

    // The app that is live now saves a move with a plain update.
    it.each([
      ["re-spacing", respacing, "A C D B"],
      ["move", () => moving("A", "B", null), "C D B A"],
    ])(
      "keeps a plain update that is being saved when a %s starts",
      async (_name, act, order) => {
        const first = await holdOpen(
          teammate,
          `update ${kind.table} set position = 30 where id = '${ids.B}'`,
        );
        const second = send(member.client, act());
        await first.commitOnceBlocking();

        expect((await second).error).toBeNull();
        expect(await titles()).toBe(order);
      },
    );
  });

  describe("access", () => {
    let before: Row[];
    beforeEach(async () => {
      before = await rowsOf(kind, listId);
    });
    afterEach(async () => {
      expect(await rowsOf(kind, listId)).toEqual(before);
    });

    it("is denied to someone outside the board", async () => {
      const moved = await send(outsider.client, moving("A", "D", null));
      const respaced = await send(outsider.client, respacing());

      expect(moved.error?.message).toBe(kind.moveDenied);
      expect(respaced.error?.message).toBe(kind.respaceDenied);
    });

    it("is denied to someone who isn't signed in", async () => {
      const anonymous = createClient(url, anonKey);
      const denied = /permission denied for function/;

      const moved = await send(anonymous, moving("A", "D", null));
      const respaced = await send(anonymous, respacing());

      expect(moved.error?.message).toMatch(denied);
      expect(respaced.error?.message).toMatch(denied);
    });

    // MiniBoard has no viewer role yet. This gives the outsider what one would
    // have, for one transaction: every row can be read and none changed.
    it.each([
      ["move", () => moving("A", "D", null), kind.moveDenied],
      ["re-space", respacing, kind.respaceDenied],
    ])(
      "doesn't let someone who can only view %s",
      async (_name, act, denied) => {
        await expect(
          inRolledBackTransaction(outsider, [
            ...["cards", "columns", "boards"].map(
              (table) =>
                `create policy viewer on ${table} for select
                 using (auth.uid() = '${outsider.id}')`,
            ),
            "set local role authenticated",
            // Fails here if the viewer can't read the row after all.
            `select 1 / count(*) from ${kind.table} where id = '${ids.A}'`,
            statementFor(act()),
          ]),
        ).rejects.toThrow(denied);
      },
    );
  });
});

describe("cards: moved between columns by the database functions", () => {
  const cards = kinds[0]!;
  let otherId: string;
  let ids: Record<string, string>;

  beforeEach(async () => {
    otherId = await insert("columns", {
      board_id: boardId,
      title: "Other",
      position: 1,
    });
    ids = {
      ...(await fill(cards, columnId, { A: 5, B: 5.00001, C: 9 })),
      ...(await fill(cards, otherId, { X: 40, Y: 41 })),
    };
  });

  const moveBOut = () => cards.move(ids.B!, otherId, ids.X!, ids.Y!);

  it("puts the card between its new neighbours", async () => {
    const { data, error } = await send(teammate.client, moveBOut());

    expect(error).toBeNull();
    expect(data).toMatchObject([{ id: ids.B, column_id: otherId }]);
    expect(await titlesOf(cards, columnId)).toBe("A C");
    expect(await titlesOf(cards, otherId)).toBe("X B Y");
  });

  it("puts the card in an empty column", async () => {
    const emptyId = await insert("columns", {
      board_id: boardId,
      title: "Empty",
      position: 2,
    });

    const { error } = await send(
      teammate.client,
      cards.move(ids.B!, emptyId, null, null),
    );

    expect(error).toBeNull();
    expect(await titlesOf(cards, emptyId)).toBe("B");
  });

  it("gives two cards moved into an empty column at once different positions", async () => {
    const emptyId = await cards.newList();
    const first = await holdOpen(
      member,
      cards.move(ids.A!, emptyId, null, null),
    );
    const second = send(
      teammate.client,
      cards.move(ids.B!, emptyId, null, null),
    );
    await first.commitOnceBlocking();

    expect((await second).error).toBeNull();
    const rows = await rowsOf(cards, emptyId);
    expect(rows.map((row) => [row.title, row.position])).toEqual([
      ["A", 0],
      ["B", 1],
    ]);
  });

  it("makes room for the card when its new neighbours have none", async () => {
    const { X, Y } = await fill(cards, otherId, { X: 50, Y: 50 });
    const [upper, lower] = [X!, Y!].sort();

    await send(teammate.client, cards.move(ids.B!, otherId, upper!, lower!));

    const order = (await rowsOf(cards, otherId)).map((row) => row.id);
    expect(order).toEqual([ids.X, ids.Y, upper, ids.B, lower]);
  });

  it("has a place when a neighbour has moved to another column", async () => {
    await send(member.client, cards.move(ids.X!, columnId, ids.C!, null));

    const { error } = await send(teammate.client, moveBOut());

    expect(error).toBeNull();
    expect(await titlesOf(cards, otherId)).toBe("B Y");
  });

  it("keeps a move out of a column that starts during its re-spacing", async () => {
    const first = await holdOpen(member, cards.respace(columnId));
    const second = send(teammate.client, moveBOut());
    await first.commitOnceBlocking();

    expect((await second).error).toBeNull();
    expect(await titlesOf(cards, columnId)).toBe("A C");
    expect(await titlesOf(cards, otherId)).toBe("X B Y");
  });

  it("keeps a move out of a column that is being saved when its re-spacing starts", async () => {
    const first = await holdOpen(teammate, moveBOut());
    const second = send(member.client, cards.respace(columnId));
    await first.commitOnceBlocking();

    expect((await second).error).toBeNull();
    expect(await titlesOf(cards, otherId)).toBe("X B Y");
    const left = await rowsOf(cards, columnId);
    expect(left.map((row) => [row.title, row.position])).toEqual([
      ["A", 0],
      ["C", 1],
    ]);
  });

  it("keeps a plain update that moves a card out of a column during its re-spacing", async () => {
    const first = await holdOpen(
      teammate,
      `update cards set column_id = '${otherId}', position = 40.5
         where id = '${ids.B}'`,
    );
    const second = send(member.client, cards.respace(columnId));
    await first.commitOnceBlocking();

    expect((await second).error).toBeNull();
    expect(await titlesOf(cards, columnId)).toBe("A C");
    expect(await titlesOf(cards, otherId)).toBe("X B Y");
  });

  it("keeps both moves when two cards change places between columns", async () => {
    const first = await holdOpen(
      member,
      cards.move(ids.A!, otherId, ids.X!, ids.Y!),
    );
    const second = send(
      teammate.client,
      cards.move(ids.X!, columnId, null, ids.B!),
    );
    await first.commitOnceBlocking();

    expect((await second).error).toBeNull();
    expect(await titlesOf(cards, columnId)).toBe("X B C");
    expect(await titlesOf(cards, otherId)).toBe("A Y");
  });

  it("refuses to move a card to another board", async () => {
    const anotherBoardId = await insert("boards", {
      workspace_id: workspaceId,
      title: "Another board",
      position: 1,
    });
    const foreignId = await insert("columns", {
      board_id: anotherBoardId,
      title: "List",
      position: 0,
    });

    const { error } = await send(
      teammate.client,
      cards.move(ids.B!, foreignId, null, null),
    );

    expect(error?.message).toBe("Cannot move a card across boards.");
    expect(await titlesOf(cards, columnId)).toBe("A B C");
    expect(await titlesOf(cards, foreignId)).toBe("");
  });
});
