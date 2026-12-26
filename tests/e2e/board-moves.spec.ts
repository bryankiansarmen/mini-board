import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { connectDatabase, sql } from "./database";
import {
  cardTitles,
  column,
  createBoard,
  dragCardTo,
  failServerActions,
  holdLiveEvents,
  nextSave,
  pressToDrag,
  signUp,
  waitForDragReady,
} from "./helpers";

// Holds each Server Action request from a board page until releaseNext() is
// called for it, then hands it on to any earlier route or the network.
// dropNext() makes the request fail instead.
async function holdServerActions(page: Page) {
  const held: ((drop: boolean) => void)[] = [];
  const handler = async (route: Route) => {
    const request = route.request();
    if (request.method() === "POST" && request.headers()["next-action"]) {
      if (await new Promise<boolean>((resolve) => held.push(resolve))) {
        await route.abort();
        return;
      }
    }
    await route.fallback();
  };
  await page.route(/\/boards\/.+/, handler);
  const waitForNext = () =>
    expect.poll(() => held.length, { timeout: 15_000 }).toBeGreaterThan(0);
  return {
    waitForNext,
    releaseNext: async () => {
      await waitForNext();
      held.shift()!(false);
    },
    dropNext: async () => {
      await waitForNext();
      held.shift()!(true);
    },
    count: () => held.length,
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
  // subscription, which refetches. A reloaded page refetches once, when its
  // subscription goes live, and is quiet after that.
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

  await dragCardTo(page, "Three", page.getByText("One", { exact: true }));

  await expect(cardTitles(page, "To Do")).toHaveText(["Three", "One", "Two"]);
  await hold.releaseNext();
});

// Reloads the page and presses the mouse on a card or column, after the render that
// makes it draggable and before the one that registers their drop targets. dnd-kit's
// touch sensor adds a listener to the window between the two. That moment is too
// short to time a real press to.
async function pressBeforeDropTargets(page: Page, title: string) {
  await page.addInitScript((title) => {
    const listen = window.addEventListener;
    window.addEventListener = function (
      this: Window,
      ...args: Parameters<typeof listen>
    ) {
      const handle = [
        ...document.querySelectorAll("[data-card-id] p, h3"),
      ].find((element) => element.textContent === title);
      // React marks the elements it has taken over. A press before that would
      // reach plain HTML, and prove nothing.
      const interactive =
        handle && Object.keys(handle).some((key) => key.startsWith("__react"));
      if (args[0] === "touchmove" && interactive) {
        window.addEventListener = listen;
        const { x, y } = handle.getBoundingClientRect();
        handle.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            clientX: x + 5,
            clientY: y + 5,
          }),
        );
        const ready = document.querySelector('[data-drag-ready="true"]');
        Object.assign(window, { pressedEarly: !ready });
      }
      Reflect.apply(listen, this, args);
    } as typeof listen;
  }, title);
  await page.reload();
  await waitForDragReady(page);
  expect(
    await page.evaluate(
      () => (window as unknown as { pressedEarly?: boolean }).pressedEarly,
    ),
  ).toBe(true);
}

test("a card can't be picked up before the board can take the drop", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["One", "Two", "Three"] });
  await pressBeforeDropTargets(page, "Three");

  const three = page.getByText("Three", { exact: true });
  const box = (await three.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y - 30, { steps: 5 });
  // Time for a drag to show. Its ghost would be a second copy of the title.
  await page.waitForTimeout(500);
  await expect(three).toHaveCount(1);

  await dragCardTo(page, "Three", page.getByText("One", { exact: true }));
  await expect(cardTitles(page, "To Do")).toHaveText(["Three", "One", "Two"]);
});

test("a column can't be picked up before the board can take the drop", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Done"]);
  await pressBeforeDropTargets(page, "Done");

  const headings = page.getByRole("heading", { level: 3 });
  const target = (await headings.first().boundingBox())!;
  await page.mouse.move(target.x + 10, target.y + 5, { steps: 15 });
  await page.mouse.up();
  // Time for a drop to show.
  await page.waitForTimeout(500);
  await expect(headings).toHaveText(["To Do", "Done"]);
});

