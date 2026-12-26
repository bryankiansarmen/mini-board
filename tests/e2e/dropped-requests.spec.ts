import { expect, test, type Page } from "@playwright/test";
import {
  createBoard,
  failServerActions,
  signUp,
  waitForRealtime,
} from "./helpers";

// A request that never arrives makes the action throw, which without handling
// replaces the page with its error page.

const SAVE_FAILED = "Couldn't save. Check your connection and try again.";

async function signUpNew(page: Page) {
  const id = crypto.randomUUID();
  await signUp(page, `e2e-dropped-${id}@example.com`);
}

async function chooseFromMenu(page: Page, subject: string, item: string) {
  await page.getByRole("button", { name: `Actions for ${subject}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

// Asks for the deletion, and leaves the dialog again once it has failed.
async function failToDelete(page: Page, kind: string, subject: string) {
  await chooseFromMenu(page, subject, `Delete ${kind}`);
  const dialog = page.getByRole("dialog", { name: `Delete ${kind}?` });
  await dialog.getByRole("button", { name: `Delete ${kind}` }).click();
  await expect(dialog.getByRole("alert")).toHaveText(SAVE_FAILED);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
}

test("a dropped delete keeps the board, and later deletes are announced", async ({
  page,
}) => {
  await signUpNew(page);
  await createBoard(page, {
    columns: ["To Do"],
    cards: { "To Do": ["A", "B"] },
  });
  const other = await page.context().newPage();
  await other.goto(page.url());
  await failServerActions(page);

  await failToDelete(page, "card", "A");
  await failToDelete(page, "column", "To Do");
  const card = (title: string) => page.getByText(title, { exact: true });
  await expect(card("A")).toBeVisible();
  await expect(card("B")).toBeVisible();

  // Nothing is being deleted from here any more, so what somebody else deletes
  // needs an explanation.
  const notice = page.getByText("This card was deleted.");
  await card("A").click();
  await chooseFromMenu(other, "A", "Delete card");
  await other.getByRole("button", { name: "Delete card", exact: true }).click();
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCount(0, { timeout: 10_000 });

  await card("B").click();
  await chooseFromMenu(other, "To Do", "Delete column");
  await other
    .getByRole("button", { name: "Delete column", exact: true })
    .click();
  await expect(notice).toBeVisible();
});

// Coming back from another board, the store leaves out a column that is still
// being deleted. React holds back navigation until the delete settles, so that
// can't happen. Without it, the column would stay hidden after a failure.
test("a dropped delete keeps the column for a user who visits another board", async ({
  page,
}) => {
  await signUpNew(page);
  const { boardTitle } = await createBoard(page, {
    columns: ["Keep", "Ideas"],
  });
  const boardUrl = page.url();
  const boardsLink = page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: /E2E WS/ });
  await boardsLink.click();
  await page.getByLabel("Board title").fill("Other board");
  await page.getByRole("button", { name: "Create board" }).click();
  await page.getByRole("link", { name: "Other board" }).click();
  await expect(page.getByText("No columns yet.")).toBeVisible();
  const otherUrl = page.url();
  await boardsLink.click();
  await page.getByRole("link", { name: boardTitle }).click();
  await waitForRealtime(page);

  let dropDelete!: () => void;
  const dropped = new Promise<void>((resolve) => (dropDelete = resolve));
  await page.route(/\/boards/, async (route) => {
    if (!route.request().headers()["next-action"]) return route.fallback();
    await dropped;
    await route.abort();
  });

  await chooseFromMenu(page, "Ideas", "Delete column");
  const requested = page.waitForRequest(
    (request) => request.headers()["next-action"] !== undefined,
  );
  await page
    .getByRole("button", { name: "Delete column", exact: true })
    .click();
  await requested;
  // Past the list of boards, straight to the other board. Nothing should change
  // on screen, so give each navigation time to show.
  await page.evaluate(() => history.go(-2));
  await expect(page).toHaveURL(otherUrl);
  await page.waitForTimeout(1_000);
  await page.evaluate(() => history.go(2));
  await expect(page).toHaveURL(boardUrl);
  await page.waitForTimeout(1_000);
  // Joining refetches the board, which would show the column again by itself.
  await waitForRealtime(page);

  const failed = page.waitForEvent("requestfailed", (request) =>
    Boolean(request.headers()["next-action"]),
  );
  dropDelete();
  await failed;

  await page.waitForTimeout(500);
  await expect(page.getByRole("heading", { level: 3 })).toHaveText([
    "Keep",
    "Ideas",
  ]);
});

test("a dropped new column keeps the board and the title", async ({ page }) => {
  await signUpNew(page);
  await createBoard(page, { columns: ["To Do"] });
  await failServerActions(page, { times: 2 });

  const title = page.getByLabel("Column title");
  const create = page.getByRole("button", { name: "Create column" });
  await title.fill("Doing");
  // Twice, since a form is reset after each submission.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await create.click();
    await expect(page.getByText(SAVE_FAILED)).toBeVisible();
    await expect(create).toBeEnabled();
    await expect(title).toHaveValue("Doing");
  }

  await create.click();
  await expect(page.getByRole("heading", { level: 3 })).toHaveText([
    "To Do",
    "Doing",
  ]);
  await expect(title).toHaveValue("");
  await expect(page.getByText(SAVE_FAILED)).toHaveCount(0);
});

test("dropped requests keep the workspaces and boards pages", async ({
  page,
}) => {
  await signUpNew(page);
  await failServerActions(page, { times: 1, url: /\/workspaces$/ });
  const name = page.getByLabel("Workspace name");
  const createWorkspace = page.getByRole("button", {
    name: "Create workspace",
  });
  await name.fill("Kept Workspace");
  await createWorkspace.click();
  await expect(page.getByText(SAVE_FAILED)).toBeVisible();
  await expect(name).toHaveValue("Kept Workspace");
  await createWorkspace.click();
  await page.getByRole("link", { name: /Kept Workspace/ }).click();

  await failServerActions(page, { times: 1, url: /\/boards$/ });
  const title = page.getByLabel("Board title");
  const createBoardButton = page.getByRole("button", { name: "Create board" });
  await title.fill("Kept Board");
  await createBoardButton.click();
  await expect(page.getByText(SAVE_FAILED)).toBeVisible();
  await expect(title).toHaveValue("Kept Board");
  await createBoardButton.click();
  const board = page.getByRole("link", { name: "Kept Board" });
  await expect(board).toBeVisible();
  await expect(title).toHaveValue("");

  await failServerActions(page, { times: 1, url: /\/boards$/ });
  await failToDelete(page, "board", "Kept Board");
  await expect(board).toBeVisible();
});
