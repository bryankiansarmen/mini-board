import { expect, test, type Page } from "@playwright/test";
import {
  addCard,
  cardTitles,
  column,
  createBoard,
  dragCardTo,
  failServerActions,
  setupSharedBoard,
  signUp,
} from "./helpers";

async function setUpBoard(
  page: Page,
  columns: string[],
  cards?: Record<string, string[]>,
) {
  const email = `e2e-filter-${crypto.randomUUID()}@example.com`;
  await signUp(page, email);
  await createBoard(page, { columns, cards });
  return email;
}

const search = (page: Page) => page.getByLabel("Search cards", { exact: true });

const picker = (page: Page, name: "Assignee" | "Due") =>
  page
    .getByRole("search", { name: "Filter cards" })
    .getByLabel(name, { exact: true });

const clearFilters = (page: Page) =>
  page.getByRole("button", { name: "Clear filters" });

const shown = (page: Page) =>
  page.getByRole("status").filter({ hasText: "Showing" });

async function openCard(page: Page, title: string) {
  await page.getByText(title, { exact: true }).click();
  return page.getByRole("dialog", { name: "Card details" });
}

async function assign(page: Page, title: string, email: string) {
  const dialog = await openCard(page, title);
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await dialog.getByLabel("Assignee").selectOption(email);
  await expect(dialog.getByRole("button", { name: email })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

// Runs `act` and waits for the save it makes to come back.
async function saving(page: Page, act: () => Promise<void>) {
  const saved = page.waitForResponse((response) =>
    Boolean(response.request().headers()["next-action"]),
  );
  await act();
  await (await saved).finished();
}

test("filters by assignee and due date, and resets on reload", async ({
  page,
}) => {
  const email = await setUpBoard(page, ["To Do"], {
    "To Do": ["Mine", "Late", "Free"],
  });
  await assign(page, "Mine", email);
  const late = await openCard(page, "Late");
  await late.getByRole("button", { name: "Set due date" }).click();
  await late.getByLabel("Due date").fill("2020-01-15");
  await late.getByLabel("Due date").blur();
  await expect(late.getByText("(Overdue)")).toBeVisible();
  await page.keyboard.press("Escape");

  await picker(page, "Assignee").selectOption("Assigned to me");
  await expect(cardTitles(page, "To Do")).toHaveText(["Mine"]);
  await expect(
    column(page, "To Do").getByText("1 of 3", { exact: true }),
  ).toBeVisible();
  await expect(shown(page)).toHaveText("Showing 1 of 3 cards");

  await picker(page, "Assignee").selectOption("Unassigned");
  await expect(cardTitles(page, "To Do")).toHaveText(["Late", "Free"]);
  await picker(page, "Due").selectOption("Overdue");
  await expect(cardTitles(page, "To Do")).toHaveText(["Late"]);
  await picker(page, "Due").selectOption("Next 7 days");
  await expect(cardTitles(page, "To Do")).toHaveText([]);

  await page.reload();
  await expect(cardTitles(page, "To Do")).toHaveText(["Mine", "Late", "Free"]);
  await expect(search(page)).toHaveValue("");
  await expect(picker(page, "Assignee")).toHaveValue("");
  await expect(picker(page, "Due")).toHaveValue("");
  await expect(shown(page)).toHaveCount(0);
});

test("text with no match says so in each column until cleared", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Done"], {
    "To Do": ["One"],
    Done: ["Two"],
  });

  await search(page).fill("nothing like this");
  for (const heading of ["To Do", "Done"]) {
    await expect(
      column(page, heading).getByText("No matching cards"),
    ).toBeVisible();
    await expect(cardTitles(page, heading)).toHaveText([]);
  }

  // Deleting a column still counts the cards that are hidden.
  await page.getByRole("button", { name: "Delete To Do" }).click();
  await expect(
    page.getByRole("dialog").getByText("This will also delete 1 card"),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await clearFilters(page).click();
  await expect(cardTitles(page, "To Do")).toHaveText(["One"]);
  await expect(cardTitles(page, "Done")).toHaveText(["Two"]);
  await expect(clearFilters(page)).toHaveCount(0);
  await expect(search(page)).toBeFocused();
});