// The cards are not reloaded first: ones added since the page loaded come after
// their column in the order that drop targets were added.
test("a card just added takes drops, and so do the gap and the space around it", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Doing"], {
    "To Do": ["One", "Two", "Three"],
    Doing: ["Mover"],
  });
  const card = (title: string) => page.getByText(title, { exact: true });

  // A copy of the dropped card glides into place, and cards measured before it
  // has gone may still be moving themselves.
  async function dropOn(title: string, target: Locator) {
    await dragCardTo(page, title, target);
    await expect(card(title)).toHaveCount(1);
  }

  // On the middle card.
  await dropOn("Mover", card("Two"));
  await expect(cardTitles(page, "To Do")).toHaveText([
    "One",
    "Mover",
    "Two",
    "Three",
  ]);

  // On the only card of a column.
  await dropOn("Three", column(page, "Doing").getByText("Drop cards here"));
  await expect(cardTitles(page, "Doing")).toHaveText(["Three"]);
  await dropOn("Mover", card("Three"));
  await expect(cardTitles(page, "Doing")).toHaveText(["Mover", "Three"]);

  // In the gap between two cards, found by a pointer that is over neither.
  // Hovering waits for the cards to stop moving before they are measured.
  await card("Mover").hover();
  const above = (await card("One").locator("xpath=..").boundingBox())!;
  const below = (await card("Two").locator("xpath=..").boundingBox())!;
  const from = (await card("Mover").boundingBox())!;
  await pressToDrag(page, { x: from.x + 10, y: from.y + 5 });
  await page.mouse.move(
    above.x + above.width / 2,
    (above.y + above.height + below.y) / 2,
    { steps: 15 },
  );
  await page.mouse.up();
  await expect(card("Mover")).toHaveCount(1);
  await expect(cardTitles(page, "To Do")).toHaveText(["One", "Mover", "Two"]);

  // On the form below the last card, and on the header.
  await dropOn(
    "Mover",
    column(page, "Doing").getByRole("button", { name: "+ Add card" }),
  );
  await expect(cardTitles(page, "Doing")).toHaveText(["Three", "Mover"]);
  await dropOn("Mover", page.getByRole("heading", { level: 3, name: "To Do" }));
  await expect(cardTitles(page, "To Do")).toHaveText(["Mover", "One", "Two"]);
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

  const saved = nextSave(page);
  await hold.releaseNext();
  await saved;
  await page.reload();
  await expect(cardTitles(page, "To Do")).toHaveText(["A"]);
  await expect(cardTitles(page, "Done")).toHaveText(["B"]);
});

// "Two" goes next to "Four", whose own move then fails and takes it back.
for (const kind of ["card", "column"] as const) {
  test(`a ${kind} stays in place when the one it was put after goes back`, async ({
    page,
  }) => {
    const titles = ["One", "Two", "Three", "Four"];
    const isCard = kind === "card";
    await setUpBoard(
      page,
      isCard ? ["To Do"] : titles,
      isCard ? { "To Do": titles } : undefined,
    );
    const shown = isCard
      ? cardTitles(page, "To Do")
      : page.getByRole("heading", { level: 3 });
    const hold = await holdServerActions(page);

    await chooseFromMenu(page, "Four", isCard ? "Move up" : "Move left");
    await chooseFromMenu(page, "Two", isCard ? "Move down" : "Move right");
    await expect(shown).toHaveText(["One", "Four", "Two", "Three"]);

    await hold.dropNext();
    await expect(shown).toHaveText(titles);
    const saved = nextSave(page);
    await hold.releaseNext();
    await saved;
    await expect(shown).toHaveText(titles);
    await page.reload();
    await expect(shown).toHaveText(titles);
  });
}

