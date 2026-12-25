import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import {
  addCard,
  cardTitles,
  column,
  controlRealtime,
  createBoard,
  nextSave,
  setupSharedBoard,
  signUp,
  waitForRealtime,
} from "./helpers";

const DELETED_NOTICE = "This card was deleted.";
const BANNER = "Lost connection to MiniBoard — reconnecting…";

// Each test signs up two users and builds a board before it asserts anything.
test.describe.configure({ timeout: 90_000 });

async function deleteCardAs(page: Page, title: string) {
  await page
    .getByRole("button", { name: `Delete ${title}`, exact: true })
    .click();
  await page.getByRole("button", { name: "Delete card" }).click();
}

async function deleteColumnAs(page: Page, heading: string) {
  await page
    .getByRole("button", { name: `Delete ${heading}`, exact: true })
    .click();
  await page.getByRole("button", { name: "Delete column" }).click();
}

// Counts the board refetches that router.refresh() makes.
function countRefetches(page: Page) {
  const seen = { count: 0 };
  page.on("request", (request) => {
    const headers = request.headers();
    if (
      request.method() === "GET" &&
      headers["rsc"] &&
      !headers["next-router-prefetch"] &&
      request.url().includes("/boards/")
    ) {
      seen.count += 1;
    }
  });
  return seen;
}