test("a card dropped next to a visible card stays there once the filter is cleared", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Doing"], {
    "To Do": ["Keep A", "Skip B", "Skip C", "Keep D"],
    Doing: ["Keep X"],
  });
  await search(page).fill("keep");
  await expect(cardTitles(page, "To Do")).toHaveText(["Keep A", "Keep D"]);

  await page.getByRole("button", { name: "Actions for Keep D" }).click();
  await expect(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Actions for Keep A" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Move down" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  await saving(page, () =>
    dragCardTo(page, "Keep X", page.getByText("Keep D", { exact: true })),
  );
  await expect(cardTitles(page, "To Do")).toHaveText([
    "Keep A",
    "Keep X",
    "Keep D",
  ]);

  await clearFilters(page).click();
  const full = ["Keep A", "Skip B", "Skip C", "Keep X", "Keep D"];
  await expect(cardTitles(page, "To Do")).toHaveText(full);
  await page.reload();
  await expect(cardTitles(page, "To Do")).toHaveText(full);
});

// Showing a card again puts it behind its column in the order that drop targets
// were added, so a filter is changed before each drop.
test("a drop on the only or the middle visible card lands next to it", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Doing", "Done"], {
    "To Do": ["Skip A", "Keep B", "Skip C"],
    Doing: ["Keep X", "Skip Y"],
    Done: ["Keep 1", "Skip 2", "Keep 3", "Skip 4", "Keep 5", "Skip 6"],
  });
  async function refilter() {
    await search(page).fill("skip");
    await expect(cardTitles(page, "Doing")).toHaveText(["Skip Y"]);
    await search(page).fill("keep");
    await expect(page.getByText("Keep 1", { exact: true })).toBeVisible();
  }

  await refilter();
  await saving(page, () =>
    dragCardTo(page, "Keep X", page.getByText("Keep B", { exact: true })),
  );
  await clearFilters(page).click();
  await expect(cardTitles(page, "To Do")).toHaveText([
    "Skip A",
    "Keep X",
    "Keep B",
    "Skip C",
  ]);

  await refilter();
  await saving(page, () =>
    dragCardTo(page, "Keep X", page.getByText("Keep 3", { exact: true })),
  );
  await clearFilters(page).click();
  await expect(cardTitles(page, "Done")).toHaveText([
    "Keep 1",
    "Skip 2",
    "Keep X",
    "Keep 3",
    "Skip 4",
    "Keep 5",
    "Skip 6",
  ]);
});

test("a card dragged down onto the middle visible card lands after it", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], {
    "To Do": ["Keep A", "Skip B", "Keep C", "Skip D", "Keep E", "Skip F"],
  });
  await search(page).fill("skip");
  await expect(cardTitles(page, "To Do")).toHaveText([
    "Skip B",
    "Skip D",
    "Skip F",
  ]);
  await search(page).fill("keep");
  await expect(cardTitles(page, "To Do")).toHaveText([
    "Keep A",
    "Keep C",
    "Keep E",
  ]);

  await saving(page, () =>
    dragCardTo(page, "Keep A", page.getByText("Keep C", { exact: true })),
  );
  await clearFilters(page).click();
  await expect(cardTitles(page, "To Do")).toHaveText([
    "Skip B",
    "Keep C",
    "Keep A",
    "Skip D",
    "Keep E",
    "Skip F",
  ]);
});

test("a drop away from any card goes to the end, past the hidden cards", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do", "Done"], {
    "To Do": ["Keep A", "Skip B"],
    Done: ["Skip C", "Skip D"],
  });
  await search(page).fill("keep");
  await expect(cardTitles(page, "Done")).toHaveText([]);

  // In its own column that would only pass the hidden card, so nothing happens.
  let saves = 0;
  page.on("request", (request) => {
    if (request.headers()["next-action"]) saves += 1;
  });
  const toDo = column(page, "To Do");
  await dragCardTo(
    page,
    "Keep A",
    toDo.getByRole("button", { name: "+ Add card" }),
  );
  await page.waitForTimeout(500);
  expect(saves).toBe(0);
  await clearFilters(page).click();
  await expect(cardTitles(page, "To Do")).toHaveText(["Keep A", "Skip B"]);

  await search(page).fill("keep");
  await saving(page, () =>
    dragCardTo(
      page,
      "Keep A",
      column(page, "Done").getByText("No matching cards"),
    ),
  );
  await expect(cardTitles(page, "Done")).toHaveText(["Keep A"]);
  await clearFilters(page).click();
  await expect(cardTitles(page, "Done")).toHaveText([
    "Skip C",
    "Skip D",
    "Keep A",
  ]);
});

