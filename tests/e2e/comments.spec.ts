import { devices, expect, test } from "@playwright/test";
import {
  addCard as addCardTo,
  createBoard,
  joinWithCode,
  setupSharedBoard,
  signUp as signUpUser,
} from "./helpers";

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
  await page.getByRole("link", { name: new RegExp(workspaceName) }).click();
  await expect(page).toHaveURL(/\/workspaces\/.+\/boards/);
  await expect(
    page.getByRole("button", { name: "Create board" }),
  ).toBeVisible();
}

async function openBoard(
  page: import("@playwright/test").Page,
  boardTitle: string,
) {
  await page.getByText(boardTitle, { exact: true }).click();
  await expect(page).toHaveURL(/\/boards\/.+/);
  await expect(
    page.getByRole("button", { name: "Create column" }),
  ).toBeVisible();
}

async function addColumn(page: import("@playwright/test").Page, title: string) {
  await page.getByLabel("Column title").fill(title);
  await page.getByRole("button", { name: "Create column" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: title }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create column" }),
  ).toBeEnabled();
}

async function addCard(page: import("@playwright/test").Page, title: string) {
  await page.getByLabel("Card title").fill(title);
  await page.getByRole("button", { name: "+ Add card" }).click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
}

async function generateInvite(
  page: import("@playwright/test").Page,
  workspaceName: string,
) {
  await page.getByRole("button", { name: `Invite ${workspaceName}` }).click();
  const code = await page.getByTestId("invite-code").textContent();
  expect(code).toMatch(CODE_PATTERN);
  return code!;
}

// Matches the posted comment only: while it is being submitted the textarea
// holds the same text.
function postedComment(
  dialog: import("@playwright/test").Locator,
  body: string,
) {
  return dialog.locator("p").and(dialog.getByText(body, { exact: true }));
}

// Locates the comment row containing `body` so its controls can be scoped
// (several "Delete comment" buttons can coexist in the thread).
function commentRow(dialog: import("@playwright/test").Locator, body: string) {
  return postedComment(dialog, body).locator(
    "xpath=ancestor::div[contains(@class, 'group')]",
  );
}

// Adds a comment through the card detail modal and waits for it to render.
async function addComment(
  dialog: import("@playwright/test").Locator,
  body: string,
) {
  await dialog.getByLabel("Add comment", { exact: true }).fill(body);
  await dialog.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(postedComment(dialog, body)).toBeVisible();
}

test("comments persist across a reload", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  const stamp = Date.now();
  const workspaceName = `Comments WS ${stamp}`;
  const boardTitle = `Comments Board ${stamp}`;
  const email = `e2e-comments-persist-${stamp}@example.com`;

  await signUp(page, email);
  await createWorkspace(page, workspaceName);
  await openBoardsPage(page, workspaceName);

  await page.getByLabel("Board title").fill(boardTitle);
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByText(boardTitle)).toBeVisible();

  await openBoard(page, boardTitle);
  await addColumn(page, "To Do");
  await addCard(page, "Comment Card");

  const dialog = page.getByRole("dialog", { name: "Card details" });
  await page.getByText("Comment Card", { exact: true }).click();
  await expect(dialog).toBeVisible();

  await addComment(dialog, "Alpha comment");
  await addComment(dialog, "Beta comment");

  // Close, hard reload, reopen: both comments persist.
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Create column" }),
  ).toBeVisible();

  await page.getByText("Comment Card", { exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(postedComment(dialog, "Alpha comment")).toBeVisible();
  await expect(postedComment(dialog, "Beta comment")).toBeVisible();

  await context.close();
});

test("a comment can be deleted by its author", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  const stamp = Date.now();
  const workspaceName = `Comments Del WS ${stamp}`;
  const boardTitle = `Comments Del Board ${stamp}`;
  const email = `e2e-comments-del-${stamp}@example.com`;

  await signUp(page, email);
  await createWorkspace(page, workspaceName);
  await openBoardsPage(page, workspaceName);

  await page.getByLabel("Board title").fill(boardTitle);
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByText(boardTitle)).toBeVisible();

  await openBoard(page, boardTitle);
  await addColumn(page, "To Do");
  await addCard(page, "Delete Card");

  const dialog = page.getByRole("dialog", { name: "Card details" });
  await page.getByText("Delete Card", { exact: true }).click();
  await expect(dialog).toBeVisible();

  await addComment(dialog, "Keep me");
  await addComment(dialog, "Remove me");

  // Hover the row so the delete button (group-hover opacity) is visible, then
  // click it scoped to the comment's own row.
  await postedComment(dialog, "Remove me").hover();
  await commentRow(dialog, "Remove me")
    .getByRole("button", { name: "Delete comment" })
    .click();

  await expect(dialog.getByText("Remove me", { exact: true })).toHaveCount(0);
  await expect(postedComment(dialog, "Keep me")).toBeVisible();

  await context.close();
});

