import { accessToken, expect, test } from "./auth.fixture";

test("prices, bonus, credit limit, collection and stock count of one customer", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const token = await accessToken(page.request, baseURL!, identity);
  const signedIn =
    (token: string | null) =>
    async (procedure: string, json: object, dates?: string[]) => {
      const response = await page.request.post(
        `${baseURL}/api/trpc/${procedure}`,
        {
          headers: { authorization: `Bearer ${token}` },
          data: {
            json,
            ...(dates && {
              meta: {
                values: Object.fromEntries(dates.map(key => [key, ["Date"]])),
              },
            }),
          },
        }
      );
      const body = await response.json();
      return {
        data: body.result?.data.json,
        error: body.error?.json.message as string | undefined,
      };
    };
  const call = signedIn(token);
  const read = async (procedure: string, json?: object, as = token) => {
    const query = json
      ? `?input=${encodeURIComponent(JSON.stringify({ json }))}`
      : "";
    const response = await page.request.get(
      `${baseURL}/api/trpc/${procedure}${query}`,
      { headers: { authorization: `Bearer ${as}` } }
    );
    return (await response.json()).result?.data.json;
  };
  const day = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  const account = await call("crm.accounts.create", {
    accountType: "pharmacy",
    name: "El Nour Pharmacy",
    phone: "01012345678",
  });
  const site = await call("inventory.sites.create", {
    name: "Main store",
    code: "MAIN",
  });
  const product = await call("sales.products.create", {
    code: "C10",
    name: "Cardio 10mg",
    unitPrice: 100,
    taxRate: 0,
  });
  for (const [lotNumber, days, quantity] of [
    ["SOON", 60, 5],
    ["LATER", 900, 50],
    ["OLD", -5, 4],
  ] as const)
    await call(
      "inventory.ledger.record",
      {
        siteId: site.data.id,
        productName: "Cardio 10mg",
        lotNumber,
        expiryDate: `${day(days)}T00:00:00.000Z`,
        transactionType: "receipt",
        quantityDelta: quantity,
        reason: "Opening stock",
      },
      ["expiryDate"]
    );

  // A price list with a special price and a bonus offer.
  await page.goto("/sales");
  await page.getByRole("tab", { name: "Price lists & offers" }).click();
  await page.getByLabel("New list name").fill("Chains");
  await page.getByRole("button", { name: "Add price list" }).click();
  await page
    .getByLabel("Add a customer to the list")
    .selectOption({ label: "El Nour Pharmacy" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove" })).toBeVisible();
  await page.getByLabel("Price on this list Cardio 10mg").fill("80");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Price saved.")).toBeVisible();
  const offer = page.getByRole("form", { name: "New bonus offer" });
  await offer.getByLabel("Product").selectOption({ label: "Cardio 10mg" });
  await offer.getByLabel("For every").fill("10");
  await offer.getByLabel("Free units").fill("1");
  await offer.getByRole("button", { name: "Add offer" }).click();
  await expect(page.getByRole("cell", { name: "10 + 1" })).toBeVisible();

  // The credit limit is set on the customer's page.
  await page.goto(`/crm/accounts/${account.data.id}`);
  const sales = page.getByRole("region", { name: "Sales and debt" });
  await sales.getByRole("button", { name: "Edit" }).click();
  await sales.getByLabel("Credit limit").fill("1000");
  await sales.getByLabel("Days to pay").fill("15");
  await sales.getByRole("button", { name: "Save" }).click();
  await expect(sales).toContainText("Chains");
  await expect(sales).toContainText("1,000.00");

  // The order uses both, and the invoice needs a reason to pass the limit.
  await page.goto("/sales");
  await page.getByRole("button", { name: "New order" }).click();
  await page
    .getByRole("combobox", { name: /^Customer/ })
    .selectOption({ label: "El Nour Pharmacy" });
  await page
    .getByRole("combobox", { name: /^Product/ })
    .selectOption({ index: 1 });
  await page.getByLabel("Quantity").fill("20");
  await expect(page.getByLabel("Free units")).toHaveAttribute(
    "placeholder",
    "2"
  );
  await page.getByRole("button", { name: "Send order" }).click();
  const order = page.getByRole("row", { name: /El Nour Pharmacy/ });
  await expect(order).toContainText("1,600.00");
  await expect(order).toContainText("20 + 2 free");
  await expect(order).toContainText("Over the credit limit");
  const [saved] = await read("sales.orders.list");
  const invoiceInput = {
    orderId: saved.id,
    siteId: site.data.id,
    dueDate: day(-40),
  };
  expect((await call("sales.invoices.issue", invoiceInput)).error).toBe(
    "This invoice takes the customer over the credit limit"
  );
  await order.getByRole("button", { name: "Create invoice" }).click();
  await order
    .getByLabel(/^Take stock from/)
    .selectOption({ label: "Main store" });
  await order.getByLabel("Payment due").fill(day(-40));
  await order
    .getByLabel("Reason to go over the credit limit")
    .fill("Owner approved it");
  await order.getByRole("button", { name: "Issue invoice" }).click();
  await expect(order).toContainText("Invoiced");
  const lots = await read("inventory.ledger.balances");
  expect(
    Object.fromEntries(
      lots.map((lot: { lotNumber: string; quantity: number }) => [
        lot.lotNumber,
        lot.quantity,
      ])
    )
  ).toEqual({ OLD: 4, LATER: 33 });

  // The late customer is on the list to remind, until a later day is agreed.
  await page.getByRole("tab", { name: "Customer balances" }).click();
  const balance = page.getByRole("row", { name: /El Nour Pharmacy/ }).first();
  await expect(balance).toContainText("Today");
  await balance.getByRole("button", { name: "Follow up" }).click();
  await expect(
    page.getByRole("link", { name: "Open in WhatsApp" })
  ).toHaveAttribute("href", /wa\.me\/201012345678\?text=.*1%2C600\.00/);
  await page.getByLabel("What the customer said").fill("Will pay next week");
  await page.getByLabel("Promised to pay on").fill(day(7));
  await page.getByRole("button", { name: "Save follow-up" }).click();
  await expect(balance).toContainText("Promised");
  await page.getByLabel(/Only customers to remind today/).check();
  await expect(
    page.getByText("No customer needs a reminder today.")
  ).toBeVisible();

  // Free units come back to stock without credit, and never more than were given.
  const [invoice] = await read("sales.invoices.list");
  const { lines } = await read("sales.invoices.get", { id: invoice.id });
  const giveBack = (quantity: number, bonusQuantity: number) =>
    call("sales.returns.create", {
      invoiceId: invoice.id,
      reason: "Customer sent it back",
      lines: [
        {
          orderLineId: lines[0].id,
          lotNumber: "LATER",
          quantity,
          bonusQuantity,
          condition: "sellable",
        },
      ],
    });
  expect((await giveBack(0, 3)).error).toMatch(/more than what was sold/);
  expect((await giveBack(5, 1)).data.total).toBe("400.00");

  await page.getByRole("tab", { name: "Sales summary" }).click();
  await expect(page.getByText("1,200.00").first()).toBeVisible();
  const summary = await read("sales.dashboard", { months: 1 });
  expect(summary).toMatchObject({
    netSales: "1200.00",
    collected: "0.00",
    debt: { owed: "1200.00", late: "1200.00" },
    products: [{ name: "Cardio 10mg", quantity: 15, net: "1200.00" }],
  });
  expect(
    await read("sales.customer", { accountId: account.data.id })
  ).toMatchObject({ yearSales: "1200.00", waitingOrders: 0 });

  // The count writes off the expired batch, and a sale meanwhile does not spoil it.
  await page.goto("/inventory");
  await page.getByRole("tab", { name: "Expiry" }).click();
  await expect(page.getByRole("row", { name: /OLD/ })).toContainText("Expired");
  await page.getByRole("tab", { name: "Stock counts" }).click();
  await page.getByLabel("Warehouse").selectOption({ label: "Main store" });
  await page.getByRole("button", { name: "Start a stock count" }).click();
  await page.getByLabel("Counted Cardio 10mg OLD").fill("0");
  await page.getByLabel("Counted Cardio 10mg LATER").fill("38");
  await page.getByRole("button", { name: "Save count" }).click();
  await expect(page.getByText("Count saved.")).toBeVisible();
  const second = await call("sales.orders.create", {
    requestId: crypto.randomUUID(),
    accountId: account.data.id,
    lines: [{ productId: product.data.id, quantity: 1 }],
  });
  await call("sales.invoices.issue", {
    ...invoiceInput,
    orderId: second.data.id,
    creditReason: "Owner approved it",
  });
  await page
    .getByRole("button", { name: "Approve and correct the stock" })
    .click();
  await expect(page.getByText("Stock count closed.")).toBeVisible();
  expect(await read("inventory.ledger.balances")).toMatchObject([
    { lotNumber: "LATER", quantity: 37 },
  ]);

  // A representative cannot give more than the offer, change terms, or see others' debt.
  const rep = { email: "mona@e2e.local", password: "first-password-123" };
  await call("directory.create", { ...rep, name: "Mona", role: "rep" });
  const login = await signedIn(null)("auth.localLogin", {
    ...rep,
    tenantSlug: identity.tenantSlug,
    returnToken: true,
  });
  const mona = signedIn(login.data.token);
  expect(
    (
      await mona("sales.orders.create", {
        requestId: crypto.randomUUID(),
        accountId: account.data.id,
        lines: [{ productId: product.data.id, quantity: 10, bonusQuantity: 2 }],
      })
    ).error
  ).toMatch(/need a manager/);
  expect(
    (
      await mona("sales.credit.setTerms", {
        accountId: account.data.id,
        creditLimit: 5,
        paymentDays: null,
      })
    ).error
  ).toMatch(/not authorized/);
  expect(await read("sales.balances", undefined, login.data.token)).toEqual([]);
  expect(
    await read(
      "sales.customer",
      { accountId: account.data.id },
      login.data.token
    )
  ).toMatchObject({
    yearSales: "0.00",
    invoices: [],
    terms: { creditLimit: null },
  });
});
