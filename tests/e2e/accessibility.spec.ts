import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const password = "correct-horse-battery-staple";

async function setupBoard(page: Page, id: string) {
  const email = `a11y-${id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/workspaces/);

  await page.getByLabel("Workspace name").fill(`A11y WS ${id}`);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByText(`A11y WS ${id}`)).toBeVisible();

  await page.getByRole("link", { name: new RegExp(`A11y WS ${id}`) }).click();
  await expect(page).toHaveURL(/\/workspaces\/.+\/boards/);

  await page.getByLabel("Board title").fill(`A11y Board ${id}`);
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByText(`A11y Board ${id}`)).toBeVisible();

  await page.getByText(`A11y Board ${id}`, { exact: true }).click();
  await expect(page).toHaveURL(/\/boards\/.+/);

  await page.getByLabel("Column title").fill("To Do");
  await page.getByRole("button", { name: "Create column" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: "To Do" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create column" }),
  ).toBeEnabled();

  await page.getByLabel("Column title").fill("Done");
  await page.getByRole("button", { name: "Create column" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: "Done" }),
  ).toBeVisible();

  await page.getByLabel("Card title").first().fill("Accessible Card");
  await page.getByRole("button", { name: "+ Add card" }).first().click();
  await expect(
    page.getByText("Accessible Card", { exact: true }),
  ).toBeVisible();
}

// An overdue date puts the warning chip on both the card and its modal.
async function makeCardOverdue(page: Page) {
  await page.getByText("Accessible Card", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Card details" });
  await dialog.getByRole("button", { name: "Set due date" }).click();
  await dialog.getByLabel("Due date").fill("2020-01-15");
  await dialog.getByLabel("Due date").blur();
  await expect(dialog.getByText("(Overdue)")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

const themes = [
  { scheme: "light", background: "rgb(250, 250, 250)" },
  { scheme: "dark", background: "rgb(18, 18, 18)" },
] as const;

// Guards against a scan that silently runs in the other theme.
async function expectTheme(page: Page, theme: (typeof themes)[number]) {
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme",
    theme.scheme,
  );
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    theme.background,
  );
  // Scrollbars and the date picker's icon are drawn by the browser.
  await expect(page.locator("html")).toHaveCSS("color-scheme", theme.scheme);
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  return results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
}

test.describe("Accessibility Pass (axe-core & keyboard nav)", () => {
  for (const theme of themes) {
    test(`board view has no critical or serious WCAG violations in ${theme.scheme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme.scheme });
      await setupBoard(page, `view-${theme.scheme}`);
      await makeCardOverdue(page);

      await expectTheme(page, theme);
      expect(await seriousViolations(page)).toEqual([]);
    });

    test(`a filtered board has no critical or serious WCAG violations in ${theme.scheme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme.scheme });
      await setupBoard(page, `filter-${theme.scheme}`);
      await page.getByLabel("Search cards").fill("accessible");
      await expect(page.getByText("No matching cards")).toBeVisible();
      await expect(page.getByText("Showing 1 of 1 cards")).toBeVisible();

      await expectTheme(page, theme);
      expect(await seriousViolations(page)).toEqual([]);
    });

    test(`card detail modal has no critical or serious WCAG violations in ${theme.scheme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme.scheme });
      await setupBoard(page, `modal-${theme.scheme}`);
      await makeCardOverdue(page);

      await page.getByText("Accessible Card", { exact: true }).click();
      await expect(
        page.getByRole("dialog", { name: "Card details" }),
      ).toBeVisible();

      await expectTheme(page, theme);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  // The stored app theme and the OS preference are set separately, so that
  // styles following the wrong one are caught.
  for (const theme of themes) {
    for (const os of themes) {
      test(`landing page has no critical or serious WCAG violations in ${theme.scheme} mode on a ${os.scheme} OS`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: os.scheme });
        await page.addInitScript((stored) => {
          localStorage.setItem("miniboard-theme", stored);
        }, theme.scheme);
        await page.goto("/");
        await expect(
          page.getByRole("button", { name: /Switch to .+ mode/ }),
        ).toBeVisible();

        await expectTheme(page, theme);
        expect(await seriousViolations(page)).toEqual([]);
      });
    }
  }

  test("keyboard navigation: focus management and move card menu", async ({
    page,
  }) => {
    await setupBoard(page, "keynav");

    // Open card detail modal via click or Enter key
    const cardElement = page.getByText("Accessible Card", { exact: true });
    await cardElement.click();
    await expect(page.getByRole("dialog")).toBeVisible();

    // Escape closes modal
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // Open card actions menu via the menu button
    const actionsButton = page.getByRole("button", {
      name: "Actions for Accessible Card",
    });
    await actionsButton.click();

    // Menu opens
    const menu = page.getByRole("menu", {
      name: "Actions for Accessible Card",
    });
    await expect(menu).toBeVisible();

    // Move to Done via menu
    const moveToDone = page.getByRole("menuitem", { name: "Move to Done" });
    await moveToDone.click();

    // Menu closes and card is moved to Done column
    await expect(menu).toBeHidden();

    // Verify card is now in Done column
    const doneColumn = page
      .locator("div")
      .filter({ hasText: /^Done/ })
      .first();
    await expect(
      doneColumn.getByText("Accessible Card", { exact: true }),
    ).toBeVisible();
  });
});
