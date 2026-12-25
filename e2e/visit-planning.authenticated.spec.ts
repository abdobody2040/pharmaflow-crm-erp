import { expect, test } from "./auth.fixture";

test("a manager plans a visit and the representative completes it", async ({
  authenticatedPage: page,
  identity,
  browser,
  baseURL,
}) => {
  const password = "first-password-123";
  await page.goto("/directory");
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill("Omar Rep");
  await page.getByLabel("Work email").fill("omar@e2e.local");
  await page.getByLabel("First password").fill(password);
  await page.getByRole("button", { name: "Create employee" }).click();
  await expect(page.getByRole("cell", { name: /Omar Rep/ })).toBeVisible();

  const token = await page.evaluate(() =>
    sessionStorage.getItem("pharmaflow-local-token")
  );
  const account = await page.request.post(
    `${baseURL}/api/trpc/crm.accounts.create`,
    {
      headers: { authorization: `Bearer ${token}` },
      data: { json: { accountType: "hcp", name: "Dr. Planned Visit" } },
    }
  );
  expect(account.ok()).toBe(true);

  await page.goto("/crm/cycles");
  await page.getByPlaceholder("Plan name").fill("January cycle");
  await page.locator('input[type="date"]').first().fill("2027-01-01");
  await page.locator('input[type="date"]').last().fill("2027-01-31");
  await page.getByRole("button", { name: "Create cycle plan" }).click();
  await page.getByRole("button", { name: "Plan visits" }).click();
  await page.getByLabel(/^Representative/).selectOption({ label: "Omar Rep" });
  await page
    .getByLabel("Doctor or account")
    .selectOption({ label: "Dr. Planned Visit" });
  await page.getByLabel("Visit date and time").fill("2027-01-05T10:00");
  await page.getByRole("button", { name: "Add visit" }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Dr. Planned Visit" })
  ).toContainText("Planned");

  const context = await browser.newContext({ baseURL });
  const rep = await context.newPage();
  await rep.goto("/");
  await rep.getByLabel(/tenant slug/i).fill(identity.tenantSlug);
  await rep.getByLabel(/email address/i).fill("omar@e2e.local");
  await rep.getByLabel(/^password/i).fill(password);
  await rep.getByRole("button", { name: /sign in securely/i }).click();
  await rep.getByRole("button", { name: /My Field Day/ }).click();
  await rep.getByRole("button", { name: /Dr. Planned Visit.*normal/i }).click();
  await rep.getByPlaceholder("Visit objective").fill("Introduce the product");
  await rep
    .getByPlaceholder("Products discussed, comma separated")
    .fill("Cardio");
  await rep.getByRole("button", { name: "Record visit" }).click();
  await expect(rep.getByText(/No planned calls assigned/)).toBeVisible();
  await expect(rep.getByPlaceholder("Visit objective")).toHaveValue("");
  await context.close();

  await page.reload();
  await page.getByRole("button", { name: "Plan visits" }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Dr. Planned Visit" })
  ).toContainText("Completed");
});
