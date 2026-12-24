import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import {
  addCard,
  column,
  controlRealtime,
  failServerActions,
  setupSharedBoard,
} from "./helpers";
import { miniBoardDatabase } from "./database-guard";

// Board queries run on the server, out of reach of request interception, so
// failures are made in the database: a restrictive policy that raises for one
// user on one board. Tests running alongside use other users and boards.

const NOTICE = "Couldn't refresh this board.";
const LOAD_ERROR = "Couldn't load this board.";

test.describe.configure({ timeout: 90_000 });

try {
  process.loadEnvFile(".env.local");
} catch {
  // Variables already set in the environment are enough.
}

// Resolved before any test signs up, so that a run pointed at the wrong stack
// stops without having done anything.
let database: string;

test.beforeAll(() => {
  database = miniBoardDatabase(process.env.NEXT_PUBLIC_SUPABASE_URL, (port) =>
    execFileSync("docker", [
      "ps",
      "--filter",
      `publish=${port}`,
      "--format",
      "{{.Names}}",
    ])
      .toString()
      .split("\n")
      .map((name) => name.trim())
      .filter(Boolean),
  );
});

function sql(statement: string) {
  execFileSync("docker", [
    "exec",
    database,
    "psql",
    "-U",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    statement,
  ]);
}

function boardIdOf(page: Page) {
  return new URL(page.url()).pathname.split("/").pop()!;
}

async function emailOf(page: Page) {
  const signedInAs = page.getByText(/^Signed in as /);
  await page.goto("/workspaces");
  const text = await signedInAs.textContent();
  await page.goBack();
  return text!.replace("Signed in as ", "").trim();
}

// Returns the function that lets the board load again. Safe to call twice.
function breakBoardFor(email: string, boardId: string) {
  const policy = `e2e_fail_${boardId.replaceAll("-", "")}`;
  // Dividing by zero raises. The divisor depends on the row, so the planner
  // cannot evaluate it early for everyone.
  sql(`create policy ${policy} on public.activity_log as restrictive
    for select to authenticated using (
      1 / (case when board_id = '${boardId}'
        and auth.jwt() ->> 'email' = '${email}' then 0 else 1 end) = 1
    )`);
  return () => sql(`drop policy if exists ${policy} on public.activity_log`);
}

async function setup(...args: Parameters<typeof setupSharedBoard>) {
  const shared = await setupSharedBoard(...args);
  const email = await emailOf(shared.member);
  await addCard(shared.owner, "To Do", "Alpha");
  await expect(
    column(shared.member, "To Do").getByText("Alpha", { exact: true }),
  ).toBeVisible();
  return { ...shared, email, boardId: boardIdOf(shared.member) };
}

test("keeps the open board and its draft when a refresh fails", async ({
  browser,
}) => {
  const { owner, member, ownerContext, memberContext, email, boardId } =
    await setup(browser, ["To Do"]);

  const realtime = await controlRealtime(member);
  await member.reload();
  await expect(member.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });

  await member.getByText("Alpha", { exact: true }).click();
  const dialog = member.getByRole("dialog", { name: "Card details" });
  const draft = dialog.getByRole("textbox", { name: "Add comment" });
  await draft.fill("half a thought");

  await realtime.block();
  await addCard(owner, "To Do", "Made Meanwhile");

  const notice = member.getByRole("status").filter({ hasText: NOTICE });
  const restore = breakBoardFor(email, boardId);
  try {
    // Reconnecting makes the board refetch what it missed.
    realtime.allow();
    await expect(notice).toBeVisible({ timeout: 40_000 });
    await expect(dialog).toBeVisible();
    await expect(draft).toHaveValue("half a thought");
    await expect(member.getByText(LOAD_ERROR)).toHaveCount(0);
    await expect(member.getByText("Made Meanwhile")).toHaveCount(0);
  } finally {
    restore();
  }

  await notice.getByRole("button", { name: "Retry" }).click();
  await expect(
    column(member, "To Do").getByText("Made Meanwhile", { exact: true }),
  ).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(draft).toHaveValue("half a thought");

  await ownerContext.close();
  await memberContext.close();
});

test("keeps the board when the render after a save fails", async ({
  browser,
}) => {
  const { member, ownerContext, memberContext, email, boardId } = await setup(
    browser,
    ["To Do", "Done"],
  );

  const notice = member.getByRole("status").filter({ hasText: NOTICE });
  const renamed = column(member, "To Do").getByText("Beta", { exact: true });
  const restore = breakBoardFor(email, boardId);
  try {
    await member.getByRole("button", { name: "Actions for Alpha" }).click();
    await member.getByRole("menuitem", { name: "Rename" }).click();
    const input = member.getByRole("textbox", { name: "Rename card" });
    await input.fill("Beta");
    await input.press("Enter");

    // The rename saved, and Realtime delivers what the failed render could not.
    await expect(notice).toBeVisible();
    await expect(renamed).toBeVisible();
    await expect(member.getByText(LOAD_ERROR)).toHaveCount(0);
  } finally {
    restore();
  }

  // The notice stays until a retry, so a toast has to find room beside it.
  await failServerActions(member, { times: 1 });
  await member.setViewportSize({ width: 375, height: 667 });
  await member.getByRole("button", { name: "Actions for Beta" }).click();
  await member.getByRole("menuitem", { name: "Move to Done" }).click();
  const toast = member
    .getByRole("alert")
    .filter({ hasText: "Couldn't move card" });
  await expect(toast).toBeVisible();
  for (const width of [375, 768, 1280]) {
    await member.setViewportSize({ width, height: 667 });
    const a = (await toast.boundingBox())!;
    const b = (await notice.boundingBox())!;
    const apart =
      a.y + a.height <= b.y || b.x + b.width <= a.x || a.x + a.width <= b.x;
    expect(apart, `toast and notice at ${width}px`).toBe(true);
  }

  await notice.getByRole("button", { name: "Retry" }).click();
  await expect(notice).toHaveCount(0);
  await expect(renamed).toBeVisible();

  await ownerContext.close();
  await memberContext.close();
});

test("shows the error page when the first load fails, and recovers", async ({
  browser,
}) => {
  const { member, ownerContext, memberContext, email, boardId } = await setup(
    browser,
    ["To Do"],
  );

  const heading = member.getByRole("heading", { name: LOAD_ERROR });
  const restore = breakBoardFor(email, boardId);
  try {
    await member.reload();
    await expect(heading).toBeVisible();
    await expect(member.getByText("Alpha")).toHaveCount(0);
  } finally {
    restore();
  }

  await member.getByRole("button", { name: "Retry" }).click();
  await expect(
    column(member, "To Do").getByText("Alpha", { exact: true }),
  ).toBeVisible();
  await expect(heading).toHaveCount(0);

  await ownerContext.close();
  await memberContext.close();
});

test("does not keep a board that was deleted", async ({ browser }) => {
  const { member, ownerContext, memberContext, boardId } = await setup(
    browser,
    ["To Do"],
  );

  const realtime = await controlRealtime(member);
  await member.reload();
  await expect(member.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  await realtime.block();
  sql(`delete from public.boards where id = '${boardId}'`);
  realtime.allow();

  await expect(
    member.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible({ timeout: 40_000 });
  await expect(member.getByText("Alpha")).toHaveCount(0);

  await ownerContext.close();
  await memberContext.close();
});
