import { accessToken, expect, test } from "./auth.fixture";

test("the operator chooses what a company can open", async ({
  operatorPage,
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  await expect(page.getByRole("button", { name: "Visit Logs" })).toBeVisible();

  await operatorPage.goto("/tenants");
  await operatorPage
    .getByRole("row", { name: identity.tenantSlug })
    .getByRole("button", { name: /^Company features/ })
    .click();
  const dialog = operatorPage.getByRole("dialog");
  await dialog.getByRole("button", { name: "Distributor" }).click();
  await expect(dialog.getByLabel(/^Medical samples/)).not.toBeChecked();
  // Closing stock closes sales too; opening sales brings stock back.
  await dialog.getByLabel(/^Warehouses and stock/).uncheck();
  await expect(dialog.getByLabel(/^Sales, invoices/)).not.toBeChecked();
  await dialog.getByLabel(/^Sales, invoices/).check();
  await expect(dialog.getByLabel(/^Warehouses and stock/)).toBeChecked();
  await dialog.getByRole("button", { name: "Save features" }).click();
  await expect(
    operatorPage.getByText("The company features were saved.")
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Sales & Collections" })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Visit Logs" })).toHaveCount(0);
  await page.goto("/visits");
  await expect(
    page.getByText("This feature is not open for your company.")
  ).toBeVisible();
  await page.goto("/operations");
  await expect(
    page.getByRole("heading", { name: "Vehicles & maintenance" })
  ).toBeVisible();
  await expect(page.getByText("Conferences")).toHaveCount(0);

  const token = await accessToken(page.request, baseURL!, identity);
  const list = (procedure: string) =>
    page.request.get(`${baseURL}/api/trpc/${procedure}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  expect((await list("visitRecords.list")).status()).toBe(403);
  expect((await list("sales.products.list")).status()).toBe(200);
});
