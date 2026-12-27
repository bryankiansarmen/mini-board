import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  addCard,
  column,
  createBoard,
  failServerActions,
  holdLiveEvents,
  holdNextAction,
  nextSave,
  setupSharedBoard,
  signUp,
} from "./helpers";

async function openCard(page: Page, title: string) {
  await page.getByText(title, { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Card details" });
  // The dialog focuses Close just after it opens. Typing sooner loses focus and saves.
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  return dialog;
}

async function addLabel(dialog: Locator, label: string) {
  await dialog.getByRole("button", { name: "+ Label" }).click();
  await dialog.getByLabel("Add label").fill(label);
  await dialog.getByLabel("Add label").press("Enter");
}

// Reopens the card after a reload and checks every label is stored.
async function expectStoredLabels(page: Page, labels: string[]) {
  await page.reload();
  const dialog = await openCard(page, "Original");
  for (const label of labels) {
    await expect(
      dialog.getByRole("button", { name: `Remove label ${label}` }),
    ).toBeVisible();
  }
}

async function soloCard(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signUp(page, `e2e-fields-${Date.now()}-${Math.random()}@example.com`);
  await createBoard(page, {
    columns: ["To Do"],
    cards: { "To Do": ["Original"] },
  });
  return { context, page, dialog: await openCard(page, "Original") };
}

async function sharedCard(
  browser: Browser,
  prepareOwner?: (owner: Page) => Promise<void>,
) {
  const shared = await setupSharedBoard(browser, ["To Do"], prepareOwner);
  await addCard(shared.owner, "To Do", "Original");
  const memberDialog = await openCard(shared.member, "Original");
  return { ...shared, memberDialog };
}

test("Escape discards a title edit and keeps the modal open", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  const title = dialog.getByLabel("Card title");

  await title.fill("Discard me");
  await title.press("Escape");
  await expect(title).toHaveValue("Original");
  await expect(dialog).toBeVisible();

  await page.reload();
  const reopened = await openCard(page, "Original");
  await expect(reopened.getByLabel("Card title")).toHaveValue("Original");
  await context.close();
});

test("Escape discards description and due date edits", async ({ browser }) => {
  const { context, page, dialog } = await soloCard(browser);

  await dialog.getByRole("button", { name: "Add a description…" }).click();
  await dialog.getByLabel("Card description").fill("Discard me");
  await dialog.getByLabel("Card description").press("Escape");
  await expect(
    dialog.getByRole("button", { name: "Add a description…" }),
  ).toBeVisible();

  await dialog.getByRole("button", { name: "Set due date" }).click();
  await dialog.getByLabel("Due date").fill("2026-12-15");
  await dialog.getByLabel("Due date").press("Escape");
  await expect(
    dialog.getByRole("button", { name: "Set due date" }),
  ).toBeVisible();

  await page.reload();
  const reopened = await openCard(page, "Original");
  await expect(
    reopened.getByRole("button", { name: "Add a description…" }),
  ).toBeVisible();
  await expect(
    reopened.getByRole("button", { name: "Set due date" }),
  ).toBeVisible();
  await context.close();
});

test("Escape discards a half-typed label and closes the assignee picker", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);

  await dialog.getByRole("button", { name: "+ Label" }).click();
  await dialog.getByLabel("Add label").fill("discard");
  await dialog.getByLabel("Add label").press("Escape");
  await expect(dialog.getByRole("button", { name: "+ Label" })).toBeVisible();

  await dialog.getByRole("button", { name: "Assign" }).click();
  await dialog.getByLabel("Assignee").press("Escape");
  await expect(dialog.getByRole("button", { name: "Assign" })).toBeVisible();
  await expect(dialog).toBeVisible();

  await page.reload();
  const reopened = await openCard(page, "Original");
  await expect(reopened.getByText("discard", { exact: true })).toHaveCount(0);
  await context.close();
});

test("a second Escape closes the modal", async ({ browser }) => {
  const { context, page, dialog } = await soloCard(browser);

  await dialog.getByLabel("Card title").fill("Discard me");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await context.close();
});