// Records whether the banner is ever removed, however briefly.
async function watchBanner(page: Page) {
  await page.evaluate((text) => {
    const state = window as unknown as { bannerDropped: boolean };
    state.bannerDropped = false;
    new MutationObserver(() => {
      if (!document.body.textContent?.includes(text)) {
        state.bannerDropped = true;
      }
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, BANNER);
  return () =>
    page.evaluate(
      () => (window as unknown as { bannerDropped: boolean }).bannerDropped,
    );
}

function connectionBanner(page: Page) {
  return page.getByRole("status").filter({ hasText: BANNER });
}

async function openCard(page: Page, title: string) {
  await page.getByText(title, { exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Card details" }),
  ).toBeVisible();
}

// Next.js keeps its own empty alert region on every page, so filter by text.
function deletedNotice(page: Page) {
  return page.getByRole("alert").filter({ hasText: DELETED_NOTICE });
}

test("a change made while a board is still connecting shows up", async ({
  browser,
}) => {
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );
  let connect!: () => void;
  const held = new Promise<void>((resolve) => (connect = resolve));
  await member.routeWebSocket(/realtime\/v1\/websocket/, async (socket) => {
    await held;
    socket.connectToServer();
  });
  await member.reload();
  await expect(
    member.getByRole("heading", { level: 3, name: "To Do" }),
  ).toBeVisible();

  await addCard(owner, "To Do", "Made Meanwhile");
  // Realtime still delivers a change made just before the join.
  await member.waitForTimeout(2000);
  await expect(member.getByText("Made Meanwhile", { exact: true })).toHaveCount(
    0,
  );
  connect();

  await waitForRealtime(member);
  await expect(
    member.getByText("Made Meanwhile", { exact: true }),
  ).toBeVisible();

  await ownerContext.close();
  await memberContext.close();
});

test("a deleted card disappears for a teammate", async ({ browser }) => {
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );
  await addCard(owner, "To Do", "Short Lived");
  await expect(member.getByText("Short Lived", { exact: true })).toBeVisible();

  await deleteCardAs(owner, "Short Lived");

  await expect(member.getByText("Short Lived", { exact: true })).toHaveCount(
    0,
    {
      timeout: 15_000,
    },
  );
  await expect(deletedNotice(member)).toHaveCount(0);

  await ownerContext.close();
  await memberContext.close();
});

test("a deleted column disappears for a teammate", async ({ browser }) => {
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do", "Doomed"],
  );

  await deleteColumnAs(owner, "Doomed");

  await expect(
    member.getByRole("heading", { level: 3, name: "Doomed" }),
  ).toHaveCount(0, { timeout: 15_000 });

  // The column set changed, so the member resubscribed. Later changes must
  // still arrive on the new subscription.
  await expect(member.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  await addCard(owner, "To Do", "After Delete");
  await expect(cardTitles(member, "To Do")).toHaveText(["After Delete"], {
    timeout: 15_000,
  });

  await ownerContext.close();
  await memberContext.close();
});

for (const { route, remove } of [
  { route: "card", remove: (page: Page) => deleteCardAs(page, "Open Card") },
  { route: "column", remove: (page: Page) => deleteColumnAs(page, "Doomed") },
]) {
  test(`closes the modal with an explanation when a teammate deletes the open card's ${route}`, async ({
    browser,
  }) => {
    const { owner, member, ownerContext, memberContext } =
      await setupSharedBoard(browser, ["To Do", "Doomed"]);
    await addCard(owner, "Doomed", "Open Card");
    await expect(member.getByText("Open Card", { exact: true })).toBeVisible();
    await openCard(member, "Open Card");

    await remove(owner);

    await expect(
      member.getByRole("dialog", { name: "Card details" }),
    ).toHaveCount(0, { timeout: 15_000 });
    await expect(deletedNotice(member)).toBeVisible();
    await expect(deletedNotice(owner)).toHaveCount(0);

    await ownerContext.close();
    await memberContext.close();
  });

  test(`shows no notice to the user who deleted the open card's ${route}`, async ({
    browser,
  }) => {
    const { owner, ownerContext, memberContext } = await setupSharedBoard(
      browser,
      ["To Do", "Doomed"],
    );
    await addCard(owner, "Doomed", "Open Card");

    // Hold the delete and open the card while it is in flight.
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    await owner.route(/\/boards\/.+/, async (request) => {
      if (request.request().headers()["next-action"]) {
        held = true;
        await released;
      }
      await request.fallback();
    });

    await remove(owner);
    await expect.poll(() => held).toBe(true);
    // The confirmation stays up until the delete settles.
    await owner.keyboard.press("Escape");
    const confirmation = owner.getByRole("dialog", { name: /^Delete / });
    await expect(confirmation).toBeVisible();
    // The confirmation covers the board, so the click is sent to the card
    // itself.
    await cardTitles(owner, "Doomed").dispatchEvent("click");
    await expect(
      owner.getByRole("dialog", { name: "Card details" }),
    ).toBeVisible();
    release();

    await expect(
      owner.getByRole("dialog", { name: "Card details" }),
    ).toHaveCount(0, { timeout: 15_000 });
    await expect(owner.getByText("Open Card", { exact: true })).toHaveCount(0);
    // Counted once: a retrying assertion would outwait the notice, which
    // dismisses itself.
    expect(await deletedNotice(owner).count()).toBe(0);

    await ownerContext.close();
    await memberContext.close();
  });
}

test("recovers changes missed while disconnected", async ({ browser }) => {
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );

  const realtime = await controlRealtime(member);
  await member.reload();
  const refetches = countRefetches(member);
  await expect(member.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  const banner = connectionBanner(member);
  await expect(banner).toHaveCount(0);
  // The first connection refetches once, for changes made since the render.
  await member.waitForTimeout(1_000);
  expect(refetches.count).toBe(1);

  await realtime.block();
  await expect(banner).toBeVisible({ timeout: 15_000 });

  await addCard(owner, "To Do", "Missed You");
  await expect(column(member, "To Do").getByText("Missed You")).toHaveCount(0);

  realtime.allow();
  await expect(cardTitles(member, "To Do")).toHaveText(["Missed You"], {
    timeout: 30_000,
  });
  await expect(banner).toHaveCount(0);

  await ownerContext.close();
  await memberContext.close();
});

test("recovers changes missed before the first connection", async ({
  browser,
}) => {
  const { owner, member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );

  const realtime = await controlRealtime(member);
  await realtime.block();
  await member.reload();
  const banner = connectionBanner(member);
  await expect(banner).toBeVisible({ timeout: 15_000 });

  await addCard(owner, "To Do", "Missed You");
  await expect(column(member, "To Do").getByText("Missed You")).toHaveCount(0);

  realtime.allow();
  await expect(cardTitles(member, "To Do")).toHaveText(["Missed You"], {
    timeout: 30_000,
  });
  await expect(banner).toHaveCount(0);

  await ownerContext.close();
  await memberContext.close();
});

test("the banner does not block the header below it", async ({ page }) => {
  await signUp(page, `e2e-banner-${crypto.randomUUID()}@example.com`);
  await createBoard(page, { columns: ["To Do"] });
  await page.setViewportSize({ width: 375, height: 667 });
  const realtime = await controlRealtime(page);
  await realtime.block();
  await page.reload();
  const banner = connectionBanner(page);
  await expect(banner).toBeVisible({ timeout: 15_000 });

  const toggle = page.getByRole("button", { name: /^Switch to .* mode$/ });
  const before = await toggle.getAttribute("aria-label");
  const box = (await toggle.boundingBox())!;
  const cover = (await banner.boundingBox())!;
  expect(cover.x + cover.width).toBeGreaterThan(box.x);
  expect(cover.y + cover.height).toBeGreaterThan(box.y);
  await toggle.click({ timeout: 5_000 });
  await expect(toggle).not.toHaveAttribute("aria-label", before!);
  await expect(banner).toBeVisible();
});

test("keeps the banner up when the columns change while disconnected", async ({
  browser,
}) => {
  const { member, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );

  const realtime = await controlRealtime(member);
  await member.reload();
  await expect(member.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  await realtime.block();
  const banner = connectionBanner(member);
  await expect(banner).toBeVisible({ timeout: 15_000 });
  const bannerDropped = await watchBanner(member);

  // The member's own column arrives through the Server Action response, which
  // restarts the subscription while it is still unreachable.
  await member.getByLabel("Column title").fill("Added Offline");
  await member.getByRole("button", { name: "Create column" }).click();
  await expect(
    member.getByRole("heading", { level: 3, name: "Added Offline" }),
  ).toBeVisible();
  await member.waitForTimeout(1_000);

  expect(await bannerDropped()).toBe(false);
  await expect(banner).toBeVisible();

  realtime.allow();
  await expect(banner).toHaveCount(0, { timeout: 30_000 });

  await ownerContext.close();
  await memberContext.close();
});

// Holds back the live events of one table, so that one can arrive after a later
// save.
async function holdLiveEvents(page: Page, table: string) {
  let browserSide!: WebSocketRoute;
  const held: (string | Buffer)[] = [];
  await page.routeWebSocket(/realtime\/v1\/websocket/, (socket) => {
    browserSide = socket;
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const text = message.toString();
      if (
        text.includes('"commit_timestamp"') &&
        text.includes(`"table":"${table}"`)
      ) {
        held.push(message);
      } else {
        socket.send(message);
      }
    });
  });
  return {
    // Waits for the first held event of this type and returns its release.
    first: async (type: "INSERT" | "UPDATE") => {
      const find = () =>
        held.find((message) => message.toString().includes(`"${type}"`));
      await expect.poll(find, { timeout: 15_000 }).toBeTruthy();
      return () => browserSide.send(find()!);
    },
  };
}

test("a late live event does not undo a saved move", async ({ page }) => {
  const events = await holdLiveEvents(page, "cards");
  await signUp(
    page,
    `e2e-late-${Date.now()}-${test.info().workerIndex}@example.com`,
  );
  await createBoard(page, { columns: ["To Do", "Done"] });
  await waitForRealtime(page);

  await addCard(page, "To Do", "Draft");
  const releaseInsert = await events.first("INSERT");

  const trigger = page.getByRole("button", {
    name: "Actions for Draft",
    exact: true,
  });
  await trigger.click();
  const saved = nextSave(page);
  await page
    .getByRole("menuitem", { name: "Move to Done", exact: true })
    .press("Enter");
  await saved;
  await expect(cardTitles(page, "Done")).toHaveText(["Draft"]);
  await expect(trigger).toBeFocused();

  releaseInsert();

  // Nothing should change, so give the event time to be handled.
  await page.waitForTimeout(500);
  await expect(cardTitles(page, "Done")).toHaveText(["Draft"]);
  await expect(trigger).toBeFocused();
});

// Columns have no version yet, so the board accepts old events (issue #8). Each
// test is marked as an expected failure only just before its last check, so
// that a problem in the steps before it still fails the test.
test.describe("a late live event about a column", () => {
  const headings = (page: Page) => page.getByRole("heading", { level: 3 });

  async function setUp(page: Page, columns: string[]) {
    const events = await holdLiveEvents(page, "columns");
    await signUp(page, `e2e-late-column-${crypto.randomUUID()}@example.com`);
    await createBoard(page, { columns });
    await waitForRealtime(page);
    return events;
  }

  // Records every column title shown, however briefly. The board refetches after
  // a delete, which soon removes a column that came back.
  async function watchHeadings(page: Page) {
    await page.evaluate(() => {
      const state = window as unknown as { shownHeadings: Set<string> };
      state.shownHeadings = new Set();
      const record = () => {
        for (const heading of document.querySelectorAll("h3")) {
          state.shownHeadings.add(heading.textContent ?? "");
        }
      };
      record();
      new MutationObserver(record).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
    return () =>
      page.evaluate(() => [
        ...(window as unknown as { shownHeadings: Set<string> }).shownHeadings,
      ]);
  }

  async function chooseAndSave(page: Page, heading: string, item: string) {
    await page
      .getByRole("button", { name: `Actions for ${heading}`, exact: true })
      .click();
    const saved = nextSave(page);
    await page.getByRole("menuitem", { name: item, exact: true }).click();
    await saved;
  }

  async function rename(page: Page, from: string, to: string) {
    await page
      .getByRole("button", { name: `Actions for ${from}`, exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    const input = page.getByLabel("Rename column");
    await input.fill(to);
    const saved = nextSave(page);
    await input.press("Enter");
    await saved;
  }

  test("does not undo a saved rename", async ({ page }) => {
    const events = await setUp(page, ["Ideas"]);
    await rename(page, "Ideas", "Backlog");
    await expect(headings(page)).toHaveText(["Backlog"]);
    const releaseFirstRename = await events.first("UPDATE");
    await rename(page, "Backlog", "Ready");
    await expect(headings(page)).toHaveText(["Ready"]);

    releaseFirstRename();

    await page.waitForTimeout(500);
    test.fail();
    await expect(headings(page)).toHaveText(["Ready"]);
  });

  test("does not undo a saved reorder", async ({ page }) => {
    const events = await setUp(page, ["One", "Two"]);
    await chooseAndSave(page, "One", "Move right");
    await expect(headings(page)).toHaveText(["Two", "One"]);
    const releaseFirstMove = await events.first("UPDATE");
    await chooseAndSave(page, "One", "Move left");
    await expect(headings(page)).toHaveText(["One", "Two"]);

    releaseFirstMove();

    await page.waitForTimeout(500);
    test.fail();
    await expect(headings(page)).toHaveText(["One", "Two"]);
  });

  test("does not bring back a deleted column", async ({ page }) => {
    const events = await setUp(page, ["Keep", "Ideas"]);
    await rename(page, "Ideas", "Doomed");
    await expect(headings(page)).toHaveText(["Keep", "Doomed"]);
    const releaseRename = await events.first("UPDATE");
    const saved = nextSave(page);
    await deleteColumnAs(page, "Doomed");
    await saved;
    await expect(headings(page)).toHaveText(["Keep"]);
    // Deleting a column restarts the subscription.
    await waitForRealtime(page);
    const shown = await watchHeadings(page);

    releaseRename();

    await page.waitForTimeout(1_000);
    test.fail();
    expect(await shown()).toEqual(["Keep"]);
  });
});
