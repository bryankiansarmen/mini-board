import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addCard,
  column,
  controlRealtime,
  createBoard,
  failServerActions,
  setupSharedBoard,
  signUp,
} from "./helpers";

test.describe.configure({ timeout: 90_000 });

// A failed read is retried by the client library before it gives up.
const LOAD_TIMEOUT = 20_000;

async function setup(page: Page) {
  const email = `e2e-thread-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await signUp(page, email);
  await createBoard(page, {
    columns: ["To Do"],
    cards: { "To Do": ["Thread Card"] },
  });
}

async function openCard(page: Page) {
  await column(page, "To Do").getByText("Thread Card", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Card details" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeCard(dialog: Locator) {
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
}

// The posted comment, not the textarea that holds the same text while sending.
function posted(dialog: Locator, body: string) {
  return dialog.locator("p").and(dialog.getByText(body, { exact: true }));
}

async function addComment(dialog: Locator, body: string) {
  await dialog.getByLabel("Add comment", { exact: true }).fill(body);
  await dialog.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(posted(dialog, body)).toBeVisible();
}

async function addItem(dialog: Locator, content: string) {
  const input = dialog.getByLabel("Checklist item", { exact: true });
  await input.fill(content);
  await input.press("Enter");
  await expect(dialog.getByRole("checkbox", { name: content })).toBeVisible();
}

test("board page does not include comment bodies", async ({ page }) => {
  await setup(page);
  const body = `Secret thread text ${Date.now()}`;
  const dialog = await openCard(page);
  await addComment(dialog, body);
  await closeCard(dialog);

  const response = await page.reload();
  const html = await response!.text();
  expect(html).toContain("Thread Card");
  expect(html).not.toContain(body);
});

test("a failed thread load can be retried", async ({ page }) => {
  await setup(page);
  let dialog = await openCard(page);
  await addComment(dialog, "Stored comment");
  await addItem(dialog, "Stored item");
  await closeCard(dialog);

  await page.route("**/rest/v1/comments*", (route) => route.abort());
  await page.route("**/rest/v1/checklist_items*", (route) => route.abort());
  dialog = await openCard(page);
  await expect(dialog.getByText("Couldn't load comments.")).toBeVisible({
    timeout: LOAD_TIMEOUT,
  });
  await expect(dialog.getByText("Couldn't load the checklist.")).toBeVisible({
    timeout: LOAD_TIMEOUT,
  });
  const commentDraft = dialog.getByLabel("Add comment", { exact: true });
  const itemDraft = dialog.getByLabel("Checklist item", { exact: true });
  await commentDraft.fill("half a thought");
  await itemDraft.fill("half an item");

  await page.unroute("**/rest/v1/comments*");
  await page.unroute("**/rest/v1/checklist_items*");
  // Each thread has its own Retry, and one leaves once its thread has loaded.
  await dialog.getByRole("button", { name: "Retry" }).first().click();
  await expect(
    dialog.getByRole("checkbox", { name: "Stored item" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(posted(dialog, "Stored comment")).toBeVisible();
  await expect(dialog.getByText(/^Couldn't load/)).toHaveCount(0);
  await expect(commentDraft).toHaveValue("half a thought");
  await expect(itemDraft).toHaveValue("half an item");
});

test("threads load when the live channel cannot connect", async ({ page }) => {
  await setup(page);
  let dialog = await openCard(page);
  await addComment(dialog, "Offline comment");
  await closeCard(dialog);

  const realtime = await controlRealtime(page);
  await realtime.block();
  await page.reload();
  dialog = await openCard(page);
  await expect(posted(dialog, "Offline comment")).toBeVisible({
    timeout: LOAD_TIMEOUT,
  });
  // What this user writes shows without the live echo.
  await addComment(dialog, "Written offline");
  await addItem(dialog, "Offline item");
  await dialog.getByRole("checkbox", { name: "Offline item" }).check();
  await expect(dialog.getByText("1/1", { exact: true })).toBeVisible();
});

test("an item added by a teammate stays when the board re-renders", async ({
  browser,
}) => {
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );
  await addCard(owner, "To Do", "Thread Card");

  const memberDialog = await openCard(member);
  const ownerDialog = await openCard(owner);
  await addItem(ownerDialog, "From teammate");
  const shared = memberDialog.getByRole("checkbox", { name: "From teammate" });
  await expect(shared).toBeVisible({ timeout: 15_000 });
  await closeCard(ownerDialog);

  // A new card reaches the member live and re-renders their board.
  await addCard(owner, "To Do", "Another Card");
  await expect(
    column(member, "To Do").getByText("Another Card", { exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(shared).toBeVisible();

  await ownerContext.close();
  await memberContext.close();
});

test("rejoining reloads the thread and keeps a toggle still being saved", async ({
  page,
}) => {
  await setup(page);
  const other = await page.context().newPage();
  await other.goto(page.url());

  const realtime = await controlRealtime(page);
  await page.reload();
  const dialog = await openCard(page);
  await addItem(dialog, "Slow item");

  // Hold the save until the thread has been read again.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/boards\/.+/, async (route) => {
    if (route.request().headers()["next-action"]) await held;
    await route.fallback();
  });
  const checkbox = dialog.getByRole("checkbox", { name: "Slow item" });
  await checkbox.check();

  await realtime.block();
  const otherDialog = await openCard(other);
  await addItem(otherDialog, "Added while away");
  realtime.allow();

  await expect(
    dialog.getByRole("checkbox", { name: "Added while away" }),
  ).toBeVisible({ timeout: 40_000 });
  await expect(checkbox).toBeChecked();
  await expect(checkbox).toBeDisabled();

  release();
  await expect(checkbox).toBeEnabled();
  await expect(checkbox).toBeChecked();
  await expect(dialog.getByText("1/2", { exact: true })).toBeVisible();
});

const SAVE_FAILED = "Couldn't save. Check your connection and try again.";

test("a late reply does not undo a teammate's newer change", async ({
  browser,
}) => {
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );
  await addCard(owner, "To Do", "Thread Card");
  const ownerDialog = await openCard(owner);
  const memberDialog = await openCard(member);
  await addItem(ownerDialog, "Contested");
  const mine = ownerDialog.getByRole("checkbox", { name: "Contested" });
  const theirs = memberDialog.getByRole("checkbox", { name: "Contested" });
  await expect(theirs).toBeVisible({ timeout: 15_000 });

  // The write goes through at once; only the reply to it is held back.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await owner.route(/\/boards\/.+/, async (route) => {
    if (!route.request().headers()["next-action"]) return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await mine.check();

  await expect(theirs).toBeChecked({ timeout: 15_000 });
  await theirs.uncheck();
  await expect(theirs).toBeEnabled();
  await expect(theirs).not.toBeChecked();
  // Events arrive in order, so once this shows, both toggles have arrived.
  await addItem(memberDialog, "Marker");
  await expect(
    ownerDialog.getByRole("checkbox", { name: "Marker" }),
  ).toBeVisible({ timeout: 15_000 });

  release();
  await expect(mine).toBeEnabled();
  await expect(mine).not.toBeChecked();
  await expect(ownerDialog.getByText("0/2", { exact: true })).toBeVisible();

  await ownerContext.close();
  await memberContext.close();
});

test("a dropped save keeps the card open with what was typed", async ({
  page,
}) => {
  await setup(page);
  const dialog = await openCard(page);
  await addComment(dialog, "Saved comment");
  await addItem(dialog, "Saved item");
  await failServerActions(page);
  const failure = dialog.getByText(SAVE_FAILED);

  const commentDraft = dialog.getByLabel("Add comment", { exact: true });
  await commentDraft.fill("Unsent comment");
  await dialog.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(failure).toHaveCount(1);
  await expect(commentDraft).toHaveValue("Unsent comment");

  const checkbox = dialog.getByRole("checkbox", { name: "Saved item" });
  await checkbox.click();
  await expect(failure).toHaveCount(2);
  await expect(checkbox).toBeEnabled();
  await expect(checkbox).not.toBeChecked();

  const itemDraft = dialog.getByLabel("Checklist item", { exact: true });
  await itemDraft.fill("Unsent item");
  await itemDraft.press("Enter");
  await expect(failure).toHaveCount(2);
  await expect(itemDraft).toBeEnabled();
  await expect(itemDraft).toHaveValue("Unsent item");

  await dialog.getByRole("button", { name: "Delete item Saved item" }).click();
  await expect(checkbox).toBeEnabled();
  await expect(failure).toHaveCount(2);

  await posted(dialog, "Saved comment").hover();
  const remove = dialog.getByRole("button", { name: "Delete comment" });
  await remove.click();
  await expect(remove).toBeEnabled();
  await expect(posted(dialog, "Saved comment")).toBeVisible();
  await expect(dialog).toBeVisible();
});