// Deleting a column deletes the cards that are still saved in it.
for (const reopened of [false, true]) {
  test(`a card moved out of a column survives the column's deletion${reopened ? " after the board is reopened" : ""}`, async ({
    page,
  }) => {
    await setUpBoard(page, ["To Do", "Doing", "Done"], {
      "To Do": ["A"],
      Doing: ["B"],
    });
    const hold = await holdServerActions(page);

    await chooseFromMenu(page, "A", "Move to Done");
    await chooseFromMenu(page, "B", "Move to Done");
    if (reopened) {
      const doing = page.getByRole("heading", { level: 3, name: "Doing" });
      await page.goBack();
      await expect(doing).toBeHidden();
      await page.goForward();
      await expect(doing).toBeVisible();
    }
    await chooseFromMenu(page, "Doing", "Delete column");
    const dialog = page.getByRole("dialog", { name: "Delete column?" });
    await dialog.getByRole("button", { name: "Delete column" }).click();

    for (let save = 0; save < 3; save++) await hold.releaseNext();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { level: 3 })).toHaveText([
      "To Do",
      "Done",
    ]);
    await expect(cardTitles(page, "Done")).toHaveText(["A", "B"]);
  });
}

test("deleting a card whose move is waiting shows no error", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Done"], { "To Do": ["A", "B"] });
  const hold = await holdServerActions(page);

  await chooseFromMenu(page, "A", "Move to Done");
  await chooseFromMenu(page, "B", "Move to Done");
  await chooseFromMenu(page, "B", "Delete card");
  const dialog = page.getByRole("dialog", { name: "Delete card?" });
  await dialog.getByRole("button", { name: "Delete card" }).click();

  for (let save = 0; save < 3; save++) {
    const saved = nextSave(page);
    await hold.releaseNext();
    await saved;
  }
  await expect(dialog).toBeHidden();
  await expect(cardTitles(page, "Done")).toHaveText(["A"]);
  await page.waitForTimeout(1000);
  // Read once, because a message goes away by itself.
  expect(await page.getByText("Couldn't move card").count()).toBe(0);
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
    await chooseFromMenu(page, "Draft", "Rename");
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

  const saved = nextSave(page);
  await hold.releaseNext();
  await saved;
  await page.waitForTimeout(1000);
  expect(await cardTitles(page, "Done").allTextContents()).toEqual(["A", "B"]);

  await hold.releaseNext();
});

// Records every order the board shows from now on, one entry per change, so
// that a place shown for only a moment is caught too.
async function recordBoard(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    const read = () =>
      [...document.querySelectorAll("h3, [data-card-list] p.text-sm")]
        .map((element) => element.textContent)
        .join(" ");
    const note = () => {
      const now = read();
      if (now !== seen.at(-1)) seen.push(now);
    };
    note();
    new MutationObserver(note).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    Object.assign(window, { boardOrders: seen });
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { boardOrders: string[] }).boardOrders,
    );
}

// Releases one held save and gives its response and live event time to land.
async function letSaveLand(
  page: Page,
  hold: Awaited<ReturnType<typeof holdServerActions>>,
) {
  const saved = nextSave(page);
  await hold.releaseNext();
  await saved;
  await page.waitForTimeout(1500);
}