test("an open card stays open when the filter hides it", async ({ page }) => {
  const email = await setUpBoard(page, ["To Do"], { "To Do": ["Mine"] });
  await assign(page, "Mine", email);
  await picker(page, "Assignee").selectOption("Assigned to me");

  const dialog = await openCard(page, "Mine");
  await dialog.getByRole("button", { name: email }).click();
  await dialog.getByLabel("Assignee").selectOption("Unassigned");
  await expect(shown(page)).toHaveText("Showing 0 of 1 cards");
  await expect(dialog.getByLabel("Card title")).toHaveValue("Mine");

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(clearFilters(page)).toBeFocused();
});

test("adding or renaming a card under a filter loses nothing", async ({
  page,
}) => {
  await setUpBoard(page, ["To Do"], { "To Do": ["Alpha"] });
  const toDo = column(page, "To Do");
  await search(page).fill("alpha");

  // Added without matching: only the counts show it.
  await toDo.getByLabel("Card title").fill("Beta");
  await toDo.getByLabel("Card title").press("Enter");
  await expect(toDo.getByText("1 of 2", { exact: true })).toBeVisible();
  await expect(shown(page)).toHaveText("Showing 1 of 2 cards");
  await expect(cardTitles(page, "To Do")).toHaveText(["Alpha"]);

  // A rename that could not be saved keeps its text, though nothing matches.
  await failServerActions(page, { times: 1 });
  await page.getByRole("button", { name: "Actions for Alpha" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const rename = page.getByRole("textbox", { name: "Rename card" });
  await rename.fill("Gamma");
  await search(page).fill("nothing like this");
  await expect(toDo.getByRole("alert")).toContainText("Couldn't save");
  await expect(rename).toHaveValue("Gamma");

  await rename.press("Enter");
  await expect(rename).toHaveCount(0);
  await expect(toDo.getByText("No matching cards")).toBeVisible();
  await clearFilters(page).click();
  await expect(cardTitles(page, "To Do")).toHaveText(["Gamma", "Beta"]);
});

test("someone who leaves the workspace does not break the filter", async ({
  browser,
}) => {
  test.slow();
  const { owner, ownerContext, memberContext } = await setupSharedBoard(
    browser,
    ["To Do"],
  );
  await addCard(owner, "To Do", "Theirs");
  await addCard(owner, "To Do", "Free");
  await owner.reload();
  const option = picker(owner, "Assignee")
    .locator("option")
    .filter({ hasText: "e2e-shared-member" });
  const email = (await option.textContent())!;
  await assign(owner, "Theirs", email);
  await picker(owner, "Assignee").selectOption(email);
  await expect(cardTitles(owner, "To Do")).toHaveText(["Theirs"]);

  const members = await ownerContext.newPage();
  await members.goto(owner.url());
  await members.getByRole("link", { name: "Members", exact: true }).click();
  await members.getByRole("button", { name: "Remove", exact: true }).click();
  await members.getByRole("button", { name: "Remove member" }).click();
  await expect(members.getByText(email)).toHaveCount(0);

  // Any save brings the current members back with it.
  await addCard(owner, "To Do", "Theirs too");
  await expect(option).toHaveCount(0);
  await expect(picker(owner, "Assignee")).toHaveValue("");
  await expect(clearFilters(owner)).toHaveCount(0);
  await expect(cardTitles(owner, "To Do")).toHaveText([
    "Theirs",
    "Free",
    "Theirs too",
  ]);
  await picker(owner, "Assignee").selectOption("Unassigned");
  await expect(cardTitles(owner, "To Do")).toHaveText([
    "Theirs",
    "Free",
    "Theirs too",
  ]);

  await memberContext.close();
  await ownerContext.close();
});