test("a comment added in one context appears in another, and only its author can delete it", async ({
  browser,
}) => {
  // The task's acceptance criterion: a user can delete their own comment but
  // not another user's (per RLS policy). Owner adds a comment in context A;
  // the member (with the same card's modal open in context B) sees it without
  // a refresh and has no delete affordance on it, while their own comment
  // remains deletable.
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();

  const stamp = Date.now();
  const workspaceName = `Comments Sync WS ${stamp}`;
  const boardTitle = `Comments Sync Board ${stamp}`;
  const ownerEmail = `e2e-comments-owner-${stamp}@example.com`;
  const memberEmail = `e2e-comments-member-${stamp}@example.com`;

  await signUp(owner, ownerEmail);
  await createWorkspace(owner, workspaceName);
  const code = await generateInvite(owner, workspaceName);

  await openBoardsPage(owner, workspaceName);
  await owner.getByLabel("Board title").fill(boardTitle);
  await owner.getByRole("button", { name: "Create board" }).click();
  await expect(owner.getByText(boardTitle)).toBeVisible();
  await openBoard(owner, boardTitle);
  await addColumn(owner, "To Do");
  await addCard(owner, "Sync Card");

  await signUp(member, memberEmail);
  await joinWithCode(member, code);
  await expect(member.getByText(boardTitle)).toBeVisible();
  await openBoard(member, boardTitle);
  await expect(member.getByText("Sync Card", { exact: true })).toBeVisible();

  const ownerDialog = owner.getByRole("dialog", { name: "Card details" });
  const memberDialog = member.getByRole("dialog", { name: "Card details" });
  await owner.getByText("Sync Card", { exact: true }).click();
  await member.getByText("Sync Card", { exact: true }).click();
  await expect(ownerDialog).toBeVisible();
  await expect(memberDialog).toBeVisible();

  // Owner adds a comment; the member's open modal must reflect it via
  // Realtime, within a bounded wait and with no manual refresh.
  await ownerDialog
    .getByLabel("Add comment", { exact: true })
    .fill("Owner's comment");
  await ownerDialog
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  await expect(postedComment(ownerDialog, "Owner's comment")).toBeVisible();

  const ownerComment = commentRow(memberDialog, "Owner's comment");
  await expect(ownerComment).toBeVisible({ timeout: 15_000 });

  // The member cannot delete the owner's comment: no delete button on that row.
  await expect(
    ownerComment.getByRole("button", { name: "Delete comment" }),
  ).toHaveCount(0);

  // The member's own comment is deletable, and the owner sees it appear and
  // disappear in real time.
  await memberDialog
    .getByLabel("Add comment", { exact: true })
    .fill("Member's comment");
  await memberDialog
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  await expect(postedComment(ownerDialog, "Member's comment")).toBeVisible({
    timeout: 15_000,
  });

  await postedComment(memberDialog, "Member's comment").hover();
  await commentRow(memberDialog, "Member's comment")
    .getByRole("button", { name: "Delete comment" })
    .click();

  await expect(
    memberDialog.getByText("Member's comment", { exact: true }),
  ).toHaveCount(0);
  await expect(
    ownerDialog.getByText("Member's comment", { exact: true }),
  ).toHaveCount(0, { timeout: 15_000 });
  // The owner's comment survives the member's deletions.
  await expect(postedComment(ownerDialog, "Owner's comment")).toBeVisible();

  await ownerContext.close();
  await memberContext.close();
});