test("a card moved twice never leaves the second column", async ({ page }) => {
  await setUpBoard(page, ["To Do", "Doing", "Done"], { "To Do": ["A"] });
  await page.reload();
  await expect(page.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  const hold = await holdServerActions(page);

  await chooseFromMenu(page, "A", "Move to Doing");
  await chooseFromMenu(page, "A", "Move to Done");
  await expect(cardTitles(page, "Done")).toHaveText(["A"]);
  const orders = await recordBoard(page);

  await letSaveLand(page, hold);
  expect(await orders()).toEqual(["To Do Doing Done A"]);
  await letSaveLand(page, hold);
  expect(await orders()).toEqual(["To Do Doing Done A"]);

  await page.reload();
  await expect(cardTitles(page, "Done")).toHaveText(["A"]);
});

test("a column moved twice never leaves its second place", async ({ page }) => {
  await setUpBoard(page, ["To Do", "Doing", "Done"]);
  await page.reload();
  await expect(page.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
  const hold = await holdServerActions(page);

  await chooseFromMenu(page, "To Do", "Move right");
  await chooseFromMenu(page, "To Do", "Move right");
  const headings = page.getByRole("heading", { level: 3 });
  await expect(headings).toHaveText(["Doing", "Done", "To Do"]);
  const orders = await recordBoard(page);

  await letSaveLand(page, hold);
  expect(await orders()).toEqual(["Doing Done To Do"]);
  await letSaveLand(page, hold);
  expect(await orders()).toEqual(["Doing Done To Do"]);

  await page.reload();
  await expect(headings).toHaveText(["Doing", "Done", "To Do"]);
});

test.describe("moves made during a re-spacing", () => {
  test.beforeAll(connectDatabase);

  // Close enough for the next move to ask for a re-spacing, and far from the
  // whole numbers it gives out, where a place on the old scale would sort last.
  const DRIFTED = [10, 10.00001, 10.00002, 20];

  // Changes positions behind the page's back, as a teammate would.
  function setPositions(
    page: Page,
    table: "cards" | "columns",
    titles: string[],
    positions: number[],
  ) {
    const boardId = new URL(page.url()).pathname.split("/").pop()!;
    const values = titles.map((title, i) => `('${title}', ${positions[i]})`);
    const onBoard =
      table === "columns"
        ? `board_id = '${boardId}'`
        : `column_id in
            (select id from public.columns where board_id = '${boardId}')`;
    sql(`update public.${table} set position = changed.position
      from (values ${values.join(", ")}) as changed(title, position)
      where ${table}.title = changed.title and ${onBoard}`);
  }

  async function reloadLive(page: Page) {
    await page.reload();
    await expect(page.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
      timeout: 15_000,
    });
  }

  async function setUpDriftedCards(page: Page) {
    const cards = ["One", "Two", "Three", "Four"];
    await setUpBoard(page, ["To Do"], { "To Do": cards });
    setPositions(page, "cards", cards, DRIFTED);
    await reloadLive(page);
    await expect(cardTitles(page, "To Do")).toHaveText(cards);
  }

  // Lets the first move save, which leaves the re-spacing it asks for held.
  async function saveFirstMove(
    page: Page,
    hold: Awaited<ReturnType<typeof holdServerActions>>,
  ) {
    await hold.releaseNext();
    await hold.waitForNext();
    await page.waitForTimeout(1000);
    expect(hold.count()).toBe(1);
  }

  test("a card moved to the top lands there", async ({ page }) => {
    await setUpDriftedCards(page);
    const hold = await holdServerActions(page);
    await chooseFromMenu(page, "Four", "Move up");
    await saveFirstMove(page, hold);

    await chooseFromMenu(page, "Two", "Move up");
    await letSaveLand(page, hold);
    const order = ["Two", "One", "Four", "Three"];
    await expect(cardTitles(page, "To Do")).toHaveText(order);
    await letSaveLand(page, hold);

    await page.reload();
    await expect(cardTitles(page, "To Do")).toHaveText(order);
  });

  test("a card still moves when the re-spacing fails", async ({ page }) => {
    await setUpDriftedCards(page);
    const hold = await holdServerActions(page);
    await chooseFromMenu(page, "Four", "Move up");
    await saveFirstMove(page, hold);

    await chooseFromMenu(page, "Two", "Move up");
    await hold.dropNext();
    const order = ["Two", "One", "Four", "Three"];
    await expect(cardTitles(page, "To Do")).toHaveText(order);
    await letSaveLand(page, hold);

    await page.reload();
    await expect(cardTitles(page, "To Do")).toHaveText(order);
  });

  test("stale data does not shuffle the cards", async ({ page }) => {
    await setUpDriftedCards(page);
    // Only sockets opened from here on are held, so the page has to reload again.
    const events = await holdLiveEvents(page, "cards");
    await reloadLive(page);
    const hold = await holdServerActions(page);
    await chooseFromMenu(page, "Four", "Move up");
    await saveFirstMove(page, hold);
    const releaseMove = await events.first("UPDATE");
    const orders = await recordBoard(page);

    // One event is enough, but it has to land in the short moment between the
    // re-spacing and the refreshed board that follows, so it is sent repeatedly.
    const sending = setInterval(releaseMove, 5);
    try {
      await letSaveLand(page, hold);
    } finally {
      clearInterval(sending);
    }

    expect(await orders()).toEqual(["To Do One Two Four Three"]);
  });

  test("a column moved to the front lands there", async ({ page }) => {
    const columns = ["One", "Two", "Three", "Four"];
    await setUpBoard(page, columns);
    setPositions(page, "columns", columns, DRIFTED);
    await reloadLive(page);
    const headings = page.getByRole("heading", { level: 3 });
    await expect(headings).toHaveText(columns);

    const hold = await holdServerActions(page);
    await chooseFromMenu(page, "Four", "Move left");
    await saveFirstMove(page, hold);

    await chooseFromMenu(page, "Two", "Move left");
    await letSaveLand(page, hold);
    const order = ["Two", "One", "Four", "Three"];
    await expect(headings).toHaveText(order);
    await letSaveLand(page, hold);

    await page.reload();
    await expect(headings).toHaveText(order);
  });

  // The page picks the place from the positions it has, which a teammate's
  // re-spacing replaces before the move is saved.
  for (const kind of ["card", "column"] as const) {
    test(`a ${kind} lands between its new neighbours after a teammate's re-spacing`, async ({
      page,
    }) => {
      const titles = ["One", "Two", "Three", "Four"];
      const isCard = kind === "card";
      await setUpBoard(
        page,
        isCard ? ["To Do"] : titles,
        isCard ? { "To Do": titles } : undefined,
      );
      const table = isCard ? "cards" : "columns";
      setPositions(page, table, titles, [5, 5.5, 9, 20]);
      await reloadLive(page);
      const shown = isCard
        ? cardTitles(page, "To Do")
        : page.getByRole("heading", { level: 3 });
      await expect(shown).toHaveText(titles);

      const hold = await holdServerActions(page);
      await chooseFromMenu(page, "Four", isCard ? "Move up" : "Move left");
      const order = ["One", "Two", "Four", "Three"];
      await expect(shown).toHaveText(order);
      await hold.waitForNext();
      setPositions(page, table, titles, [0, 1, 2, 3]);
      await letSaveLand(page, hold);
      await expect(shown).toHaveText(order);

      await page.reload();
      await expect(shown).toHaveText(order);
    });
  }

  // Cards added at the same moment get the same position.
  test("a card moves one step between cards with equal positions", async ({
    page,
  }) => {
    const titles = ["One", "Two", "Three", "Four"];
    await setUpBoard(page, ["To Do"], { "To Do": titles });
    setPositions(page, "cards", titles, [1, 1, 1, 1]);
    await reloadLive(page);
    const shown = cardTitles(page, "To Do");
    const [first, second, third, fourth] = await shown.allTextContents();
    const order = [first!, second!, fourth!, third!];
    const hold = await holdServerActions(page);

    await chooseFromMenu(page, fourth!, "Move up");
    await expect(shown).toHaveText(order);
    const orders = await recordBoard(page);
    await letSaveLand(page, hold);
    expect(await orders()).toEqual([`To Do ${order.join(" ")}`]);

    await page.reload();
    await expect(shown).toHaveText(order);
  });

  test("a failed move between cards with equal positions rolls back", async ({
    page,
  }) => {
    const titles = ["One", "Two", "Three"];
    await setUpBoard(page, ["To Do"], { "To Do": titles });
    setPositions(page, "cards", titles, [1, 1, 1]);
    await reloadLive(page);
    const shown = cardTitles(page, "To Do");
    const before = await shown.allTextContents();
    const hold = await holdServerActions(page);

    await chooseFromMenu(page, before[2]!, "Move up");
    await expect(shown).toHaveText([before[0]!, before[2]!, before[1]!]);
    await hold.dropNext();
    await expect(shown).toHaveText(before);
  });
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
