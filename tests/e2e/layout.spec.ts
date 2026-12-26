import AxeBuilder from "@axe-core/playwright";
import {
  devices,
  expect,
  test,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  cardTitles,
  column,
  createBoard,
  dragCardTo,
  failServerActions,
  nextSave,
  pressToDrag,
  signUp,
  waitForDragReady,
} from "./helpers";

async function setUpBoard(
  page: Page,
  columns: string[],
  cards?: Record<string, string[]>,
) {
  await signUp(
    page,
    `e2e-layout-${Date.now()}-${test.info().workerIndex}-${test.info().line}@example.com`,
  );
  return createBoard(page, { columns, cards });
}

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `Card ${index + 1}`);

const cardInput = (page: Page, heading: string) =>
  column(page, heading).getByLabel("Card title");

const cardList = (page: Page, heading: string) =>
  column(page, heading).locator("[data-card-list]");

const scrollTop = (page: Page, heading: string) =>
  cardList(page, heading).evaluate((el) => el.scrollTop);

const pageOverflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    return {
      x: root.scrollWidth - root.clientWidth,
      y: root.scrollHeight - root.clientHeight,
    };
  });

function isSave(request: { method(): string; headers(): object }) {
  return request.method() === "POST" && "next-action" in request.headers();
}

test("the board starts near the top of the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setUpBoard(page, ["To Do"]);

  const box = (await column(page, "To Do").boundingBox())!;
  expect(box.y).toBeLessThan(180);

  await page.getByLabel("Search cards").fill("a");
  await expect(
    page.getByRole("button", { name: "Clear filters" }),
  ).toBeVisible();
  expect((await column(page, "To Do").boundingBox())!.y).toBe(box.y);
});

test("the filters fit a narrow screen", async ({ page }) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["One"] });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByLabel("Search cards").fill("nothing like this");

  const filters = page.getByRole("search", { name: "Filter cards" });
  for (const control of [
    filters.getByLabel("Search cards"),
    filters.getByLabel("Assignee"),
    filters.getByLabel("Due"),
    page.getByRole("button", { name: "Clear filters" }),
    page.getByRole("button", { name: "Activity" }),
    column(page, "To Do").getByText("No matching cards"),
  ]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  expect(await pageOverflow(page)).toEqual({ x: 0, y: 0 });
});

