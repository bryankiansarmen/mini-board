import { expect, test, type Page, type Route } from "@playwright/test";
import {
  cardTitles,
  createBoard,
  dragCardTo,
  failServerActions,
  signUp,
} from "./helpers";

// Holds each Server Action request from a board page until releaseNext() is
// called for it, then hands it on to any earlier route or the network.
async function holdServerActions(page: Page) {
  const held: (() => void)[] = [];
  const handler = async (route: Route) => {
    const request = route.request();
    if (request.method() === "POST" && request.headers()["next-action"]) {
      await new Promise<void>((resolve) => held.push(resolve));
    }
    await route.fallback();
  };
  await page.route(/\/boards\/.+/, handler);
  return {
    releaseNext: async () => {
      await expect.poll(() => held.length).toBeGreaterThan(0);
      held.shift()!();
    },
  };
}

async function setUpBoard(
  page: Page,
  columns: string[],
  cards?: Record<string, string[]>,
) {
  await signUp(
    page,
    `e2e-moves-${Date.now()}-${test.info().workerIndex}-${test.info().line}@example.com`,
  );
  await createBoard(page, { columns, cards });
}

// Counts the requests that render the board, a Server Action or an RSC fetch,
// from the call until two seconds after `act` has settled. Prefetches do not
// count.
async function boardRequestsDuring(page: Page, act: () => Promise<void>) {
  // Setting up leaves refetches behind, and each new column restarts the
  // subscription, which refetches. A reload with a live subscription is quiet.
  await page.reload();
  const live = page.locator('[data-realtime="SUBSCRIBED"]');
  await expect(live).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2000);

  const requests: string[] = [];
  page.on("request", (request) => {
    const headers = request.headers();
    if (!new URL(request.url()).pathname.startsWith("/boards/")) return;
    if (headers["next-router-prefetch"]) return;
    if (headers["next-router-segment-prefetch"]) return;
    if (headers["next-action"]) requests.push("action");
    else if (headers["rsc"]) requests.push("rsc");
  });
  await act();
  await page.waitForTimeout(2000);
  // A reconnect would have added a refetch of its own.
  await expect(live).toBeVisible();
  return requests;
}

async function chooseFromMenu(page: Page, subject: string, item: string) {
  await page.getByRole("button", { name: `Actions for ${subject}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("reordering within a column shows immediately", async ({ page }) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["One", "Two", "Three"] });
  // Late Realtime echoes of the setup inserts would re-sort the list and hide
  // a missing optimistic sort, so start from a clean page load.
  await page.reload();
  await expect(page.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  const hold = await holdServerActions(page);

  await dragCardTo(
    page,
    "Three",
    page.getByText("One", { exact: true }),
  );

  await expect(cardTitles(page, "To Do")).toHaveText(["Three", "One", "Two"]);
  await hold.releaseNext();
});

test("a failed column move rolls back and shows a toast", async ({ page }) => {
  await setUpBoard(page, ["To Do", "Done"]);
  await failServerActions(page);

  await chooseFromMenu(page, "To Do", "Move right");

  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn't reorder column" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 3 })).toHaveText([
    "To Do",
    "Done",
  ]);
});

test("one failed move does not undo another", async ({ page }) => {
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["A", "B"] });
  await failServerActions(page, { times: 1 });
  // Registered last so it runs first: A's save cannot fail until B has moved.
  const hold = await holdServerActions(page);

  await chooseFromMenu(page, "A", "Move to Done");
  await chooseFromMenu(page, "B", "Move to Done");
  await expect(cardTitles(page, "Done")).toHaveText(["A", "B"]);

  // B's save stays held, so what follows is this client's own state and not a
  // server refresh that would repair a wrong rollback.
  await hold.releaseNext();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn't move card" }),
  ).toBeVisible();
  await expect(cardTitles(page, "To Do")).toHaveText(["A"]);
  await expect(cardTitles(page, "Done")).toHaveText(["B"]);

  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.request().headers()["next-action"] !== undefined,
  );
  await hold.releaseNext();
  await (await saved).finished();
  await page.reload();
  await expect(cardTitles(page, "To Do")).toHaveText(["A"]);
  await expect(cardTitles(page, "Done")).toHaveText(["B"]);
});

test("a card moved twice returns to its saved column when both saves fail", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Doing", "Done"], { "To Do": ["A"] });
  await failServerActions(page);
  const hold = await holdServerActions(page);

  await chooseFromMenu(page, "A", "Move to Doing");
  await chooseFromMenu(page, "A", "Move to Done");
  await expect(cardTitles(page, "Done")).toHaveText(["A"]);

  await hold.releaseNext();
  await hold.releaseNext();

  await expect(cardTitles(page, "To Do")).toHaveText(["A"]);
  await expect(cardTitles(page, "Doing")).toHaveText([]);
});

test("a column moved twice returns to its saved place when both saves fail", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Doing", "Done"]);
  await failServerActions(page);
  const hold = await holdServerActions(page);
  const headings = page.getByRole("heading", { level: 3 });

  await chooseFromMenu(page, "To Do", "Move right");
  await chooseFromMenu(page, "To Do", "Move right");
  await expect(headings).toHaveText(["Doing", "Done", "To Do"]);

  await hold.releaseNext();
  await hold.releaseNext();

  await expect(headings).toHaveText(["To Do", "Doing", "Done"]);
});

test("one card rename makes one server request", async ({ page }) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["Draft"] });

  const requests = await boardRequestsDuring(page, async () => {
    await page.getByText("Draft", { exact: true }).dblclick();
    const input = page.getByRole("textbox", { name: "Rename card" });
    await input.fill("Final");
    await input.press("Enter");
    await expect(input).toHaveCount(0);
    await expect(cardTitles(page, "To Do")).toHaveText(["Final"]);
  });

  expect(requests).toEqual(["action"]);
});

test("one card move makes one server request", async ({ page }) => {
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["A"] });

  const requests = await boardRequestsDuring(page, async () => {
    await chooseFromMenu(page, "A", "Move to Done");
    await expect(cardTitles(page, "Done")).toHaveText(["A"]);
  });

  expect(requests).toEqual(["action"]);
});

// Nothing else brings the second card back if the first save's render, which
// predates the second move, reaches the screen.
test("a second move stays put while the first one saves", async ({ page }) => {
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["A", "B"] });
  const hold = await holdServerActions(page);
  await chooseFromMenu(page, "A", "Move to Done");
  await chooseFromMenu(page, "B", "Move to Done");
  await expect(cardTitles(page, "Done")).toHaveText(["A", "B"]);

  const saved = page.waitForResponse(
    (response) =>
      response.request().headers()["next-action"] !== undefined,
  );
  await hold.releaseNext();
  await (await saved).finished();
  await page.waitForTimeout(1000);
  expect(await cardTitles(page, "Done").allTextContents()).toEqual(["A", "B"]);

  await hold.releaseNext();
});

// The drag context numbers itself unless it is given an id, and the server's
// count runs ahead of the browser's with every board it renders.
test("the server and the browser render the same board markup", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["A"] });
  const mismatches: string[] = [];
  page.on("console", (message) => {
    if (/hydrat/i.test(message.text())) mismatches.push(message.text());
  });

  for (let load = 0; load < 2; load += 1) {
    await page.reload();
    await expect(page.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
      timeout: 15_000,
    });
  }

  expect(mismatches).toEqual([]);
});
