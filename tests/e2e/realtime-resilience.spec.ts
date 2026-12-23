import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { addCard, cardTitles, column, setupSharedBoard } from "./helpers";

const DELETED_NOTICE = "This card was deleted.";
const BANNER = "Lost connection to MiniBoard — reconnecting…";

// Each test signs up two users and builds a board before it asserts anything.
test.describe.configure({ timeout: 90_000 });

async function deleteCardAs(page: Page, title: string) {
  await page.getByRole("button", { name: `Delete ${title}`, exact: true }).click();
  await page.getByRole("button", { name: "Delete card" }).click();
}

async function deleteColumnAs(page: Page, heading: string) {
  await page
    .getByRole("button", { name: `Delete ${heading}`, exact: true })
    .click();
  await page.getByRole("button", { name: "Delete column" }).click();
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

test("a deleted card disappears for a teammate", async ({ browser }) => {
  const { owner, member, ownerContext, memberContext } =
    await setupSharedBoard(browser, ["To Do"]);
  await addCard(owner, "To Do", "Short Lived");
  await expect(member.getByText("Short Lived", { exact: true })).toBeVisible();

  await deleteCardAs(owner, "Short Lived");

  await expect(member.getByText("Short Lived", { exact: true })).toHaveCount(0, {
    timeout: 15_000,
  });
  await expect(deletedNotice(member)).toHaveCount(0);

  await ownerContext.close();
  await memberContext.close();
});

test("a deleted column disappears for a teammate", async ({ browser }) => {
  const { owner, member, ownerContext, memberContext } =
    await setupSharedBoard(browser, ["To Do", "Doomed"]);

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

    // Hold the delete so the card can still be opened while it is in flight,
    // by dismissing the confirmation with Escape.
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
    await owner.keyboard.press("Escape");
    await openCard(owner, "Open Card");
    release();

    await expect(
      owner.getByRole("dialog", { name: "Card details" }),
    ).toHaveCount(0, { timeout: 15_000 });
    await expect(owner.getByText("Open Card", { exact: true })).toHaveCount(0);
    await expect(deletedNotice(owner)).toHaveCount(0);

    await ownerContext.close();
    await memberContext.close();
  });
}

test("recovers changes missed while disconnected", async ({ browser }) => {
  const { owner, member, ownerContext, memberContext } =
    await setupSharedBoard(browser, ["To Do"]);

  // Routing only applies to sockets opened afterwards, hence the reload.
  let offline = false;
  const sockets: WebSocketRoute[] = [];
  await member.routeWebSocket(/realtime\/v1\/websocket/, (socket) => {
    if (offline) {
      void socket.close({ code: 4000 });
      return;
    }
    socket.connectToServer();
    sockets.push(socket);
  });
  await member.reload();
  await expect(member.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  const banner = member.getByRole("status").filter({ hasText: BANNER });
  await expect(banner).toHaveCount(0);

  offline = true;
  await Promise.all(sockets.map((socket) => socket.close({ code: 4000 })));
  await expect(banner).toBeVisible({ timeout: 15_000 });

  await addCard(owner, "To Do", "Missed You");
  await expect(column(member, "To Do").getByText("Missed You")).toHaveCount(0);

  offline = false;
  await expect(cardTitles(member, "To Do")).toHaveText(["Missed You"], {
    timeout: 30_000,
  });
  await expect(banner).toHaveCount(0);

  await ownerContext.close();
  await memberContext.close();
});