test("a failed save keeps the typed text and can be retried", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  const failure = dialog.getByText(
    "Couldn't save. Check your connection and try again.",
  );
  await failServerActions(page, { times: 2 });

  await dialog.getByRole("button", { name: "Add a description…" }).click();
  const description = dialog.getByLabel("Card description");
  await description.fill("Keep this text");
  await description.press("Tab");
  await expect(failure).toBeVisible();
  await expect(description).toHaveValue("Keep this text");

  await dialog.getByRole("button", { name: "+ Label" }).click();
  await dialog.getByLabel("Add label").fill("urgent");
  await dialog.getByLabel("Add label").press("Enter");
  await expect(dialog.getByLabel("Add label")).toHaveValue("urgent");

  await description.focus();
  await description.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Keep this text" }),
  ).toBeVisible();
  await dialog.getByLabel("Add label").press("Enter");
  await expect(
    dialog.getByRole("button", { name: "Remove label urgent" }),
  ).toBeVisible();
  await expect(failure).toHaveCount(0);
  await context.close();
});

test("Clear removes a saved due date", async ({ browser }) => {
  const { context, page, dialog } = await soloCard(browser);
  const unset = dialog.getByRole("button", { name: "Set due date" });

  await unset.click();
  await dialog.getByLabel("Due date").fill("2026-12-15");
  await dialog.getByLabel("Card title").click();
  await dialog.getByRole("button", { name: "Dec 15" }).click();
  await dialog.getByRole("button", { name: "Clear" }).click();
  await expect(unset).toBeVisible();

  await page.reload();
  const reopened = await openCard(page, "Original");
  await expect(
    reopened.getByRole("button", { name: "Set due date" }),
  ).toBeVisible();
  await context.close();
});

test("Escape during a save that then fails leaves no editor behind", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/boards\/.+/, async (route) => {
    if (route.request().headers()["next-action"]) {
      await held;
      await route.abort();
    } else {
      await route.fallback();
    }
  });

  await dialog.getByRole("button", { name: "Add a description…" }).click();
  const description = dialog.getByLabel("Card description");
  await description.fill("Changed my mind");
  await description.press("Tab");
  await expect(dialog.getByText("Saving…")).toBeVisible();
  await description.press("Escape");
  release();

  await expect(dialog.getByText("Saving…")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Add a description…" }),
  ).toBeVisible();
  await expect(description).toHaveCount(0);
  await context.close();
});

test("does not overwrite a teammate's rename", async ({ browser }) => {
  const { owner, member, memberDialog, ownerContext, memberContext } =
    await sharedCard(browser);

  const ownerDialog = await openCard(owner, "Original");
  await ownerDialog.getByLabel("Card title").fill("Renamed");
  await ownerDialog.getByLabel("Card title").press("Enter");

  const title = memberDialog.getByLabel("Card title");
  await expect(title).toHaveValue("Renamed", { timeout: 15_000 });
  await title.focus();
  await title.blur();

  await member.reload();
  await expect(member.getByText("Renamed", { exact: true })).toBeVisible();
  await ownerContext.close();
  await memberContext.close();
});

test("keeps both label edits", async ({ browser }) => {
  const { owner, member, memberDialog, ownerContext, memberContext } =
    await sharedCard(browser);

  const ownerDialog = await openCard(owner, "Original");
  await ownerDialog.getByRole("button", { name: "+ Label" }).click();
  await ownerDialog.getByLabel("Add label").fill("red");
  await ownerDialog.getByLabel("Add label").press("Enter");

  await expect(
    memberDialog.getByRole("button", { name: "Remove label red" }),
  ).toBeVisible({ timeout: 15_000 });
  await memberDialog.getByRole("button", { name: "+ Label" }).click();
  await memberDialog.getByLabel("Add label").fill("blue");
  await memberDialog.getByLabel("Add label").press("Enter");
  await expect(memberDialog.getByText("Saving…")).toHaveCount(0);

  await member.reload();
  const reopened = await openCard(member, "Original");
  for (const label of ["red", "blue"]) {
    await expect(
      reopened.getByRole("button", { name: `Remove label ${label}` }),
    ).toBeVisible();
  }
  await ownerContext.close();
  await memberContext.close();
});

test("Escape while a label is saving keeps that label", async ({ browser }) => {
  const { context, page, dialog } = await soloCard(browser);
  const action = await holdNextAction(page, "send");

  await addLabel(dialog, "first");
  await action.applied;
  await dialog.getByRole("button", { name: "+ Label" }).click();
  await dialog.getByLabel("Add label").press("Escape");
  await addLabel(dialog, "second");
  action.release();
  await expect(dialog.getByText("Saving…")).toHaveCount(0);

  await expectStoredLabels(page, ["first", "second"]);
  await context.close();
});

test("Escape in the label input does not hide a failed save", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  const action = await holdNextAction(page, "fail");

  await addLabel(dialog, "first");
  await dialog.getByRole("button", { name: "+ Label" }).click();
  await dialog.getByLabel("Add label").press("Escape");
  action.release();

  await expect(
    dialog.getByText("Couldn't save. Check your connection and try again."),
  ).toBeVisible();
  await expect(dialog.getByLabel("Add label")).toHaveValue("first");
  await context.close();
});