test("a long column scrolls on its own and still takes drops", async ({
  page,
}) => {
  test.slow();
  await setUpBoard(page, ["To Do", "Doing", "Empty"], {
    "To Do": numbered(30),
    Doing: ["Mover"],
  });
  const list = cardList(page, "To Do");

  expect((await pageOverflow(page)).y).toBe(0);
  expect(
    await list.evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeGreaterThan(0);
  // The card just added is brought into view, above the pinned form.
  await expect(page.getByText("Card 30", { exact: true })).toBeInViewport();
  await expect(cardInput(page, "To Do")).toBeInViewport({ ratio: 1 });

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    results.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    ),
  ).toEqual([]);

  // Tabbing through the cards brings the hidden ones into view.
  await list.evaluate((el) => el.scrollTo(0, 0));
  await page.getByRole("button", { name: "Delete Card 29" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByText("Card 30", { exact: true })).toBeInViewport();

  // Into a list that is scrolled.
  let saved = nextSave(page);
  await dragCardTo(page, "Mover", page.getByText("Card 28", { exact: true }));
  const expected = numbered(30);
  expected.splice(27, 0, "Mover");
  await expect(cardTitles(page, "To Do")).toHaveText(expected);
  await saved;

  // Into an empty column.
  saved = nextSave(page);
  await dragCardTo(
    page,
    "Mover",
    column(page, "Empty").getByText("Drop cards here"),
  );
  await expect(cardTitles(page, "Empty")).toHaveText(["Mover"]);
  await saved;

  // A copy of the dropped card glides into place first.
  await expect(page.getByText("Mover", { exact: true })).toHaveCount(1);

  // Holding a card at the bottom edge of a list scrolls it.
  await list.evaluate((el) => el.scrollTo(0, 0));
  const from = (await page.getByText("Mover", { exact: true }).boundingBox())!;
  const to = (await list.boundingBox())!;
  await pressToDrag(page, { x: from.x + 10, y: from.y + 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 5, {
    steps: 15,
  });
  await expect
    .poll(() => scrollTop(page, "To Do"), { timeout: 15_000 })
    .toBeGreaterThan(200);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(cardTitles(page, "Empty")).toHaveText(["Mover"]);

  await page.reload();
  await expect(cardTitles(page, "To Do")).toHaveText(numbered(30));
});

test("every signed-in page has one heading, a theme toggle and sign out", async ({
  page,
}) => {
  const { workspaceName, boardTitle } = await setUpBoard(page, ["To Do"]);

  async function expectHeader(title: string) {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(
      page.getByRole("button", { name: /Switch to .+ mode/ }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  }

  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expectHeader(boardTitle);
  await page.getByRole("link", { name: "Members", exact: true }).click();
  await expectHeader("Members");
  await crumbs.getByRole("link", { name: workspaceName }).click();
  await expectHeader(workspaceName);
  await crumbs.getByRole("link", { name: "Workspaces" }).click();
  await expectHeader("Workspaces");
});

test("a long board title leaves the header controls on a narrow screen", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"]);
  await page.getByRole("link", { name: "Members", exact: true }).waitFor();
  await page.goBack();
  const title = "Quarterly planning and retrospective ".repeat(2).trim();
  await page.getByLabel("Board title").fill(title);
  await page.getByRole("button", { name: "Create board" }).click();
  await page.getByText(title, { exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);

  await page.setViewportSize({ width: 375, height: 700 });
  for (const control of [
    page.getByRole("link", { name: "Members", exact: true }),
    page.getByRole("button", { name: /Switch to .+ mode/ }),
    page.getByRole("button", { name: "Sign out" }),
    page.getByRole("button", { name: "Activity" }),
  ]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  expect(await pageOverflow(page)).toEqual({ x: 0, y: 0 });
});

test("long words stay inside the page and its panels on a narrow screen", async ({
  page,
}) => {
  const word = "Donaudampfschifffahrtselektrizitaetenhauptbetriebswerk";
  const overflow = (locator: Locator) =>
    locator.evaluate((el) => el.scrollWidth - el.clientWidth);
  const email = `e2e-a-rather-long-address-for-one-line-${Date.now()}@example.com`;
  await signUp(page, email);
  const { workspaceName } = await createBoard(page, {
    columns: ["To Do"],
    cards: { "To Do": [word] },
  });
  await page.setViewportSize({ width: 375, height: 667 });

  await page.getByRole("button", { name: `Delete ${word}` }).click();
  const confirm = page.getByRole("dialog", { name: "Delete card?" });
  await expect(confirm).toBeVisible();
  expect.soft(await overflow(confirm), "delete dialog").toBe(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const feed = page.getByRole("log", { name: "Activity feed" });
  await expect(feed.getByText(word)).toBeVisible();
  expect.soft(await overflow(feed), "activity feed").toBe(0);
  await page.getByRole("button", { name: "Close activity feed" }).click();

  await page.getByText(word, { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Card details" });
  await dialog.getByRole("button", { name: "Add a description" }).click();
  await dialog.getByRole("textbox", { name: "Card description" }).fill(word);
  await dialog.getByRole("textbox", { name: "Card description" }).blur();
  await expect(dialog.getByRole("button", { name: word })).toBeVisible();
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Assignee" }).selectOption(email);
  const assignee = dialog.getByRole("button", { name: email });
  await expect(assignee).toBeVisible();
  const avatar = await assignee.getByLabel(email).boundingBox();
  expect.soft(avatar!.width, "avatar is round").toBeCloseTo(avatar!.height, 0);
  await dialog.getByLabel("Checklist item", { exact: true }).fill(word);
  await dialog.getByLabel("Checklist item", { exact: true }).press("Enter");
  await expect(dialog.getByRole("checkbox", { name: word })).toBeVisible();
  expect
    .soft(
      await overflow(dialog.getByRole("region", { name: "Card contents" })),
      "open card",
    )
    .toBe(0);
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: workspaceName }).click();
  await page.getByLabel("Board title").fill(word);
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByText(word, { exact: true })).toBeVisible();
  expect.soft((await pageOverflow(page)).x, "boards page").toBe(0);

  await page.getByRole("link", { name: "Workspaces" }).click();
  await page.getByRole("button", { name: `Invite ${workspaceName}` }).click();
  await expect(page.getByTestId("invite-code")).toBeVisible();
  expect.soft((await pageOverflow(page)).x, "workspaces page").toBe(0);
});

test("adding cards with Enter keeps the input ready and adds each once", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"]);
  const input = cardInput(page, "To Do");

  await input.fill("First");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(input).toBeEditable();

  let saves = 0;
  await page.route(/\/boards\/.+/, async (route) => {
    if (isSave(route.request())) {
      saves += 1;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    await route.fallback();
  });
  await input.fill("Second");
  await input.press("Enter");
  await input.press("Enter");
  await expect(input).not.toBeEditable();
  await expect(input).toBeFocused();

  await expect(input).toHaveValue("");
  await expect(input).toBeEditable();
  await input.pressSequentially("Third");
  await page.waitForTimeout(1500);
  await expect(input).toHaveValue("Third");
  await expect(cardTitles(page, "To Do")).toHaveText(["First", "Second"]);
  expect(saves).toBe(1);
});

test("a card that cannot be added keeps its title", async ({ page }) => {
  await setUpBoard(page, ["To Do"]);
  await failServerActions(page);
  const input = cardInput(page, "To Do");

  await input.fill("Unsaved");
  await input.press("Enter");

  await expect(
    column(page, "To Do")
      .getByRole("alert")
      .filter({ hasText: "Couldn't save" }),
  ).toBeVisible();
  await expect(input).toHaveValue("Unsaved");
  await expect(input).toBeEditable();
});

test("on touch, a sideways swipe scrolls the columns without dragging", async ({
  browser,
}) => {
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    viewport: { width: 412, height: 700 },
  });
  const page = await context.newPage();
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["Swiped"] });

  const row = page.locator("[data-realtime]");
  await row.evaluate((el) => el.scrollTo(0, 0));
  const box = (await page.getByText("Swiped", { exact: true }).boundingBox())!;
  const y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y }],
    });
  await waitForDragReady(page);
  await touch("touchStart", box.x + 150);
  for (let moved = 20; moved <= 140; moved += 20) {
    await touch("touchMove", box.x + 150 - moved);
    expect(await page.getByText("Swiped", { exact: true }).count()).toBe(1);
  }
  await touch("touchEnd");

  await expect
    .poll(() => row.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  await expect(cardTitles(page, "To Do")).toHaveText(["Swiped"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await context.close();
});

test("adding a card scrolls its list and not the row of columns", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 400 });
  await setUpBoard(page, ["A", "B", "C", "D"], { A: ["One", "Two", "Three"] });
  const row = page.locator("[data-realtime]");
  await cardInput(page, "A").fill("Four");
  await row.evaluate((el) => el.scrollTo(120, 0));

  await page.keyboard.press("Enter");
  await expect(cardTitles(page, "A")).toHaveText([
    "One",
    "Two",
    "Three",
    "Four",
  ]);
  await expect(page.getByText("Four", { exact: true })).toBeInViewport();
  await page.waitForTimeout(500);
  expect(await row.evaluate((el) => el.scrollLeft)).toBe(120);
});

test("a card can be dragged to a column that is off screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await setUpBoard(page, ["A", "B", "C", "D"], { A: ["Traveller"] });
  const row = page.locator("[data-realtime]");
  await row.evaluate((el) => el.scrollTo(0, 0));

  const from = (await page
    .getByText("Traveller", { exact: true })
    .boundingBox())!;
  await pressToDrag(page, { x: from.x + 10, y: from.y + 5 });
  await page.mouse.move(895, from.y + 5, { steps: 20 });
  await expect
    .poll(
      () =>
        row.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft),
      { timeout: 15_000 },
    )
    .toBeLessThan(2);
  const target = (await column(page, "D")
    .getByText("Drop cards here")
    .boundingBox())!;
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();

  await expect(cardTitles(page, "D")).toHaveText(["Traveller"]);
});