test("each comment names its author and when it was posted", async ({
  browser,
}) => {
  test.slow();
  // The owner's board was loaded before the member joined.
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );
  // The member adds the card: a save by the owner would reload the owner's
  // member list by itself.
  await addCardTo(member, "To Do", "Signed Card");
  const boardUrl = owner.url();

  const ownerDialog = owner.getByRole("dialog", { name: "Card details" });
  const memberDialog = member.getByRole("dialog", { name: "Card details" });
  await owner.getByText("Signed Card", { exact: true }).click();
  await member.getByText("Signed Card", { exact: true }).click();

  const emailOf = async (dialog: typeof ownerDialog, body: string) =>
    (await commentRow(dialog, body)
      .getByText(/@example\.com$/)
      .textContent())!;

  async function expectByline(
    dialog: typeof ownerDialog,
    body: string,
    email: string | RegExp,
  ) {
    const row = commentRow(dialog, body);
    await expect(row.getByText(email)).toBeVisible({ timeout: 15_000 });
    await expect(row.locator("time")).toHaveText("just now");
    await expect(row.locator("time")).toHaveAttribute(
      "title",
      new RegExp(String(new Date().getFullYear())),
    );
  }

  await addComment(memberDialog, "From the member");
  await expectByline(memberDialog, "From the member", /^e2e-shared-member-/);
  const memberEmail = await emailOf(memberDialog, "From the member");
  await expectByline(ownerDialog, "From the member", memberEmail);

  await addComment(ownerDialog, "From the owner");
  await expectByline(ownerDialog, "From the owner", /^e2e-shared-owner-/);
  const ownerEmail = await emailOf(ownerDialog, "From the owner");
  await expectByline(memberDialog, "From the owner", ownerEmail);
  await expect(ownerDialog.getByText("Former member")).toHaveCount(0);

  // Once removed from the workspace, the author is no longer named.
  await ownerDialog.getByRole("button", { name: "Close" }).click();
  await owner.getByRole("link", { name: "Members", exact: true }).click();
  await owner.getByRole("button", { name: "Remove", exact: true }).click();
  await owner.getByRole("button", { name: "Remove member" }).click();
  await expect(owner.getByText(memberEmail)).toHaveCount(0, {
    timeout: 15_000,
  });
  await owner.goto(boardUrl);
  await owner.getByText("Signed Card", { exact: true }).click();

  await expect(
    commentRow(ownerDialog, "From the member").getByText("Former member", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    commentRow(ownerDialog, "From the owner").getByText(ownerEmail),
  ).toBeVisible();

  // The first open asked who the author is, and there is no more to learn.
  await owner.waitForTimeout(2000);
  let boardLoads = 0;
  owner.on("request", (request) => {
    const headers = request.headers();
    if (headers["rsc"] && !headers["next-router-prefetch"]) boardLoads += 1;
  });
  await ownerDialog.getByRole("button", { name: "Close" }).click();
  await owner.getByText("Signed Card", { exact: true }).click();
  await expect(ownerDialog.getByText("Former member")).toBeVisible();
  await owner.waitForTimeout(2000);
  expect(boardLoads).toBe(0);

  await ownerContext.close();
  await memberContext.close();
});

test("a card with a long thread opens at its title, with Close in focus", async ({
  page,
}) => {
  test.slow();
  await signUpUser(page, `e2e-comments-long-${Date.now()}@example.com`);
  await createBoard(page, {
    columns: ["To Do"],
    cards: { "To Do": ["Long Card"] },
  });

  const dialog = page.getByRole("dialog", { name: "Card details" });
  const close = dialog.getByRole("button", { name: "Close" });
  const title = dialog.getByLabel("Card title");
  await page.getByText("Long Card", { exact: true }).click();
  for (let index = 1; index <= 30; index++) {
    await addComment(dialog, `Comment ${index}`);
  }
  await close.click();

  await page.getByText("Long Card", { exact: true }).click();
  await expect(dialog.locator("time")).toHaveCount(30);
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(close).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(title).toBeFocused();

  // The fields are the next stop, so that the keyboard can scroll them.
  const fields = dialog.getByRole("region", { name: "Card contents" });
  await page.keyboard.press("Tab");
  await expect(fields).toBeFocused();
  expect(await fields.evaluate((el) => el.scrollTop)).toBe(0);
  await page.keyboard.press("PageDown");
  await expect
    .poll(() => fields.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByText("Long Card", { exact: true }).click();
  await expect(dialog.locator("time")).toHaveCount(30);

  for (const size of [
    { width: 1280, height: 720 },
    { width: 375, height: 600 },
  ]) {
    await page.setViewportSize(size);
    await postedComment(dialog, "Comment 30").scrollIntoViewIfNeeded();
    await expect(postedComment(dialog, "Comment 30")).toBeInViewport();
    await expect(close).toBeInViewport({ ratio: 1 });
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(dialog).toBeInViewport({ ratio: 1 });
  }

  await close.click();
  await expect(dialog).toHaveCount(0);
});

test("on touch, the delete buttons in a card are visible", async ({
  browser,
}) => {
  const context = await browser.newContext({ ...devices["Pixel 7"] });
  const page = await context.newPage();
  await signUpUser(page, `e2e-comments-touch-${Date.now()}@example.com`);
  await createBoard(page, {
    columns: ["To Do"],
    cards: { "To Do": ["Touch Card"] },
  });

  const dialog = page.getByRole("dialog", { name: "Card details" });
  await page.getByText("Touch Card", { exact: true }).tap();
  await addComment(dialog, "Tap to remove");
  await dialog.getByLabel("Checklist item").fill("Step");
  await dialog.getByRole("button", { name: "Add", exact: true }).tap();

  for (const name of ["Delete comment", "Delete item Step"]) {
    await expect(dialog.getByRole("button", { name })).toHaveCSS(
      "opacity",
      "1",
    );
  }

  await context.close();
});