test("a teammate's label survives a second label added during a save", async ({
  browser,
}) => {
  const { owner, member, memberDialog, ownerContext, memberContext } =
    await sharedCard(browser);
  const action = await holdNextAction(member, "respond");

  await addLabel(memberDialog, "first");
  await action.applied;

  const ownerDialog = await openCard(owner, "Original");
  await expect(
    ownerDialog.getByRole("button", { name: "Remove label first" }),
  ).toBeVisible();
  await addLabel(ownerDialog, "theirs");
  await expect(
    memberDialog.getByRole("button", { name: "Remove label theirs" }),
  ).toBeVisible({ timeout: 15_000 });

  await addLabel(memberDialog, "second");
  action.release();
  await expect(memberDialog.getByText("Saving…")).toHaveCount(0);

  await expectStoredLabels(member, ["first", "theirs", "second"]);
  await ownerContext.close();
  await memberContext.close();
});

test("a field changed and changed back still follows later changes", async ({
  browser,
}) => {
  const { owner, member, memberDialog, ownerContext, memberContext } =
    await sharedCard(browser);
  const action = await holdNextAction(member, "respond");
  const title = memberDialog.getByLabel("Card title");

  await title.fill("Second");
  await title.press("Enter");
  await action.applied;
  await title.fill("Original");
  await title.press("Enter");
  action.release();
  await expect(memberDialog.getByText("Saving…")).toHaveCount(0);
  await expect(title).toHaveValue("Original");

  // The owner may not have received both changes yet. Typing "Second" while the
  // page still shows the first one would change nothing, so nothing would save.
  await owner.reload();
  const ownerDialog = await openCard(owner, "Original");
  await ownerDialog.getByLabel("Card title").fill("Second");
  await ownerDialog.getByLabel("Card title").press("Enter");

  await expect(title).toHaveValue("Second", { timeout: 15_000 });
  await ownerContext.close();
  await memberContext.close();
});

test("a typed change is saved when a teammate's older, equal change arrives first", async ({
  browser,
}) => {
  let events!: Awaited<ReturnType<typeof holdLiveEvents>>;
  const { owner, member, memberDialog, ownerContext, memberContext } =
    await sharedCard(browser, async (page) => {
      events = await holdLiveEvents(page, "cards");
    });
  const ownerDialog = await openCard(owner, "Original");
  await ownerDialog.getByLabel("Card title").fill("Second");

  const title = memberDialog.getByLabel("Card title");
  for (const value of ["Second", "Original"]) {
    await title.fill(value);
    const saved = nextSave(member);
    await title.press("Enter");
    await saved;
  }

  // The owner hears of the first change only, and the card is already back to
  // "Original" on the server.
  const releaseSecond = await events.first("UPDATE");
  releaseSecond();
  await expect(owner.getByText("Second", { exact: true })).toBeVisible();
  await ownerDialog.getByLabel("Card title").press("Enter");

  await expect(title).toHaveValue("Second", { timeout: 15_000 });
  await ownerContext.close();
  await memberContext.close();
});

