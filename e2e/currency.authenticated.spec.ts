import { accessToken, expect, test } from "./auth.fixture";

test("the administrator's currency is used for new expenses only", async ({
  authenticatedPage: page,
}) => {
  const submitExpense = async (amount: string) => {
    await page.goto("/hr");
    await page.getByRole("tab", { name: "Expenses" }).click();
    await page.getByPlaceholder(/^Amount/).fill(amount);
    await page.getByRole("button", { name: "Submit expense" }).click();
  };
  await submitExpense("40");
  await expect(page.getByText(/EGP\s?40\.00/)).toBeVisible();

  await page.goto("/settings");
  await page.getByRole("combobox", { name: /^Currency/ }).selectOption("USD");
  await page.getByRole("button", { name: "Save currency" }).click();
  await expect(page.getByText("The company currency was saved.")).toBeVisible();

  await submitExpense("25");
  await expect(page.getByText("$25.00")).toBeVisible();
  await expect(page.getByText(/EGP\s?40\.00/)).toBeVisible();
});

test("sales keep the currency they were made in", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const token = await accessToken(page.request, baseURL!, identity);
  const call = async (procedure: string, json: object) => {
    const response = await page.request.post(
      `${baseURL}/api/trpc/${procedure}`,
      { headers: { authorization: `Bearer ${token}` }, data: { json } }
    );
    const body = await response.json();
    return { data: body.result?.data.json, error: body.error?.json.message };
  };
  const account = await call("crm.accounts.create", {
    accountType: "pharmacy",
    name: "El Nour Pharmacy",
  });
  const site = await call("inventory.sites.create", {
    name: "Main store",
    code: "MAIN",
  });
  await call("inventory.ledger.record", {
    siteId: site.data.id,
    productName: "Cardio 10mg",
    lotNumber: "LOT-1",
    transactionType: "receipt",
    quantityDelta: 5,
    reason: "Opening stock",
  });
  const product = await call("sales.products.create", {
    code: "C10",
    name: "Cardio 10mg",
    unitPrice: 100,
  });
  const order = () =>
    call("sales.orders.create", {
      requestId: crypto.randomUUID(),
      accountId: account.data.id,
      lines: [{ productId: product.data.id, quantity: 1 }],
    });
  const pounds = await order();
  await call("company.setCurrency", { currency: "USD" });

  // The price was set in pounds, so it must not be charged as dollars.
  expect((await order()).error).toMatch(/price is in another currency/);
  await call("sales.products.update", {
    id: product.data.id,
    taxRate: 0,
    status: "active",
  });
  expect((await order()).error).toMatch(/price is in another currency/);

  await page.goto("/sales");
  await page.getByRole("tab", { name: "Products & prices" }).click();
  await expect(page.getByRole("cell", { name: "EGP 100.00" })).toBeVisible();
  await page.getByRole("button", { name: "Change price" }).click();
  await page.getByRole("spinbutton", { name: "Unit price" }).last().fill("2");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("cell", { name: "$2.00" })).toBeVisible();
  const dollars = await order();

  for (const { data } of [pounds, dollars])
    await call("sales.invoices.issue", {
      orderId: data.id,
      siteId: site.data.id,
      dueDate: "2030-01-01",
    });
  await page.goto("/sales");
  await page.getByRole("tab", { name: "Customer balances" }).click();
  const balances = page.getByRole("row", { name: /El Nour Pharmacy/ });
  await expect(balances).toHaveCount(2);
  await expect(balances.filter({ hasText: "EGP 100.00" })).toHaveCount(1);
  await expect(balances.filter({ hasText: "$2.00" })).toHaveCount(1);
});
