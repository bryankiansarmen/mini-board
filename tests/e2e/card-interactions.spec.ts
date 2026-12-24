import { devices, expect, test, type Page } from "@playwright/test";
import {
  cardTitles,
  column,
  createBoard,
  failServerActions,
  signUp,
} from "./helpers";

async function setUpBoard(
  page: Page,
  columns: string[],
  cards?: Record<string, string[]>,
) {
  await signUp(
    page,
    `e2e-interactions-${Date.now()}-${test.info().workerIndex}-${test.info().line}@example.com`,
  );
  await createBoard(page, { columns, cards });
}

function trigger(page: Page, subject: string) {
  return page.getByRole("button", {
    name: `Actions for ${subject}`,
    exact: true,
  });
}

function menuItem(page: Page, name: string) {
  return page.getByRole("menuitem", { name, exact: true });
}

function cardDialog(page: Page) {
  return page.getByRole("dialog", { name: "Card details" });
}

function nextSave(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.request().headers()["next-action"] !== undefined,
  );
}

const sixCards = ["One", "Two", "Three", "Four", "Five", "Six"];

test("the menu of the last card in a long column is fully visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  // Each column adds a menu item, which makes the menu taller than what is left
  // of the board under the card.
  await setUpBoard(page, ["To Do", "Doing", "Review", "Test", "Done"], {
    "To Do": sixCards,
  });
  const menu = page.getByRole("menu", { name: "Actions for Six" });

  // At the bottom edge of the window there is only room above the trigger.
  await trigger(page, "Six").evaluate((el) => el.scrollIntoView(false));
  await trigger(page, "Six").click();
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");

  // With room below, the menu extends past the end of the column.
  await page.setViewportSize({ width: 1280, height: 1200 });
  await trigger(page, "Six").click();
  await expect(menu).toBeInViewport({ ratio: 1 });
});

test("cards can be reordered by keyboard and the order persists", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["One", "Two", "Three"] });
  const three = trigger(page, "Three");
  await three.focus();

  for (const order of [
    ["One", "Three", "Two"],
    ["Three", "One", "Two"],
  ]) {
    const saved = nextSave(page);
    await page.keyboard.press("Enter");
    await expect(menuItem(page, "Open details")).toBeFocused();
    await expect(cardDialog(page)).toHaveCount(0);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(menuItem(page, "Move up")).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(cardTitles(page, "To Do")).toHaveText(order);
    await (await saved).finished();
    // Still there after the save has re-rendered the board, ready to repeat.
    await expect(three).toBeFocused();
  }

  // Now first, so Move up is skipped and Move down follows Rename.
  const saved = nextSave(page);
  await page.keyboard.press("Space");
  await expect(menuItem(page, "Move up")).toBeDisabled();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menuItem(page, "Move down")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cardTitles(page, "To Do")).toHaveText(["One", "Three", "Two"]);
  await (await saved).finished();
  await expect(three).toBeFocused();

  await page.reload();
  await expect(cardTitles(page, "To Do")).toHaveText(["One", "Three", "Two"]);
});

test("the menu lists its actions in order and follows the keyboard", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["Only"] });
  const only = trigger(page, "Only");
  const menu = page.getByRole("menu", { name: "Actions for Only" });

  await only.click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Open details",
    "Rename",
    "Move up",
    "Move down",
    "Move to To Do (current)",
    "Move to Done",
    "Delete card",
  ]);

  await page.keyboard.press("End");
  await expect(menuItem(page, "Delete card")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menuItem(page, "Open details")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menuItem(page, "Delete card")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(menuItem(page, "Open details")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(only).toBeFocused();

  // Tab moves on from the trigger, not from the end of the page.
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete Only" })).toBeFocused();

  // A click outside only closes the menu, even over a card.
  await only.click();
  const box = (await page.getByText("Only", { exact: true }).boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + 5);
  await expect(menu).toHaveCount(0);
  await expect(cardDialog(page)).toHaveCount(0);

  await trigger(page, "To Do").click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Rename",
    "Move left",
    "Move right",
    "Delete column",
  ]);
});

