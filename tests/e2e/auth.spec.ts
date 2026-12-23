import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

const password = "correct-horse-battery-staple";

test("signs up, lands on /workspaces, and stays logged in after reload", async ({
  page,
}) => {
  const email = `e2e-auth-${Date.now()}@example.com`;
  await page.goto("/signup");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();

  await expect(page).toHaveURL(/\/workspaces/);
  await expect(
    page.getByText(`Signed in as ${email}`),
  ).toBeVisible();

  await page.reload();

  await expect(page).toHaveURL(/\/workspaces/);
  await expect(
    page.getByText(`Signed in as ${email}`),
  ).toBeVisible();
});

test("logs in again after signing out", async ({ page }) => {
  const email = `e2e-auth-${Date.now() + 1}@example.com`;
  await page.goto("/signup");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();

  await expect(page).toHaveURL(/\/workspaces/);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL(/\/workspaces/);
  await expect(
    page.getByText(`Signed in as ${email}`),
  ).toBeVisible();
});

test("redirects an unauthenticated user away from /workspaces", async ({
  page,
}) => {
  await page.goto("/workspaces");
  await expect(page).toHaveURL(/\/login/);
});

test("returns to the requested page after login", async ({ page }) => {
  const email = `e2e-auth-${Date.now() + 2}@example.com`;
  await signUp(page, email);

  await page.getByLabel("Workspace name").fill("Return here");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByRole("link", { name: /Return here/ }).click();
  await page.getByLabel("Board title").fill("Deep link");
  await page.getByRole("button", { name: "Create board" }).click();
  await page.getByText("Deep link", { exact: true }).click();
  await expect(page).toHaveURL(/\/boards\/[^/]+$/);
  const boardPath = `${new URL(page.url()).pathname}?from=link`;

  await page.context().clearCookies();
  await page.goto(boardPath);
  await expect(page).toHaveURL(
    `/login?next=${encodeURIComponent(boardPath)}`,
  );

  // The destination has to survive switching between the two forms.
  await page.getByRole("link", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/signup\?next=/);
  await page.getByRole("link", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login\?next=/);

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL(boardPath);
});

test("ignores an off-site next value and unknown error text", async ({
  page,
}) => {
  const email = `e2e-auth-${Date.now() + 3}@example.com`;
  await signUp(page, email);
  await page.context().clearCookies();

  await page.goto("/login?next=//evil.com&error=Call%20555-0100%20now");
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByText("Call 555-0100 now")).toHaveCount(0);

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL("/workspaces");
});
