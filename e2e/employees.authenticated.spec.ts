import { expect, test } from "./auth.fixture";

test("an administrator adds a representative, who signs in and changes the password", async ({
  authenticatedPage: page,
  identity,
  browser,
  baseURL,
}) => {
  const firstPassword = "first-password-123";
  const newPassword = "second-password-456";
  await page.goto("/directory");
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill("Mona Rep");
  await page.getByLabel("Work email").fill("mona@e2e.local");
  await page.getByLabel("First password").fill(firstPassword);
  await page.getByRole("button", { name: "Create employee" }).click();
  await expect(page.getByRole("cell", { name: /Mona Rep/ })).toBeVisible();

  const context = await browser.newContext({ baseURL });
  const rep = await context.newPage();
  const signIn = async (password: string) => {
    await rep.goto("/");
    await rep.getByLabel(/tenant slug/i).fill(identity.tenantSlug);
    await rep.getByLabel(/email address/i).fill("mona@e2e.local");
    await rep.getByLabel(/^password/i).fill(password);
    await rep.getByRole("button", { name: /sign in securely/i }).click();
  };
  await signIn(firstPassword);
  await expect(rep.getByRole("button", { name: /My Field Day/ })).toBeVisible();
  await rep.goto("/settings");
  await rep.getByLabel("Current password").fill(firstPassword);
  await rep
    .getByLabel("New password (14 characters or more)")
    .fill(newPassword);
  await rep.getByLabel("Repeat the new password").fill(newPassword);
  await rep.getByRole("button", { name: "Change password" }).click();
  await expect(rep.getByText("Your password was changed.")).toBeVisible();

  await rep.evaluate(() => sessionStorage.clear());
  await signIn(newPassword);
  await expect(rep.getByRole("button", { name: /My Field Day/ })).toBeVisible();
  await context.close();
});
