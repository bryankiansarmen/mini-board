import { expect, test, type Page } from "@playwright/test";
import { createBoard, signUp } from "./helpers";

function uniqueEmail(role: string) {
  return `e2e-not-found-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

function notFoundHeading(page: Page) {
  return page.getByRole("heading", { name: "Page not found" });
}

test("a malformed board id shows the not-found page", async ({ page }) => {
  await signUp(page, uniqueEmail("malformed"));

  await page.goto("/boards/not-a-uuid");

  await expect(notFoundHeading(page)).toBeVisible();
});

test("an outsider opening a real board sees the not-found page", async ({
  browser,
}) => {
  const ownerContext = await browser.newContext();
  const outsiderContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const outsider = await outsiderContext.newPage();

  await signUp(owner, uniqueEmail("owner"));
  const { boardTitle } = await createBoard(owner, { columns: [] });

  await signUp(outsider, uniqueEmail("outsider"));
  await outsider.goto(owner.url());

  await expect(notFoundHeading(outsider)).toBeVisible();
  await expect(outsider.getByText(boardTitle)).toHaveCount(0);

  await ownerContext.close();
  await outsiderContext.close();
});
