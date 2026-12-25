import { expect, test } from "@playwright/test";

const password = "correct-horse-battery-staple";
const CODE_PATTERN =
  /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

async function signUp(page: import("@playwright/test").Page, email: string) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/workspaces/);
}

test("invite flow: owner generates a code and a second user joins the workspace", async ({
  browser,
}) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  const workspaceName = `Invite WS ${Date.now()}`;
  const emailA = `e2e-inv-a-${Date.now()}@example.com`;
  const emailB = `e2e-inv-b-${Date.now() + 1}@example.com`;

  // Owner A creates a workspace.
  await signUp(pageA, emailA);
  await pageA.getByLabel("Workspace name").fill(workspaceName);
  await pageA.getByRole("button", { name: "Create workspace" }).click();
  await expect(pageA.getByText(workspaceName)).toBeVisible();

  // Owner generates an invite code and copies it from the UI.
  await pageA.getByRole("button", { name: `Invite ${workspaceName}` }).click();
  const inviteCode = await pageA.getByTestId("invite-code").textContent();
  expect(inviteCode).toMatch(CODE_PATTERN);

  // User B signs up and redeems the code.
  await signUp(pageB, emailB);
  await pageB.getByLabel("Invite code").fill(inviteCode!);
  await pageB.getByRole("button", { name: "Join workspace" }).click();

  // Membership is real: B lands on the workspace's own boards page.
  await expect(pageB).toHaveURL(/\/workspaces\/.+\/boards/);
  await expect(
    pageB.getByRole("heading", { level: 1, name: workspaceName }),
  ).toBeVisible();

  await pageB.goBack();
  await expect(
    pageB.getByRole("link", { name: new RegExp(workspaceName) }),
  ).toBeVisible();

  await contextA.close();
  await contextB.close();
});

test("joining with an unknown code shows a clear error", async ({ page }) => {
  const email = `e2e-inv-c-${Date.now()}@example.com`;
  await signUp(page, email);

  await page.getByLabel("Invite code").fill("ZZZZ-ZZZZ");
  await page.getByRole("button", { name: "Join workspace" }).click();

  await expect(page.getByText("Invalid or unknown invite code.")).toBeVisible();
});

test("joining with a lowercase code lands on the workspace's boards", async ({
  browser,
}) => {
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  const stamp = Date.now();
  const workspaceName = `Lowercase WS ${stamp}`;

  await signUp(pageA, `e2e-inv-d-${stamp}@example.com`);
  await pageA.getByLabel("Workspace name").fill(workspaceName);
  await pageA.getByRole("button", { name: "Create workspace" }).click();
  await expect(pageA.getByText(workspaceName)).toBeVisible();
  await pageA.getByRole("button", { name: `Invite ${workspaceName}` }).click();
  const code = (await pageA.getByTestId("invite-code").textContent())!;

  await signUp(pageB, `e2e-inv-e-${stamp}@example.com`);
  await pageB
    .getByLabel("Invite code")
    .fill(` ${code.toLowerCase().replace("-", "")} `);
  await pageB.getByRole("button", { name: "Join workspace" }).click();

  await expect(pageB).toHaveURL(/\/workspaces\/[^/]+\/boards$/);
  await expect(
    pageB.getByRole("heading", { level: 1, name: workspaceName }),
  ).toBeVisible();

  await contextA.close();
  await contextB.close();
});

test("a failed invite request shows an error and can be retried", async ({
  page,
}) => {
  const stamp = Date.now();
  const workspaceName = `Retry WS ${stamp}`;
  await signUp(page, `e2e-inv-f-${stamp}@example.com`);
  await page.getByLabel("Workspace name").fill(workspaceName);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByText(workspaceName)).toBeVisible();

  await page.route(
    "**/api/invites",
    (route) =>
      route.fulfill({
        status: 500,
        json: { error: "Invite service is down." },
      }),
    { times: 1 },
  );

  const invite = page.getByRole("button", {
    name: `Invite ${workspaceName}`,
  });
  await invite.click();

  const error = page
    .getByRole("alert")
    .filter({ hasText: "Invite service is down." });
  await expect(error).toBeVisible();
  await expect(error).toHaveClass(/--color-danger/);

  await invite.click();
  await expect(page.getByTestId("invite-code")).toHaveText(CODE_PATTERN);
  await expect(error).toHaveCount(0);
});
