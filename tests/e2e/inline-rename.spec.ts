import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addCard,
  cardTitles,
  column,
  createBoard,
  setupSharedBoard,
  signUp,
} from "./helpers";

async function startRename(page: Page, subject: string, kind: string) {
  await page.getByRole("button", { name: `Actions for ${subject}` }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  return page.getByRole("textbox", { name: `Rename ${kind}` });
}

// Counts the Server Actions sent from now on.
function countSaves(page: Page) {
  let saves = 0;
  page.on("request", (request) => {
    if (request.headers()["next-action"]) saves += 1;
  });
  return () => saves;
}

for (const kind of ["card", "column"]) {
  test(`leaving an untouched ${kind} rename keeps a teammate's rename`, async ({
    browser,
  }) => {
    const { owner, member, ownerContext, memberContext } =
      await setupSharedBoard(browser, ["To Do"]);
    await addCard(owner, "To Do", "Old");
    await expect(cardTitles(member, "To Do")).toHaveText(["Old"]);
    const subject = kind === "card" ? "Old" : "To Do";
    const shown = (page: Page) => page.getByText("Teammate's", { exact: true });

    const untouched = await startRename(owner, subject, kind);
    const theirs = await startRename(member, subject, kind);
    await theirs.fill("Teammate's");
    await theirs.press("Enter");
    await expect(shown(member)).toBeVisible();
    // Events arrive in order, so once this shows, the rename has arrived too.
    await addCard(member, kind === "card" ? "To Do" : "Teammate's", "Marker");
    await expect(owner.getByText("Marker", { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    const saves = countSaves(owner);
    await untouched.press("Tab");
    await expect(untouched).toHaveCount(0);
    await expect(shown(owner)).toBeVisible();
    await owner.waitForTimeout(1000);
    expect(saves()).toBe(0);
    await member.reload();
    await expect(shown(member)).toBeVisible();

    await ownerContext.close();
    await memberContext.close();
  });
}

// The Enter that picks a suggestion of an input method also reaches the page.
test("Enter while composing text does not submit", async ({ page }) => {
  await signUp(page, `e2e-composing-${crypto.randomUUID()}@example.com`);
  const { boardTitle } = await createBoard(page, {
    columns: ["To Do"],
    cards: { "To Do": ["A"] },
  });
  const saves = countSaves(page);

  async function expectNoSubmit(input: Locator) {
    await input.fill("Composed");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await page.waitForTimeout(500);
    expect(saves()).toBe(0);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Composed");
  }

  const card = await startRename(page, "A", "card");
  await expectNoSubmit(card);
  await card.press("Escape");

  const heading = await startRename(page, "To Do", "column");
  await expectNoSubmit(heading);
  await heading.press("Escape");

  await column(page, "To Do").getByText("A", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Card details" });
  // The dialog focuses Close just after it opens. Typing sooner loses focus and saves.
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  const title = dialog.getByLabel("Card title");
  await expectNoSubmit(title);
  await title.press("Escape");
  await dialog.getByRole("button", { name: "+ Label" }).click();
  const label = dialog.getByLabel("Add label");
  await expectNoSubmit(label);
  await label.press("Escape");
  await expectNoSubmit(dialog.getByLabel("Checklist item", { exact: true }));
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.getByRole("link", { name: /^E2E WS/ }).click();
  await expect(page).toHaveURL(/\/workspaces\/.+\/boards$/);
  await expectNoSubmit(await startRename(page, boardTitle, "board"));
});