test("the menu closes on scroll, but not on the scroll that reached it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await setUpBoard(page, ["To Do"], { "To Do": sixCards });
  const menu = page.getByRole("menu", { name: "Actions for Six" });

  const list = column(page, "To Do").locator("[data-card-list]");
  await list.evaluate((el) => el.scrollTo(0, 0));
  // Scrolls and opens in one task, so the scroll event arrives afterwards.
  await trigger(page, "Six").evaluate((el: HTMLElement) => {
    el.scrollIntoView({ block: "center" });
    el.click();
  });
  await page.waitForTimeout(300);
  await expect(menu).toBeVisible();
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

  await page.mouse.wheel(0, -150);
  await expect(menu).toHaveCount(0);

  // The wheel above lands on the menu's backdrop and scrolls nothing. These
  // move the containers themselves, as the keyboard or a script would.
  await trigger(page, "Six").click();
  await expect(menu).toBeVisible();
  const down = await list.evaluate((el) => {
    const before = el.scrollTop;
    el.scrollTop = before > 0 ? 0 : el.scrollHeight;
    return { before, after: el.scrollTop };
  });
  expect(down.after).not.toBe(down.before);
  await expect(menu).toHaveCount(0);

  // Narrow enough for the column row to have somewhere to go.
  await page.setViewportSize({ width: 500, height: 500 });
  const row = page.locator("[data-realtime]");
  await row.evaluate((el) => el.scrollTo(0, 0));
  await trigger(page, "Six").click();
  await expect(menu).toBeVisible();
  const across = await row.evaluate((el) => {
    const before = el.scrollLeft;
    el.scrollLeft = before + 50;
    return { before, after: el.scrollLeft };
  });
  expect(across.after).toBeGreaterThan(across.before);
  await expect(menu).toHaveCount(0);
});

test("choosing Rename or Delete leaves focus where the action put it", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["Draft"] });
  const input = page.getByRole("textbox", { name: "Rename card" });

  await trigger(page, "Draft").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Draft");

  // Escape drops the edit without saving it.
  const actions: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["next-action"]) actions.push(request.url());
  });
  await input.fill("Discarded");
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(cardTitles(page, "To Do")).toHaveText(["Draft"]);
  expect(actions).toEqual([]);

  await trigger(page, "Draft").click();
  await menuItem(page, "Delete card").click();
  const confirm = page.getByRole("dialog", { name: "Delete card?" });
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(trigger(page, "Draft")).toBeFocused();

  await trigger(page, "To Do").click();
  await menuItem(page, "Rename").click();
  await expect(
    page.getByRole("textbox", { name: "Rename column" }),
  ).toBeFocused();
});

test("moving a card to another column takes the focus along", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["Draft"] });

  await trigger(page, "Draft").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await expect(menuItem(page, "Move to Done")).toBeFocused();
  const saved = nextSave(page);
  await page.keyboard.press("Enter");

  await expect(cardTitles(page, "Done")).toHaveText(["Draft"]);
  await expect(trigger(page, "Draft")).toBeFocused();
  await (await saved).finished();
  // A menu opened by the same key press gets time to show before the check.
  await page.waitForTimeout(500);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger(page, "Draft")).toBeFocused();
});

test("a rename ended by key returns to the menu, one ended by leaving does not", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["Draft"] });
  const input = page.getByRole("textbox", { name: "Rename card" });
  const rename = async (title: string) => {
    await trigger(page, title).click();
    await menuItem(page, "Rename").click();
  };
  const expectOnTrigger = async (title: string) => {
    await expect(input).toHaveCount(0);
    await expect(trigger(page, title)).toBeFocused();
    await page.waitForTimeout(500);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(trigger(page, title)).toBeFocused();
  };

  await rename("Draft");
  await input.fill("Dropped");
  await input.press("Escape");
  await expectOnTrigger("Draft");

  await rename("Draft");
  await input.press("Enter");
  await expectOnTrigger("Draft");

  await rename("Draft");
  await input.fill("Final");
  await input.press("Enter");
  await expectOnTrigger("Final");

  // Refused by Enter first, so that only the leaving can count as the end.
  await rename("Final");
  await input.fill("");
  await input.press("Enter");
  await expect(column(page, "To Do").getByRole("alert")).toBeVisible();
  await input.fill("Left");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(cardTitles(page, "To Do")).toHaveText(["Left"]);
  await expect(input).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(trigger(page, "Left")).not.toBeFocused();
});

