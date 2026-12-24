import { expect, test, type Page, type Route } from "@playwright/test";
import { joinWithCode } from "./helpers";

const password = "correct-horse-battery-staple";
const CODE_PATTERN =
  /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

async function signUp(page: import("@playwright/test").Page, email: string) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/workspaces/);
}

async function createWorkspace(
  page: import("@playwright/test").Page,
  name: string,
) {
  await page.getByLabel("Workspace name").fill(name);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByText(name)).toBeVisible();
}

async function openBoardsPage(
  page: import("@playwright/test").Page,
  workspaceName: string,
) {
  await page
    .getByRole("link", { name: new RegExp(workspaceName) })
    .click();
  await expect(page).toHaveURL(/\/workspaces\/.+\/boards/);
  await expect(page.getByRole("button", { name: "Create board" })).toBeVisible();
}

async function joinWorkspace(
  page: import("@playwright/test").Page,
  email: string,
  workspaceName: string,
  code: string,
) {
  await signUp(page, email);
  await joinWithCode(page, code);
  await page.goto("/workspaces");
  await expect(page.getByText(workspaceName)).toBeVisible();
}

async function generateInvite(
  page: import("@playwright/test").Page,
  workspaceName: string,
) {
  await page
    .getByRole("button", { name: `Invite ${workspaceName}` })
    .click();
  const code = await page.getByTestId("invite-code").textContent();
  expect(code).toMatch(CODE_PATTERN);
  return code!;
}

async function chooseFromMenu(page: Page, boardTitle: string, item: string) {
  await page
    .getByRole("button", { name: `Actions for ${boardTitle}` })
    .click();
  await page.getByRole("menuitem", { name: item }).click();
}

const boardTitles = (page: Page) => page.locator("main section li a");

// A signed-in user on the boards page of a new workspace with these boards.
async function setUpBoards(page: Page, titles: string[]) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await signUp(page, `e2e-boards-list-${stamp}@example.com`);
  await createWorkspace(page, `List WS ${stamp}`);
  await openBoardsPage(page, `List WS ${stamp}`);
  for (const [index, title] of titles.entries()) {
    await page.getByLabel("Board title").fill(title);
    await page.getByRole("button", { name: "Create board" }).click();
    await expect(boardTitles(page)).toHaveText(titles.slice(0, index + 1));
    await expect(
      page.getByRole("button", { name: "Create board" }),
    ).toBeEnabled();
  }
}

// Holds every Server Action until the test lets it through or drops it.
async function holdServerActions(page: Page) {
  const held: Route[] = [];
  let seen = 0;
  await page.route(/\/workspaces\/.+\/boards/, async (route) => {
    if (route.request().headers()["next-action"]) {
      held.push(route);
      seen += 1;
    } else {
      await route.fallback();
    }
  });
  return {
    seen: () => seen,
    async next() {
      await expect.poll(() => held.length).toBeGreaterThan(0);
      return held.shift()!;
    },
  };
}

