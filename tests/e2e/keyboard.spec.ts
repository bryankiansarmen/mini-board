import { expect, test, type Locator, type Page } from "@playwright/test";
import { cardTitles, createBoard, signUp } from "./helpers";

async function tabTo(page: Page, target: Locator) {
  const focused = () => target.evaluate((el) => el === document.activeElement);
  for (let presses = 0; !(await focused()); presses += 1) {
    expect(presses, "Tab should reach the control").toBeLessThan(40);
    await page.keyboard.press("Tab");
  }
}

// The board drawn after a save can briefly undo a later move that is not saved
// yet, which closes an open menu. So each save is left to finish.
async function pressAndSave(page: Page, key: string) {
  const saved = page.waitForResponse((response) =>
    Boolean(response.request().headers()["next-action"]),
  );
  await page.keyboard.press(key);
  await (await saved).finished();
}

test("a card can be handled from login to delete by keyboard alone", async ({
  page,
}) => {
  const email = `e2e-keyboard-${crypto.randomUUID()}@example.com`;
  await signUp(page, email);
  const { workspaceName, boardTitle } = await createBoard(page, {
    columns: ["To Do", "Done"],
    cards: { "To Do": ["One", "Two"], Done: ["Old"] },
  });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);

  // Only key presses from here on.
  await tabTo(page, page.getByLabel("Email"));
  await page.keyboard.type(email);
  await page.keyboard.press("Tab");
  await page.keyboard.type("correct-horse-battery-staple");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/workspaces$/);

  const workspace = page.getByRole("link", { name: new RegExp(workspaceName) });
  await tabTo(page, workspace);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/workspaces\/.+\/boards$/);

  await tabTo(page, page.getByRole("link", { name: boardTitle }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/boards\/[^/]+$/);
  await expect(cardTitles(page, "To Do")).toHaveText(["One", "Two"]);

  const card = page.getByText("Two", { exact: true }).locator("xpath=..");
  const dialog = page.getByRole("dialog", { name: "Card details" });
  await tabTo(page, card);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();

  const actions = page.getByRole("button", { name: "Actions for Two" });
  const item = (name: string) => page.getByRole("menuitem", { name });
  await page.keyboard.press("Tab");
  await expect(actions).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(item("Open details")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(item("Move up")).toBeFocused();
  await pressAndSave(page, "Enter");
  await expect(cardTitles(page, "To Do")).toHaveText(["Two", "One"]);
  await expect(actions).toBeFocused();

  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await expect(item("Move to Done")).toBeFocused();
  await pressAndSave(page, "Enter");
  await expect(cardTitles(page, "Done")).toHaveText(["Old", "Two"]);

  const confirm = page.getByRole("dialog", { name: "Delete card?" });
  await tabTo(page, actions);
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await expect(item("Delete card")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Tab");
  await pressAndSave(page, "Enter");
  await expect(confirm).toHaveCount(0);
  await expect(cardTitles(page, "Done")).toHaveText(["Old"]);

  await page.reload();
  await expect(cardTitles(page, "To Do")).toHaveText(["One"]);
  await expect(cardTitles(page, "Done")).toHaveText(["Old"]);
});
