import { accessToken, expect, test } from "./auth.fixture";

test("an order becomes an invoice, deducts stock, and is collected", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const token = await accessToken(page.request, baseURL!, identity);
  const call = async (procedure: string, json: object, dates?: string[]) => {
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
      ok: response.ok(),
      data: body.result?.data.json,
      error: body.error?.json.message,
    };
  };
  const account = await call("crm.accounts.create", {
    accountType: "pharmacy",
    name: "El Nour Pharmacy",
  });
  const site = await call("inventory.sites.create", {
    name: "Main store",
    code: "MAIN",
  });
  await call(
    "inventory.ledger.record",
    {
      siteId: site.data.id,
      productName: "Cardio 10mg",
      lotNumber: "LOT-1",
      expiryDate: "2030-01-31T00:00:00.000Z",
      transactionType: "receipt",
      quantityDelta: 5,
      reason: "Opening stock",
    },
    ["expiryDate"]
  );

  await page.goto("/sales");
  await page.getByRole("tab", { name: "Products & prices" }).click();
  await page.getByLabel("Product code").fill("C10");
  await page.getByLabel("Product name").fill("Cardio 10mg");
  await page.getByLabel("Unit price").fill("100.50");
  await page.getByLabel("Tax %").fill("14");
  await page.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByRole("cell", { name: "Cardio 10mg" })).toBeVisible();

  await page.getByRole("tab", { name: "Orders" }).click();
  await page.getByRole("button", { name: "New order" }).click();
  await page
    .getByRole("combobox", { name: /^Customer/ })
    .selectOption({ label: "El Nour Pharmacy" });
  await page
    .getByRole("combobox", { name: /^Product/ })
    .selectOption({ index: 1 });
  await page.getByLabel("Quantity").fill("3");
  await page.getByLabel("Discount %").fill("10");
  await page.getByRole("button", { name: "Send order" }).click();
  const order = page.getByRole("row", { name: /El Nour Pharmacy/ });
  await expect(order).toContainText("309.34");

  await order.getByRole("button", { name: "Create invoice" }).click();
  await order
    .getByLabel(/^Take stock from/)
    .selectOption({ label: "Main store" });
  await order.getByRole("button", { name: "Issue invoice" }).click();
  await expect(order).toContainText("Invoiced");

  await page.getByRole("tab", { name: "Invoices" }).click();
  const invoice = page.getByRole("row", { name: /El Nour Pharmacy/ });
  await invoice.getByRole("button", { name: "Collect" }).click();
  await invoice.getByLabel("Amount").fill("100");
  await invoice.getByRole("button", { name: "Save payment" }).click();
  await expect(invoice).toContainText("209.34");
  await page.getByRole("tab", { name: "Customer balances" }).click();
  await expect(
    page.getByRole("row", { name: /El Nour Pharmacy/ })
  ).toContainText("209.34");

  await page.getByRole("tab", { name: "Invoices" }).click();
  await invoice.getByRole("link", { name: "Open" }).click();
  await expect(page.getByText(/LOT-1/)).toBeVisible();
  const invoiceId = page.url().split("/").pop();
  expect(
    (
      await call("sales.payments.record", {
        requestId: crypto.randomUUID(),
        invoiceId,
        amount: 209.35,
        method: "cash",
      })
    ).error
  ).toMatch(/more than what is left/);
  expect(
    (
      await call("sales.invoices.void", {
        id: invoiceId,
        reason: "Wrong order",
      })
    ).error
  ).toMatch(/Reverse the invoice's payments/);

  // Two units are left, so only one of two simultaneous two-unit invoices may succeed.
  const products = await page.request.get(
    `${baseURL}/api/trpc/sales.products.list`,
    {
      headers: { authorization: `Bearer ${token}` },
    }
  );
  const productId = (await products.json()).result.data.json[0].id;
  const orders = await Promise.all(
    [1, 2].map(() =>
      call("sales.orders.create", {
        requestId: crypto.randomUUID(),
        accountId: account.data.id,
        lines: [{ productId, quantity: 2 }],
      })
    )
  );
  const results = await Promise.all(
    orders.map(item =>
      call("sales.invoices.issue", {
        orderId: item.data.id,
        siteId: site.data.id,
        dueDate: "2030-01-01",
      })
    )
  );
  expect(results.filter(result => result.ok)).toHaveLength(1);
  expect(results.find(result => !result.ok)?.error).toMatch(
    /Not enough valid stock/
  );

  await page.getByRole("button", { name: "Reverse payment" }).click();
  await page.getByLabel("Reason").fill("Recorded by mistake");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/Reversal/)).toBeVisible();
  await page.getByRole("button", { name: "Void invoice" }).click();
  await page.getByLabel("Reason").fill("Customer refused it");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Voided", { exact: true })).toBeVisible();
  const balances = await page.request.get(
    `${baseURL}/api/trpc/inventory.ledger.balances`,
    {
      headers: { authorization: `Bearer ${token}` },
    }
  );
  expect((await balances.json()).result.data.json).toMatchObject([
    { quantity: 3, lotNumber: "LOT-1" },
  ]);
});

test("a representative sees only their own sales and cannot issue an invoice", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const signedIn =
    (token: string | null) => async (procedure: string, json?: object) => {
      const url = `${baseURL}/api/trpc/${procedure}`;
      const headers = { authorization: `Bearer ${token}` };
      const response = json
        ? await page.request.post(url, { headers, data: { json } })
        : await page.request.get(url, { headers });
      const body = await response.json();
      return { data: body.result?.data.json, code: body.error?.json.data.code };
    };
  const admin = signedIn(
    await accessToken(page.request, baseURL!, identity)
  );
  const signInRep = async (name: string) => {
    const email = `${name}@e2e.local`;
    const password = "first-password-123";
    await admin("directory.create", { name, email, password, role: "rep" });
    const login = await signedIn(null)("auth.localLogin", {
      tenantSlug: identity.tenantSlug,
      email,
      password,
      returnToken: true,
    });
    return signedIn(login.data.token);
  };
  const [mona, omar] = [await signInRep("mona"), await signInRep("omar")];
  const account = await admin("crm.accounts.create", {
    accountType: "pharmacy",
    name: "El Nour Pharmacy",
  });
  const product = { code: "C10", name: "Cardio", unitPrice: 10, taxRate: 0 };
  expect((await mona("sales.products.create", product)).code).toBe("FORBIDDEN");
  const { data } = await admin("sales.products.create", product);
  const order = await mona("sales.orders.create", {
    requestId: crypto.randomUUID(),
    accountId: account.data.id,
    lines: [{ productId: data.id, quantity: 1 }],
  });

  expect((await mona("sales.orders.list")).data).toHaveLength(1);
  expect((await omar("sales.orders.list")).data).toHaveLength(0);
  expect((await omar("sales.orders.cancel", { id: order.data.id })).code).toBe(
    "BAD_REQUEST"
  );
  expect(
    (
      await mona("sales.invoices.issue", {
        orderId: order.data.id,
        siteId: account.data.id,
        dueDate: "2030-01-01",
      })
    ).code
  ).toBe("FORBIDDEN");
});
