import { accessToken, expect, test } from "./auth.fixture";

test("part of a paid invoice is returned, restocked, refunded, and corrected", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const token = await accessToken(page.request, baseURL!, identity);
  const headers = { authorization: `Bearer ${token}` };
  const url = (procedure: string) => `${baseURL}/api/trpc/${procedure}`;
  const call = async (procedure: string, json: object, dates?: string[]) => {
    const meta = dates && {
      values: Object.fromEntries(dates.map(key => [key, ["Date"]])),
    };
    const response = await page.request.post(url(procedure), {
      headers,
      data: { json, meta },
    });
    const body = await response.json();
    return { ...body.result?.data.json, error: body.error?.json.message };
  };
  const stock = async () => {
    const response = await page.request.get(url("inventory.ledger.balances"), {
      headers,
    });
    return Number((await response.json()).result.data.json[0].quantity);
  };
  const account = await call("crm.accounts.create", {
    accountType: "pharmacy",
    name: "El Nour Pharmacy",
  });
  const site = await call("inventory.sites.create", {
    name: "Main store",
    code: "MAIN",
  });
  const receipt = {
    siteId: site.id,
    productName: "Cardio",
    lotNumber: "LOT-1",
    expiryDate: "2030-01-31T00:00:00.000Z",
    transactionType: "receipt",
    quantityDelta: 10,
    reason: "Opening stock",
  };
  await call("inventory.ledger.record", receipt, ["expiryDate"]);
  const product = await call("sales.products.create", {
    code: "C10",
    name: "Cardio",
    unitPrice: 100,
    taxRate: 14,
  });
  const order = await call("sales.orders.create", {
    requestId: crypto.randomUUID(),
    accountId: account.id,
    lines: [{ productId: product.id, quantity: 5 }],
  });
  const invoice = await call("sales.invoices.issue", {
    orderId: order.id,
    siteId: site.id,
    dueDate: "2030-01-01",
  });
  await call("sales.payments.record", {
    requestId: crypto.randomUUID(),
    invoiceId: invoice.id,
    amount: 570,
    method: "cash",
  });

  const returnGoods = async (quantity: string, condition: string) => {
    await page.getByRole("button", { name: "Record a return" }).click();
    const form = page.getByRole("form", { name: "Record a return" });
    await form.getByLabel("Quantity returned").fill(quantity);
    await form.getByLabel(/^Condition/).selectOption(condition);
    await form.getByLabel("Reason").fill("Customer sent it back");
    await form.getByRole("button", { name: "Save return" }).click();
    await expect(form).toHaveCount(0);
  };
  await page.goto(`/sales/invoices/${invoice.id}`);
  await returnGoods("2", "sellable");
  await returnGoods("1", "damaged");
  await expect(page.getByText("Owed to the customer")).toBeVisible();
  await expect(page.getByText("EGP 342.00", { exact: true })).toBeVisible();
  expect(await stock()).toBe(7);

  const lines = (
    await (
      await page.request.get(
        `${url("sales.invoices.get")}?input=${encodeURIComponent(JSON.stringify({ json: { id: invoice.id } }))}`,
        { headers }
      )
    ).json()
  ).result.data.json.lines;
  const attempt = {
    invoiceId: invoice.id,
    reason: "Too many units",
    lines: [
      {
        orderLineId: lines[0].id,
        lotNumber: "LOT-1",
        quantity: 3,
        condition: "sellable",
      },
    ],
  };
  expect((await call("sales.returns.create", attempt)).error).toMatch(
    /more than what was sold/
  );

  await page.goto("/sales");
  await page.getByRole("tab", { name: "Invoices" }).click();
  const row = page.getByRole("row", { name: /El Nour Pharmacy/ });
  await expect(row).toContainText("Owed to the customer EGP 342.00");
  await row.getByRole("button", { name: "Refund" }).click();
  await row.getByRole("button", { name: "Save refund" }).click();
  await expect(row).toContainText("Paid");
  const refund = {
    requestId: crypto.randomUUID(),
    invoiceId: invoice.id,
    amount: 1,
    method: "cash",
  };
  expect((await call("sales.payments.refund", refund)).error).toMatch(
    /more than what the customer is owed/
  );

  await row.getByRole("link", { name: "Open" }).click();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Credit note #1" })
    .getByRole("button", { name: "Cancel return" })
    .click();
  await page.getByLabel("Reason").fill("Recorded by mistake");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/Credit note #1 .* Cancelled/)).toBeVisible();
  // 570 invoiced, 114 still returned, 228 kept after the refund.
  await expect(page.getByText("EGP 228.00", { exact: true })).toHaveCount(2);
  expect(await stock()).toBe(5);

  await page.getByRole("link", { name: "Open" }).last().click();
  await expect(
    page.getByRole("heading", { name: "Credit note #2" })
  ).toBeVisible();
  await expect(page.getByText("Total with tax: EGP 114.00")).toBeVisible();
});
