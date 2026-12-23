import type { SupabaseClient } from "@supabase/supabase-js";
import { latestActivities } from "@/lib/activity/queries";
import { sortCards, sortColumns } from "@/lib/realtime/reconcile";
import type {
  ActivityLogRow,
  BoardRow,
  CardBadges,
  CardRow,
  ChecklistItemRow,
  ColumnRow,
  MemberListItem,
  WorkspaceRow,
} from "@/types";

export type BoardData = {
  board: Pick<BoardRow, "id" | "title" | "workspace_id">;
  workspace: Pick<WorkspaceRow, "id" | "name">;
  columns: ColumnRow[];
  cards: CardRow[];
  badgesByCard: Record<string, CardBadges>;
  members: MemberListItem[];
  activities: ActivityLogRow[];
};

type NestedCard = CardRow & {
  checklist_items: Pick<ChecklistItemRow, "is_complete">[];
  comments: { count: number }[];
};

type NestedBoard = BoardData["board"] & {
  workspaces: BoardData["workspace"] | null;
  columns: (ColumnRow & {
    card_total: { count: number }[];
    cards: NestedCard[];
  })[];
};

const CARD_FIELDS = "*, checklist_items(is_complete), comments(count)";

// A failed query must not pass for an empty result, so it throws and reaches
// the nearest error page.
export function unwrap<T>(result: {
  data: T;
  error: { message: string } | null;
}): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

// Postgres rejects an id that is not a uuid before looking for the row, which
// for the caller is the same as the row not existing.
export function isMalformedId(error: { code?: string } | null): boolean {
  return error?.code === "22P02";
}

// The API caps how many rows a response holds, nested ones included, and cuts
// off the rest without an error. This reads what is left of such a column, in
// the same order as the nested query so that no card is skipped or repeated.
async function remainingCards(
  supabase: SupabaseClient,
  columnId: string,
  loaded: number,
  total: number,
): Promise<NestedCard[]> {
  const rest: NestedCard[] = [];
  while (loaded + rest.length < total) {
    const page = unwrap(
      await supabase
        .from("cards")
        .select(CARD_FIELDS)
        .eq("column_id", columnId)
        .order("position")
        .order("id")
        .range(loaded + rest.length, total - 1),
    ) as unknown as NestedCard[];
    // Cards deleted since the count was taken leave fewer than expected.
    if (page.length === 0) break;
    rest.push(...page);
  }
  return rest;
}

// Null when the board does not exist or the caller may not see it: RLS makes
// the two indistinguishable.
export async function loadBoard(
  supabase: SupabaseClient,
  boardId: string,
): Promise<BoardData | null> {
  // In the select, `cards(...)` has to come before `card_total:cards(count)`.
  // Both embed the same table, and the other way round the order meant for the
  // cards is applied to the count, which fails with a GROUP BY error.
  const [boardResult, activitiesResult] = await Promise.all([
    supabase
      .from("boards")
      .select(
        `id, title, workspace_id, workspaces(id, name), columns(*, cards(${CARD_FIELDS}), card_total:cards(count))`,
      )
      .eq("id", boardId)
      .order("position", { referencedTable: "columns.cards" })
      .order("id", { referencedTable: "columns.cards" })
      .maybeSingle(),
    latestActivities(supabase, boardId),
  ]);

  if (isMalformedId(boardResult.error)) return null;
  const nested = unwrap(boardResult) as unknown as NestedBoard | null;
  if (!nested?.workspaces) return null;

  const { workspaces: workspace, columns: nestedColumns, ...board } = nested;

  const columns: ColumnRow[] = [];
  const cards: CardRow[] = [];
  const badgesByCard: Record<string, CardBadges> = {};
  const [completeColumns, membersResult] = await Promise.all([
    Promise.all(
      nestedColumns.map(async ({ card_total, cards: first, ...column }) => ({
        column,
        nestedCards: first.concat(
          await remainingCards(
            supabase,
            column.id,
            first.length,
            card_total[0]?.count ?? 0,
          ),
        ),
      })),
    ),
    supabase.rpc("get_workspace_member_emails", { ws_id: board.workspace_id }),
  ]);
  for (const { column, nestedCards } of completeColumns) {
    columns.push(column);
    for (const { checklist_items, comments, ...card } of nestedCards) {
      cards.push(card);
      badgesByCard[card.id] = {
        checklistDone: checklist_items.filter((item) => item.is_complete)
          .length,
        checklistTotal: checklist_items.length,
        commentCount: comments[0]?.count ?? 0,
      };
    }
  }

  const members = unwrap(membersResult) as MemberListItem[];

  return {
    board,
    workspace,
    columns: sortColumns(columns),
    cards: sortCards(cards),
    badgesByCard,
    members,
    activities: unwrap(activitiesResult) as ActivityLogRow[],
  };
}