test("a label the server does not store is not left on screen", async ({
  browser,
}) => {
  const { context, dialog } = await soloCard(browser);
  const stored = Array.from({ length: 20 }, (_, index) => `l${index + 1}`);

  for (const label of stored) await addLabel(dialog, label);
  await expect(dialog.getByText("Saving…")).toHaveCount(0, {
    timeout: 30_000,
  });
  await addLabel(dialog, "extra");
  await expect(dialog.getByText("Saving…")).toHaveCount(0);

  await expect(
    dialog.getByRole("button", { name: "Remove label l20" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Remove label extra" }),
  ).toHaveCount(0);
  await context.close();
});

// The owner's page stops hearing of card changes, so what it shows falls behind
// what is stored.
async function ownerCardMissingUpdates(browser: Browser) {
  let events!: Awaited<ReturnType<typeof holdLiveEvents>>;
  const shared = await sharedCard(browser, async (page) => {
    events = await holdLiveEvents(page, "cards");
  });
  const ownerDialog = await openCard(shared.owner, "Original");
  return { ...shared, events, ownerDialog };
}

test("Clear removes a teammate's due date that the page has not received", async ({
  browser,
}) => {
  const { member, memberDialog, ownerDialog, ownerContext, memberContext } =
    await ownerCardMissingUpdates(browser);

  await memberDialog.getByRole("button", { name: "Set due date" }).click();
  await memberDialog.getByLabel("Due date").fill("2030-01-05");
  const saved = nextSave(member);
  await memberDialog.getByLabel("Due date").blur();
  await saved;

  await ownerDialog.getByRole("button", { name: "Set due date" }).click();
  await ownerDialog.getByLabel("Due date").fill("2030-01-10");
  await ownerDialog.getByRole("button", { name: "Clear" }).click();

  await expect(
    memberDialog.getByRole("button", { name: "Set due date" }),
  ).toBeVisible({ timeout: 15_000 });
  await ownerContext.close();
  await memberContext.close();
});

test("Unassigned is saved after a failed choice when a teammate's assignment has not arrived", async ({
  browser,
}) => {
  const {
    owner,
    member,
    memberDialog,
    ownerDialog,
    ownerContext,
    memberContext,
  } = await ownerCardMissingUpdates(browser);

  await memberDialog.getByRole("button", { name: "Assign" }).click();
  const saved = nextSave(member);
  await memberDialog.getByLabel("Assignee").selectOption({ index: 1 });
  await saved;

  await failServerActions(owner, { times: 1 });
  await ownerDialog.getByRole("button", { name: "Assign" }).click();
  await ownerDialog.getByLabel("Assignee").selectOption({ index: 1 });
  await expect(ownerDialog.getByText("Couldn't save.")).toBeVisible();
  await ownerDialog.getByLabel("Assignee").selectOption("Unassigned");

  await expect(
    memberDialog.getByRole("button", { name: "Assign" }),
  ).toBeVisible({ timeout: 15_000 });
  await ownerContext.close();
  await memberContext.close();
});

test("a title typed back after a failed save replaces a teammate's title that has not arrived", async ({
  browser,
}) => {
  const {
    owner,
    member,
    memberDialog,
    ownerDialog,
    ownerContext,
    memberContext,
  } = await ownerCardMissingUpdates(browser);

  const memberTitle = memberDialog.getByLabel("Card title");
  await memberTitle.fill("Theirs");
  const saved = nextSave(member);
  await memberTitle.press("Enter");
  await saved;

  await failServerActions(owner, { times: 1 });
  const ownerTitle = ownerDialog.getByLabel("Card title");
  await ownerTitle.fill("Mine");
  await ownerTitle.press("Enter");
  await expect(ownerDialog.getByText("Couldn't save.")).toBeVisible();
  await ownerTitle.fill("Original");
  await ownerTitle.press("Enter");

  await expect(memberTitle).toHaveValue("Original", { timeout: 15_000 });
  await ownerContext.close();
  await memberContext.close();
});

test("adding a label that a teammate has removed saves it, even while the page still shows it", async ({
  browser,
}) => {
  const { member, memberDialog, ownerDialog, ownerContext, memberContext } =
    await ownerCardMissingUpdates(browser);
  const removeRed = memberDialog.getByRole("button", {
    name: "Remove label red",
  });

  await addLabel(ownerDialog, "red");
  await expect(removeRed).toBeVisible({ timeout: 15_000 });
  const saved = nextSave(member);
  await removeRed.click();
  await saved;
  await expect(removeRed).toHaveCount(0);

  await addLabel(ownerDialog, "red");

  await expect(removeRed).toBeVisible({ timeout: 15_000 });
  await ownerContext.close();
  await memberContext.close();
});

test("removing a label is saved when a teammate has put it back and only their removal has arrived", async ({
  browser,
}) => {
  const {
    owner,
    member,
    memberDialog,
    ownerDialog,
    events,
    ownerContext,
    memberContext,
  } = await ownerCardMissingUpdates(browser);
  const removeRed = memberDialog.getByRole("button", {
    name: "Remove label red",
  });
  await addLabel(ownerDialog, "red");
  await expect(ownerDialog.getByText("Saving…")).toHaveCount(0);

  // The removal waits behind a save whose answer is late.
  const action = await holdNextAction(owner, "respond");
  await addLabel(ownerDialog, "blue");
  await action.applied;
  await expect(
    memberDialog.getByRole("button", { name: "Remove label blue" }),
  ).toBeVisible({ timeout: 15_000 });
  await ownerDialog.getByRole("button", { name: "Remove label red" }).click();

  const removed = nextSave(member);
  await removeRed.click();
  await removed;
  const addedBack = nextSave(member);
  await addLabel(memberDialog, "red");
  await addedBack;

  const releaseRemoval = await events.first("UPDATE", '"labels": ["blue"]');
  releaseRemoval();
  await expect(
    column(owner, "To Do").getByText("red", { exact: true }),
  ).toHaveCount(0);
  action.release();

  await expect(removeRed).toHaveCount(0, { timeout: 15_000 });
  await expect(
    memberDialog.getByRole("button", { name: "Remove label blue" }),
  ).toBeVisible();
  await ownerContext.close();
  await memberContext.close();
});

// The body of every save the page sends from now on.
function recordSaves(page: Page) {
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["next-action"]) saves.push(request.postData() ?? "");
  });
  return saves;
}