test("moving a board swaps it and survives a reload", async ({ page }) => {
  await setUpBoards(page, ["First", "Second"]);

  await page.getByRole("button", { name: "Actions for First" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Move earlier" }),
  ).toBeDisabled();
  const saved = page.waitForResponse((response) =>
    Boolean(response.request().headers()["next-action"]),
  );
  await page.getByRole("menuitem", { name: "Move later" }).click();

  await expect(boardTitles(page)).toHaveText(["Second", "First"]);
  await expect(
    page.getByRole("button", { name: "Actions for First" }),
  ).toBeFocused();
  await (await saved).finished();
  await expect(
    page.getByRole("button", { name: "Actions for First" }),
  ).toBeFocused();

  await page.reload();
  await expect(boardTitles(page)).toHaveText(["Second", "First"]);
  await page.getByRole("button", { name: "Actions for First" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Move later" }),
  ).toBeDisabled();
});

test("quick moves do not jump back while they are saving", async ({ page }) => {
  await setUpBoards(page, ["A", "B", "C"]);
  const actions = await holdServerActions(page);

  await chooseFromMenu(page, "A", "Move later");
  await chooseFromMenu(page, "A", "Move later");
  await expect(boardTitles(page)).toHaveText(["B", "C", "A"]);

  // The first save answers with a page that only has the first move.
  await (await actions.next()).continue();
  const second = await actions.next();
  await expect(boardTitles(page)).toHaveText(["B", "C", "A"]);
  const saved = page.waitForResponse((response) =>
    Boolean(response.request().headers()["next-action"]),
  );
  await second.continue();
  await (await saved).finished();

  await page.reload();
  await expect(boardTitles(page)).toHaveText(["B", "C", "A"]);
});

test("a failed move is reverted without undoing a later one", async ({
  page,
}) => {
  await setUpBoards(page, ["A", "B", "C", "D"]);
  const actions = await holdServerActions(page);

  await chooseFromMenu(page, "A", "Move later");
  await chooseFromMenu(page, "D", "Move earlier");
  await expect(boardTitles(page)).toHaveText(["B", "A", "D", "C"]);

  await (await actions.next()).abort();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn't move" }),
  ).toBeVisible();
  const second = await actions.next();
  const saved = page.waitForResponse((response) =>
    Boolean(response.request().headers()["next-action"]),
  );
  await second.continue();
  await (await saved).finished();

  await expect(boardTitles(page)).toHaveText(["A", "B", "D", "C"]);
  await page.reload();
  await expect(boardTitles(page)).toHaveText(["A", "B", "D", "C"]);
});

test("a rename is dropped on Escape and keeps its text on failure", async ({
  page,
}) => {
  await setUpBoards(page, ["Original"]);
  const actions = await holdServerActions(page);
  const input = page.getByLabel("Rename board");

  await chooseFromMenu(page, "Original", "Rename");
  await input.fill("Discarded");
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(boardTitles(page)).toHaveText(["Original"]);
  await expect(
    page.getByRole("button", { name: "Actions for Original" }),
  ).toBeFocused();
  expect(actions.seen()).toBe(0);

  const trigger = page.getByRole("button", { name: "Actions for Original" });
  await chooseFromMenu(page, "Original", "Rename");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  // A menu opened by the same key press gets time to show before the check.
  await page.waitForTimeout(500);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await chooseFromMenu(page, "Original", "Rename");
  await input.fill("  ");
  await input.press("Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: "Board title is required." }),
  ).toBeVisible();
  await expect(input).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await input.press("Escape");
  expect(actions.seen()).toBe(0);

  await chooseFromMenu(page, "Original", "Rename");
  await input.fill("Unsaved");
  await input.press("Enter");
  const first = await actions.next();
  await expect(input).toHaveAttribute("readonly");
  await first.abort();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn't save" }),
  ).toBeVisible();
  await expect(input).toHaveValue("Unsaved");
  await expect(input).not.toHaveAttribute("readonly");

  await input.press("Enter");
  await (await actions.next()).continue();
  await expect(boardTitles(page)).toHaveText(["Unsaved"]);
  await expect(input).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Actions for Unsaved" }),
  ).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(actions.seen()).toBe(2);
});

test("leaving an untouched rename keeps a teammate's rename", async ({
  page,
}) => {
  await setUpBoards(page, ["First", "Second"]);
  const other = await page.context().newPage();
  await other.goto(page.url());
  const actions = await holdServerActions(page);
  const input = page.getByLabel("Rename board");

  // The page that answers this move brings the teammate's title.
  await chooseFromMenu(page, "Second", "Move earlier");
  await chooseFromMenu(page, "First", "Rename");
  await chooseFromMenu(other, "First", "Rename");
  await other.getByLabel("Rename board").fill("Teammate's");
  await other.getByLabel("Rename board").press("Enter");
  await expect(
    other.getByRole("link", { name: "Teammate's", exact: true }),
  ).toBeVisible();
  const saved = page.waitForResponse((response) =>
    Boolean(response.request().headers()["next-action"]),
  );
  await (await actions.next()).continue();
  await (await saved).finished();
  await page.waitForTimeout(1000);

  await input.press("Tab");
  await expect(input).toHaveCount(0);
  await expect(boardTitles(page)).toHaveText(["Second", "Teammate's"]);
  await page.waitForTimeout(500);
  expect(actions.seen()).toBe(1);
});

