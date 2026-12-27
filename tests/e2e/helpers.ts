import {
  expect,
  type Browser,
  type Locator,
  type Page,
  type Request,
  type WebSocketRoute,
} from "@playwright/test";

const password = "correct-horse-battery-staple";

// Parallel workers can start within the same millisecond, so a timestamp alone
// is not a unique name.
function uniqueStamp() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function signUp(page: Page, email: string) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/workspaces/);
}

async function createWorkspace(page: Page, name: string) {
  await page.getByLabel("Workspace name").fill(name);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByText(name)).toBeVisible();
}

async function openBoardsPage(page: Page, workspaceName: string) {
  await page.getByRole("link", { name: new RegExp(workspaceName) }).click();
  await expect(page).toHaveURL(/\/workspaces\/.+\/boards/);
  await expect(
    page.getByRole("button", { name: "Create board" }),
  ).toBeVisible();
}

async function openBoard(page: Page, boardTitle: string) {
  await page.getByText(boardTitle, { exact: true }).click();
  await expect(page).toHaveURL(/\/boards\/.+/);
  await expect(
    page.getByRole("button", { name: "Create column" }),
  ).toBeVisible();
}

async function addColumn(page: Page, title: string) {
  await page.getByLabel("Column title").fill(title);
  await page.getByRole("button", { name: "Create column" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: title }),
  ).toBeVisible();
  // The column can render via the Realtime echo before the server action
  // finishes, so wait for the form to settle before it is used again.
  await expect(
    page.getByRole("button", { name: "Create column" }),
  ).toBeEnabled();
}

export async function addCard(page: Page, heading: string, title: string) {
  const root = column(page, heading);
  await root.getByLabel("Card title").fill(title);
  await root.getByRole("button", { name: "+ Add card" }).click();
  await expect(root.getByText(title, { exact: true })).toBeVisible();
  await expect(root.getByRole("button", { name: "+ Add card" })).toBeEnabled();
}

async function createWorkspaceBoard(
  page: Page,
  workspaceName: string,
  boardTitle: string,
  columns: string[],
  cards: Record<string, string[]> = {},
) {
  await openBoardsPage(page, workspaceName);
  await page.getByLabel("Board title").fill(boardTitle);
  await page.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByText(boardTitle)).toBeVisible();

  await openBoard(page, boardTitle);
  for (const title of columns) {
    await addColumn(page, title);
  }
  for (const [heading, titles] of Object.entries(cards)) {
    for (const title of titles) {
      await addCard(page, heading, title);
    }
  }
}

// Creates a workspace and a board for the signed-in user and leaves the page
// on that board.
export async function createBoard(
  page: Page,
  opts: { columns: string[]; cards?: Record<string, string[]> },
): Promise<{ workspaceName: string; boardTitle: string }> {
  const stamp = uniqueStamp();
  const workspaceName = `E2E WS ${stamp}`;
  const boardTitle = `E2E Board ${stamp}`;

  await createWorkspace(page, workspaceName);
  await createWorkspaceBoard(
    page,
    workspaceName,
    boardTitle,
    opts.columns,
    opts.cards,
  );

  return { workspaceName, boardTitle };
}

// Joining lands on the joined workspace's boards.
export async function joinWithCode(page: Page, code: string) {
  await page.getByLabel("Invite code").fill(code);
  await page.getByRole("button", { name: "Join workspace" }).click();
  await expect(page).toHaveURL(/\/workspaces\/.+\/boards/);
}

// Without a live subscription, a two-context assertion would pass for the
// wrong reason or flake on connection setup.
export async function waitForRealtime(page: Page) {
  await expect(page.locator('[data-realtime="SUBSCRIBED"]')).toBeVisible({
    timeout: 15_000,
  });
}

// Owner and member contexts, both on the same board with a live subscription.
// `prepareOwner` runs before the owner's page opens anything.
export async function setupSharedBoard(
  browser: Browser,
  columns: string[],
  prepareOwner?: (owner: Page) => Promise<void>,
) {
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const member = await memberContext.newPage();
  await prepareOwner?.(owner);

  const stamp = uniqueStamp();
  const workspaceName = `Shared WS ${stamp}`;
  const boardTitle = `Shared Board ${stamp}`;

  await signUp(owner, `e2e-shared-owner-${stamp}@example.com`);
  await createWorkspace(owner, workspaceName);
  await owner.getByRole("button", { name: `Invite ${workspaceName}` }).click();
  const code = await owner.getByTestId("invite-code").textContent();
  expect(code).toBeTruthy();
  await createWorkspaceBoard(owner, workspaceName, boardTitle, columns);

  await signUp(member, `e2e-shared-member-${stamp}@example.com`);
  await joinWithCode(member, code!);
  await openBoard(member, boardTitle);

  await waitForRealtime(owner);
  await waitForRealtime(member);

  return { owner, member, ownerContext, memberContext, boardTitle };
}