test("a rename that cannot be saved keeps the text", async ({ page }) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["Draft"] });
  await failServerActions(page);

  await trigger(page, "Draft").click();
  await menuItem(page, "Rename").click();
  const input = page.getByRole("textbox", { name: "Rename card" });
  await input.fill("Final");
  await input.press("Enter");

  await expect(
    column(page, "To Do").getByRole("alert").filter({ hasText: "Couldn't save" }),
  ).toBeVisible();
  await expect(input).toHaveValue("Final");
});

test("a card opens on the first click and stays open on a second", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["Quick"] });

  await page.getByText("Quick", { exact: true }).dblclick();
  await expect(cardDialog(page)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(cardDialog(page)).toBeVisible();
  await expect(page.getByLabel("Rename card")).toHaveCount(0);
});

test("dragging from the actions buttons does not move the card", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["Still"] });
  const target = (await column(page, "Done").boundingBox())!;

  for (const name of ["Actions for Still", "Delete Still"]) {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + 100, target.y + 80, { steps: 10 });
    // The drag ghost would be a second copy of the title.
    await expect(page.getByText("Still", { exact: true })).toHaveCount(1);
    await page.mouse.up();
  }
  await expect(cardTitles(page, "To Do")).toHaveText(["Still"]);
});

test("on touch, actions are visible and a swipe does not drag", async ({
  browser,
}) => {
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    // Short enough that the board has to scroll.
    viewport: { width: 412, height: 500 },
  });
  const page = await context.newPage();
  await setUpBoard(page, ["To Do"], { "To Do": sixCards });

  await expect(trigger(page, "One")).toHaveCSS("opacity", "1");
  await expect(trigger(page, "To Do")).toHaveCSS("opacity", "1");
  await expect(page.getByRole("button", { name: "Delete One" })).toHaveCSS(
    "opacity",
    "1",
  );

  // Before the swipe, because the browser ignores the first tap after one.
  await trigger(page, "Three").tap();
  await expect(menuItem(page, "Move up")).toBeVisible();
  await expect(cardDialog(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  const actions: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["next-action"]) actions.push(request.url());
  });
  const three = page.getByText("Three", { exact: true });
  await three.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const list = column(page, "To Do").locator("[data-card-list]");
  const scrolled = () => list.evaluate((el) => el.scrollTop);
  const before = await scrolled();
  const box = (await three.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  const cdp = await context.newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at === undefined ? [] : [{ x, y: at }],
    });
  await touch("touchStart", y);
  for (let moved = 15; moved <= 120; moved += 15) {
    await touch("touchMove", y + moved);
    expect(await page.getByText("Three", { exact: true }).count()).toBe(1);
  }
  await touch("touchEnd");

  // The list scrolled, so the swipe did reach it.
  await expect.poll(scrolled).toBeLessThan(before);
  await page.waitForTimeout(500);
  await expect(cardTitles(page, "To Do")).toHaveText(sixCards);
  await expect(cardDialog(page)).toHaveCount(0);
  expect(actions).toEqual([]);

  await context.close();
});

test("a card shows its checklist progress and comment count", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["Busy", "Idle"] });
  await page.getByText("Busy", { exact: true }).click();
  const dialog = cardDialog(page);

  for (const item of ["First", "Second"]) {
    await dialog
      .getByLabel("Checklist item", { exact: true })
      .fill(item);
    await dialog
      .getByLabel("Checklist item", { exact: true })
      .press("Enter");
    await expect(dialog.getByText(item, { exact: true })).toBeVisible();
  }
  await dialog.getByRole("checkbox").first().click();
  await expect(dialog.getByRole("checkbox").first()).toBeChecked();
  await dialog
    .getByLabel("Add comment", { exact: true })
    .fill("Looks good");
  await dialog
    .getByLabel("Add comment", { exact: true })
    .press("Control+Enter");
  await expect(dialog.getByText("Looks good", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  const card = column(page, "To Do");
  const checklist = card.getByLabel("1 of 2 checklist items done");
  const comments = card.getByLabel("1 comment", { exact: true });
  await expect(checklist).toHaveText("1/2");
  await expect(comments).toHaveText("1");

  // Exactly one of each: a card without either shows no badge.
  await page.reload();
  await expect(checklist).toHaveText("1/2");
  await expect(comments).toHaveText("1");
  await expect(card.getByRole("img")).toHaveCount(2);
});