test("owner can create, rename, and delete a board", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  const stamp = Date.now();
  const workspaceName = `Boards WS ${stamp}`;
  const email = `e2e-boards-a-${stamp}@example.com`;

  await signUp(page, email);
  await createWorkspace(page, workspaceName);
  await openBoardsPage(page, workspaceName);

  // Create a board; it appears in the grid.
  await page.getByLabel("Board title").fill("Sprint 24");
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByText("Sprint 24")).toBeVisible();

  await expect(
    page.getByRole("link", { name: "Sprint 24" }),
  ).toHaveAttribute("href", /^\/boards\/.+/);

  // Rename from the card's menu.
  await chooseFromMenu(page, "Sprint 24", "Rename");
  const renameInput = page.getByLabel("Rename board");
  await expect(renameInput).toBeVisible();
  await renameInput.fill("Sprint 25");
  await renameInput.press("Enter");
  await expect(page.getByText("Sprint 25")).toBeVisible();

  // Delete via the custom confirmation modal.
  await page
    .getByRole("button", { name: "Delete Sprint 25" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Delete board?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Delete board" }).click();
  await expect(page.getByText("Sprint 25")).toHaveCount(0);
  await expect(
    page.getByText("No boards yet — create your first board above."),
  ).toBeVisible();

  await context.close();
});

test("a plain member sees boards but no delete buttons", async ({ browser }) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  const stamp = Date.now();
  const workspaceName = `Boards View WS ${stamp}`;
  const emailA = `e2e-boards-c-${stamp}@example.com`;
  const emailB = `e2e-boards-d-${stamp + 1}@example.com`;

  // Owner A creates a workspace, generates an invite code, then creates a board.
  await signUp(pageA, emailA);
  await createWorkspace(pageA, workspaceName);

  const code = await generateInvite(pageA, workspaceName);

  await openBoardsPage(pageA, workspaceName);

  await pageA.getByLabel("Board title").fill("Shared Board");
  await pageA.getByRole("button", { name: "Create board" }).click();
  await expect(pageA.getByText("Shared Board")).toBeVisible();

  await joinWorkspace(pageB, emailB, workspaceName, code);

  // B (plain member) sees the board but no delete button.
  await openBoardsPage(pageB, workspaceName);
  await expect(pageB.getByText("Shared Board")).toBeVisible();
  await expect(pageB.getByRole("button", { name: /^Delete / })).toHaveCount(0);

  // B can rename from the menu, which offers no delete.
  await pageB.getByRole("button", { name: "Actions for Shared Board" }).click();
  await expect(
    pageB.getByRole("menuitem", { name: "Delete board" }),
  ).toHaveCount(0);
  await pageB.getByRole("menuitem", { name: "Rename" }).click();
  await pageB.getByLabel("Rename board").fill("Member Renamed");
  await pageB.getByLabel("Rename board").press("Enter");
  await expect(
    pageB.getByRole("link", { name: "Member Renamed" }),
  ).toBeVisible();
  await pageB.reload();
  await expect(
    pageB.getByRole("link", { name: "Member Renamed" }),
  ).toBeVisible();

  // A (owner) still sees the delete button.
  await pageA.reload();
  await expect(
    pageA.getByRole("button", { name: "Delete Member Renamed" }),
  ).toBeVisible();

  await contextA.close();
  await contextB.close();
});