export function column(page: Page, heading: string): Locator {
  return page
    .getByRole("heading", { level: 3, name: heading })
    .locator("xpath=ancestor::div[contains(@class, 'w-72')]");
}

export function cardTitles(page: Page, heading: string): Locator {
  return column(page, heading).locator("p.text-sm");
}

// Until then the board ignores drags.
export async function waitForDragReady(page: Page) {
  await expect(page.locator('[data-drag-ready="true"]')).toBeVisible({
    timeout: 15_000,
  });
}

// Presses the mouse where a drag starts, once the board accepts drags.
export async function pressToDrag(page: Page, at: { x: number; y: number }) {
  await waitForDragReady(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
}

// Explicit mouse gestures rather than dragTo so dnd-kit's MouseSensor sees
// the intermediate mousemove steps.
export async function dragCardTo(
  page: Page,
  cardTitle: string,
  target: Locator,
) {
  const card = page.getByText(cardTitle, { exact: true });
  // Hovering waits for the card to stop moving. An earlier drop can still be
  // sliding the cards into place, which would put another one under the mouse.
  await card.hover();
  const cardBox = await card.boundingBox();
  const targetBox = await target.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(targetBox).not.toBeNull();
  await pressToDrag(page, {
    x: cardBox!.x + cardBox!.width / 2,
    y: cardBox!.y + cardBox!.height / 2,
  });
  await page.mouse.move(
    targetBox!.x + targetBox!.width / 2,
    targetBox!.y + targetBox!.height / 2,
    { steps: 15 },
  );
  await page.mouse.up();
}

// Resolves once the next Server Action has answered and its response has ended.
// Call it before the action. Next.js can cancel the rest of a response it has
// finished reading, which the browser reports as a failed request, and
// `response.finished()` then never resolves.
export async function nextSave(page: Page) {
  const ended = new Set<Request>();
  const record = (request: Request) => ended.add(request);
  page.on("requestfinished", record);
  page.on("requestfailed", record);
  try {
    const response = await page.waitForResponse(
      (response) => response.request().headers()["next-action"] !== undefined,
    );
    await expect
      .poll(() => ended.has(response.request()), { timeout: 15_000 })
      .toBe(true);
  } finally {
    page.off("requestfinished", record);
    page.off("requestfailed", record);
  }
}

// Aborts Server Action requests, all of them by default or only the first
// `times`. They come from board pages unless `url` says otherwise.
export async function failServerActions(
  page: Page,
  opts: { times?: number; url?: RegExp } = {},
) {
  let remaining = opts.times ?? Infinity;
  await page.route(opts.url ?? /\/boards\/.+/, async (route) => {
    const request = route.request();
    if (
      remaining > 0 &&
      request.method() === "POST" &&
      request.headers()["next-action"]
    ) {
      remaining -= 1;
      await route.abort();
    } else {
      await route.fallback();
    }
  });
}

// Holds the next Server Action until released. "send" delays the request,
// "respond" lets the server apply it and delays the answer, and "fail" drops it.
export async function holdNextAction(
  page: Page,
  mode: "send" | "respond" | "fail",
) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let taken = false;
  let markApplied = () => {};
  const applied = new Promise<void>((resolve) => (markApplied = resolve));
  await page.route(/\/boards\/.+/, async (route) => {
    const request = route.request();
    if (taken || !request.headers()["next-action"]) {
      await route.fallback();
      return;
    }
    taken = true;
    const response = mode === "respond" ? await route.fetch() : null;
    markApplied();
    await gate;
    if (response) await route.fulfill({ response });
    else if (mode === "send") await route.fallback();
    else await route.abort();
  });
  return { release, applied };
}

// Holds back the live events of one table, so that one can arrive after a later
// save. Only applies to sockets opened afterwards.
export async function holdLiveEvents(page: Page, table: string) {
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
    // Waits for the first held event of this type, and with this text if given,
    // and returns its release.
    first: async (type: "INSERT" | "UPDATE", text = "") => {
      const find = () =>
        held.find((message) => {
          const event = message.toString();
          return event.includes(`"${type}"`) && event.includes(text);
        });
      await expect.poll(find, { timeout: 15_000 }).toBeTruthy();
      return () => browserSide.send(find()!);
    },
  };
}

// Routes the page's Realtime sockets so that they can be cut and refused.
// Routing only applies to sockets opened afterwards, so reload after calling.
export async function controlRealtime(page: Page) {
  let offline = false;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/realtime\/v1\/websocket/, (socket) => {
    if (offline) {
      void socket.close({ code: 4000 });
      return;
    }
    socket.connectToServer();
    sockets.push(socket);
  });
  return {
    block: async () => {
      offline = true;
      await Promise.all(
        sockets.splice(0).map((socket) => socket.close({ code: 4000 })),
      );
    },
    allow: () => {
      offline = false;
    },
  };
}