test("opening and closing fields without a change saves nothing", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  const saves = recordSaves(page);
  const title = dialog.getByLabel("Card title");

  await title.focus();
  await title.blur();
  await title.fill("Changed");
  await title.fill("Original");
  await title.blur();
  for (const [open, field] of [
    ["Add a description…", "Card description"],
    ["Set due date", "Due date"],
    ["Assign", "Assignee"],
    ["+ Label", "Add label"],
  ] as const) {
    const button = dialog.getByRole("button", { name: open, exact: true });
    await button.click();
    await dialog.getByLabel(field, { exact: true }).blur();
    await expect(button).toBeVisible();
  }
  expect(saves).toHaveLength(0);

  await dialog.getByRole("button", { name: "Add a description…" }).click();
  await dialog.getByLabel("Card description").fill("Some text");
  await dialog.getByLabel("Card description").blur();
  await dialog.getByRole("button", { name: "Set due date" }).click();
  await dialog.getByLabel("Due date").fill("2030-01-05");
  await dialog.getByLabel("Due date").blur();
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await dialog.getByLabel("Assignee").selectOption({ index: 1 });
  for (const [open, field] of [
    ["Some text", "Card description"],
    ["Jan 5", "Due date"],
    ["@example.com", "Assignee"],
  ] as const) {
    const button = dialog.getByRole("button", { name: open });
    await button.click();
    await dialog.getByLabel(field, { exact: true }).blur();
    await expect(button).toBeVisible();
  }

  // A real change comes last, so any save before it has been counted.
  await title.fill("Renamed");
  const saved = nextSave(page);
  await title.press("Enter");
  await saved;
  expect(saves).toHaveLength(4);
  expect(saves[3]).toContain("Renamed");
  await context.close();
});

test("a failed save does not turn a later, undone edit into a change", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  const saves = recordSaves(page);
  const title = dialog.getByLabel("Card title");
  const action = await holdNextAction(page, "fail");

  await title.fill("Mine");
  await title.press("Enter");
  await action.applied;
  await title.press("Escape");
  await title.fill("Other");
  action.release();
  await expect(dialog.getByText("Saving…")).toHaveCount(0);
  await title.fill("Original");
  await title.blur();

  await title.fill("Renamed");
  const saved = nextSave(page);
  await title.press("Enter");
  await saved;
  expect(saves).toHaveLength(2);
  expect(saves[1]).toContain("Renamed");
  await context.close();
});

test("a label added again while it is saving is not saved twice", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  const action = await holdNextAction(page, "fail");

  await addLabel(dialog, "red");
  await action.applied;
  await addLabel(dialog, "red");
  action.release();
  await expect(dialog.getByText("Saving…")).toHaveCount(0);

  // The failure is still true, and the text is back for another try.
  await expect(dialog.getByText("Couldn't save.")).toBeVisible();
  await expect(dialog.getByLabel("Add label")).toHaveValue("red");
  await expect(
    dialog.getByRole("button", { name: "Remove label red" }),
  ).toHaveCount(0);
  await dialog.getByLabel("Add label").press("Enter");
  await expect(
    dialog.getByRole("button", { name: "Remove label red" }),
  ).toBeVisible();
  await expect(dialog.getByText("Couldn't save.")).toHaveCount(0);
  await context.close();
});

test("a value typed back is saved after the save queued behind it fails", async ({
  browser,
}) => {
  const { context, page, dialog } = await soloCard(browser);
  const saves = recordSaves(page);
  const title = dialog.getByLabel("Card title");
  const action = await holdNextAction(page, "send");

  await title.fill("First");
  await title.press("Enter");
  await action.applied;
  await failServerActions(page, { times: 1 });
  await title.fill("Second");
  await title.press("Enter");
  action.release();
  await expect(dialog.getByText("Couldn't save.")).toBeVisible();

  await title.fill("First");
  await title.press("Enter");
  await expect.poll(() => saves.length).toBe(3);
  expect(saves[2]).toContain("First");
  await context.close();
});
