import { expect, test } from "./auth.fixture";
import { adminOf, buy, sell, signInAs, type Api } from "./company";

const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
}).format(new Date());
const month = { from: `${today.slice(0, 7)}-01`, to: today };

async function startCompany(admin: Api) {
  const site = await admin.post("inventory.sites.create", {
    name: "Main store",
    code: "MAIN",
  });
  const account = await admin.post("crm.accounts.create", {
    accountType: "pharmacy",
    name: "El Nour Pharmacy",
  });
  const product = await admin.post("sales.products.create", {
    code: "C10",
    name: "Cardio 10mg",
    unitPrice: 100,
    taxRate: 14,
  });
  return {
    siteId: site.data.id as string,
    accountId: account.data.id as string,
    productId: product.data.id as string,
  };
}

const amounts = (rows: { name: string; amount: string }[]) =>
  Object.fromEntries(rows.map(row => [row.name, row.amount]));

test("purchases, sales, cheques and expenses reach the books and the books balance", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const admin = await adminOf(page.request, baseURL!, identity);
  const { siteId, accountId, productId } = await startCompany(admin);
  const orderId = await buy(admin, siteId, {
    productName: "Cardio 10mg",
    quantity: 10,
    unitCost: 50,
    supplierName: "United Pharma",
  });
  const [supplier] = (await admin.get("suppliers.list")).data;
  expect(supplier.name).toBe("United Pharma");
  const choices = (await admin.get("suppliers.accounts")).data;
  const accountOf = (name: string) =>
    [...choices.money, ...choices.charge].find(
      (row: { name: string }) => row.name === name
    ).id;
  const bill = (quantity: number, reference: string) => ({
    requestId: crypto.randomUUID(),
    supplierId: supplier.id,
    reference,
    invoiceDate: today,
    dueDate: today,
    lines: [
      {
        purchaseOrderId: orderId,
        description: "Cardio 10mg",
        quantity,
        unitCost: 52,
        taxRate: 14,
      },
    ],
  });
  expect(
    (await admin.post("suppliers.invoices.record", bill(11, "A-1"))).error
  ).toMatch(/more than what arrived/);
  const goods = await admin.post("suppliers.invoices.record", bill(10, "A-1"));
  expect(
    (await admin.post("suppliers.invoices.record", bill(1, "A-1"))).error
  ).toMatch(/already recorded/);
  expect(
    (await admin.post("suppliers.invoices.record", bill(1, "A-2"))).error
  ).toMatch(/more than what arrived/);
  await admin.post("suppliers.invoices.record", {
    ...bill(1, "RENT-1"),
    lines: [
      {
        expenseAccountId: accountOf("Rent"),
        description: "Office rent",
        quantity: 1,
        unitCost: 1000,
        taxRate: 0,
      },
    ],
  });

  const invoiceId = await sell(admin, siteId, {
    accountId,
    productId,
    quantity: 4,
  });
  const sale = (await admin.get("sales.invoices.get", { id: invoiceId })).data;
  await admin.post("sales.returns.create", {
    invoiceId,
    reason: "Customer changed the order",
    lines: [
      {
        orderLineId: sale.lines[0].id,
        lotNumber: "LOT-1",
        quantity: 1,
        condition: "sellable",
      },
    ],
  });
  const collect = (amount: number, method: string, more = {}) =>
    admin.post("sales.payments.record", {
      requestId: crypto.randomUUID(),
      invoiceId,
      amount,
      method,
      ...more,
    });
  await collect(100, "cash");
  await collect(150, "cheque", {
    reference: "CH-7001",
    cheque: { dueDate: "2035-02-01", bankName: "Banque Misr" },
  });
  await collect(50, "cheque", { reference: "CH-7002" });
  const pay = await admin.post("suppliers.payments.record", {
    requestId: crypto.randomUUID(),
    supplierId: supplier.id,
    invoiceId: goods.data.id,
    amount: 300,
    method: "cheque",
    reference: "CH-9001",
    paidOn: today,
    cheque: { dueDate: "2035-03-01" },
  });
  expect(pay.error).toBeUndefined();
  const left = (await admin.get("suppliers.get", { id: supplier.id })).data;
  expect(left.invoices.map((row: { left: string }) => row.left).sort()).toEqual(
    ["1000.00", "292.80"]
  );
  const tooMuch = await admin.post("suppliers.payments.record", {
    requestId: crypto.randomUUID(),
    supplierId: supplier.id,
    invoiceId: goods.data.id,
    amount: 300,
    method: "cash",
    paidOn: today,
  });
  expect(tooMuch.error).toMatch(/more than what is left/);

  const cheques = (await admin.get("accounting.cheques.list")).data;
  const cheque = (number: string) =>
    cheques.find((row: { number: string }) => row.number === number);
  expect(cheque("CH-7001")).toMatchObject({
    direction: "received",
    dueDate: "2035-02-01",
    party: "El Nour Pharmacy",
  });
  const change = (number: string, event: string, moneyAccountId?: string) =>
    admin.post("accounting.cheques.change", {
      id: cheque(number).id,
      event,
      date: today,
      moneyAccountId,
    });
  expect((await change("CH-7001", "cleared")).error).toMatch(/bank account/);
  await change("CH-7001", "cleared", accountOf("Main bank account"));
  // The bank account was cleared by mistake, so it is undone and cleared again.
  await change("CH-7001", "uncleared");
  await change("CH-7001", "cleared", accountOf("Main bank account"));
  expect((await change("CH-7001", "returned")).error).toMatch(/does not fit/);
  await change("CH-7002", "returned");
  await change("CH-9001", "returned");
  // Both returned cheques brought back what was owed.
  const [invoice] = (await admin.get("sales.invoices.list")).data;
  expect(invoice.outstanding).toBe("92.00");
  const after = (await admin.get("suppliers.get", { id: supplier.id })).data;
  expect(
    after.invoices.map((row: { left: string }) => row.left).sort()
  ).toEqual(["1000.00", "592.80"]);

  const spent = {
    requestId: crypto.randomUUID(),
    kind: "paid",
    moneyAccountId: accountOf("Main cash box"),
    accountId: accountOf("Utilities and office"),
    amount: 57,
    taxRate: 14,
    date: today,
    description: "Printer paper",
  };
  const first = await admin.post("accounting.money.record", spent);
  // The same request again changes nothing.
  expect((await admin.post("accounting.money.record", spent)).data.id).toBe(
    first.data.id
  );

  const result = (await admin.get("accounting.reports.profitLoss", month)).data;
  expect(amounts(result.sales)).toEqual({
    Sales: "400.00",
    "Sales returns": "-100.00",
  });
  expect(amounts(result.goods)).toEqual({
    "Cost of goods sold": "150.00",
    "Purchase price differences": "20.00",
  });
  expect(amounts(result.expenses)).toEqual({
    Rent: "1000.00",
    "Utilities and office": "50.00",
  });
  expect([result.gross, result.net]).toEqual(["130.00", "-920.00"]);

  const sheet = (
    await admin.get("accounting.reports.balanceSheet", { on: today })
  ).data;
  expect(amounts(sheet.assets)).toEqual({
    "Main cash box": "43.00",
    "Main bank account": "150.00",
    Customers: "92.00",
    Stock: "350.00",
    "Tax paid on purchases": "79.80",
  });
  expect(amounts(sheet.liabilities)).toEqual({
    Suppliers: "1592.80",
    "Tax charged on sales": "42.00",
  });
  expect(Number(sheet.assetsTotal)).toBeCloseTo(
    Number(sheet.liabilitiesTotal) + Number(sheet.equityTotal)
  );

  const tax = (await admin.get("accounting.reports.tax", month)).data;
  expect(tax.sales).toEqual([
    { taxRate: "14.00", base: "300.00", tax: "42.00" },
  ]);
  expect(tax.purchases).toEqual([
    { taxRate: "14.00", base: "570.00", tax: "79.80" },
    { taxRate: "0.00", base: "1000.00", tax: "0.00" },
  ]);
  expect(tax.due).toBe("-37.80");
  const trial = (await admin.get("accounting.reports.trialBalance", month))
    .data;
  expect(trial.debit).toBe(trial.credit);

  expect(
    (await admin.post("company.setCurrency", { currency: "USD" })).error
  ).toMatch(/cannot change/);

  // A return, and then the whole supplier invoice, taken back.
  await admin.post("suppliers.invoices.void", {
    id: goods.data.id,
    reason: "Entered twice",
  });
  const returned = (await admin.get("sales.invoices.get", { id: invoiceId }))
    .data.returns[0];
  await admin.post("sales.returns.void", {
    id: returned.id,
    reason: "It was not returned",
  });
  const again = (
    await admin.get("accounting.reports.balanceSheet", { on: today })
  ).data;
  expect(amounts(again.assets)).toMatchObject({
    Customers: "206.00",
    Stock: "300.00",
    "Tax paid on purchases": "7.00",
  });
  expect(amounts(again.liabilities)).toMatchObject({
    "Goods received, not invoiced yet": "500.00",
    "Tax charged on sales": "56.00",
  });
  expect(Number(again.assetsTotal)).toBeCloseTo(
    Number(again.liabilitiesTotal) + Number(again.equityTotal)
  );
});

test("stock without a cost waits for one, and margins follow the average cost", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const admin = await adminOf(page.request, baseURL!, identity);
  const { siteId, accountId, productId } = await startCompany(admin);
  await admin.post(
    "inventory.ledger.record",
    {
      siteId,
      productName: "Cardio 10mg",
      lotNumber: "OLD",
      expiryDate: "2034-01-31T00:00:00.000Z",
      transactionType: "receipt",
      quantityDelta: 10,
      reason: "Opening stock",
    },
    ["expiryDate"]
  );
  await sell(admin, siteId, { accountId, productId, quantity: 5 });
  const margins = async (by = "product") =>
    (await admin.get("costing.margins", { ...month, by })).data;
  expect((await margins()).rows[0]).toMatchObject({
    revenue: "500.00",
    cost: "0.00",
    uncosted: true,
  });
  expect((await admin.get("costing.stock")).data.waiting).toEqual([
    "Cardio 10mg",
  ]);

  await page.goto("/costs");
  const row = page.getByRole("row", { name: /Cardio 10mg/ });
  await row.getByRole("button", { name: "Set cost" }).click();
  await row.getByLabel("Unit cost").fill("40");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("200.00");
  // Five left at 40 and five more at 60 average 50.
  await buy(admin, siteId, {
    productName: "Cardio 10mg",
    quantity: 5,
    unitCost: 60,
    supplierName: "United Pharma",
  });
  await sell(admin, siteId, { accountId, productId, quantity: 2 });
  for (const by of ["product", "customer", "seller"])
    expect(await margins(by)).toMatchObject({
      revenue: "700.00",
      cost: "300.00",
      profit: "400.00",
      rows: [{ quantity: 7, uncosted: false }],
    });
  const sheet = (
    await admin.get("accounting.reports.balanceSheet", { on: today })
  ).data;
  expect(amounts(sheet.assets).Stock).toBe("400.00");
  expect(amounts(sheet.equity)["Opening balances"]).toBe("400.00");
});

test("a bank statement is matched with the books and a closed month stays closed", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const admin = await adminOf(page.request, baseURL!, identity);
  const money = (await admin.get("accounting.accounts.money")).data;
  const bank = money.find(
    (row: { name: string }) => row.name === "Main bank account"
  ).id;
  const chart = (await admin.get("accounting.accounts.list")).data;
  const account = (name: string) =>
    chart.find((row: { name: string }) => row.name === name).id;
  const record = (kind: string, name: string, amount: number, date: string) =>
    admin.post("accounting.money.record", {
      requestId: crypto.randomUUID(),
      kind,
      moneyAccountId: bank,
      accountId: account(name),
      amount,
      date,
      description: `${name} by transfer`,
    });
  await record("received", "Capital", 5000, "2026-01-05");
  await record("paid", "Rent", 1000, "2026-01-10");

  await page.goto("/accounting");
  await page.getByRole("tab", { name: "Bank statements" }).click();
  const statement = {
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Account 100200\nDate,Details,Debit,Credit\n" +
        '06/01/2026,"Deposit, branch 12",,"5,000.00"\n' +
        '11/01/2026,Transfer out,"1,000.00",\n' +
        "31/01/2026,Monthly charges,25.00,\n"
    ),
  };
  await page.getByLabel("Statement file").setInputFiles(statement);
  await page.getByRole("button", { name: "Add 3 lines" }).click();
  const charges = page.getByRole("row", { name: /Monthly charges/ });
  await expect(charges).toBeVisible();
  // The other two found their match by themselves.
  await expect(
    page
      .getByRole("row", { name: /Transfer out/ })
      .getByRole("button", { name: "Remove match" })
  ).toBeVisible();
  await charges.getByRole("button", { name: "Enter in the books" }).click();
  await charges
    .getByRole("combobox", { name: /^Account/ })
    .selectOption({ label: "Bank charges" });
  await charges.getByRole("button", { name: "Save" }).click();
  await expect(
    charges.getByRole("button", { name: "Remove match" })
  ).toBeVisible();
  const open = (await admin.get("accounting.bank.open", { accountId: bank }))
    .data;
  expect(open).toMatchObject({ balance: "3975.00", open: [], book: [] });

  // The same file again adds nothing.
  await page.getByLabel("Statement file").setInputFiles(statement);
  await page.getByRole("button", { name: "Add 3 lines" }).click();
  await expect(page.getByText(/3 were already here/)).toBeVisible();

  const accountant = await signInAs(
    page.request,
    baseURL!,
    identity,
    admin,
    "accountant"
  );
  await accountant.post("accounting.period.close", { through: "2026-01-31" });
  expect((await record("paid", "Rent", 10, "2026-01-31")).error).toMatch(
    /closed period/
  );
  expect(
    (await accountant.post("accounting.period.close", { through: null })).error
  ).toMatch(/Only an administrator/);
  expect(
    (await admin.post("accounting.period.close", { through: null })).error
  ).toBeUndefined();
});

test("only the people who keep the books can see or change them", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  const admin = await adminOf(page.request, baseURL!, identity);
  for (const role of ["rep", "hr", "manager"]) {
    const person = await signInAs(
      page.request,
      baseURL!,
      identity,
      admin,
      role
    );
    expect((await person.get("accounting.overview")).code).toBe("FORBIDDEN");
    expect(
      (await person.get("accounting.reports.profitLoss", month)).code
    ).toBe("FORBIDDEN");
    expect((await person.get("costing.stock")).code).toBe(
      role === "manager" ? undefined : "FORBIDDEN"
    );
  }
  const accountant = await signInAs(
    page.request,
    baseURL!,
    identity,
    admin,
    "accountant"
  );
  expect((await accountant.get("accounting.overview")).code).toBeUndefined();
  expect((await accountant.get("sales.balances")).code).toBeUndefined();
  expect((await accountant.get("hr.expenses.list")).code).toBe("FORBIDDEN");
});

test("a supplier invoice is recorded, paid from an advance, and taken back on the screen", async ({
  authenticatedPage: page,
}) => {
  await page.goto("/suppliers");
  await page.getByRole("button", { name: "Add supplier" }).click();
  await page.getByLabel("Supplier name").fill("Delta Cold Transport");
  await page.getByRole("button", { name: "Save supplier" }).click();
  await page
    .getByRole("row", { name: /Delta Cold Transport/ })
    .getByRole("link", { name: "Open" })
    .click();

  await page.getByRole("button", { name: "Pay in advance" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("200");
  await page.getByRole("button", { name: "Save the payment" }).click();
  await expect(page.getByText("Nothing was paid")).toHaveCount(0);

  await page.getByRole("button", { name: "Record an invoice" }).click();
  await page.getByLabel("Number on the supplier's invoice").fill("TR-55");
  await page.getByRole("button", { name: "Add a service or expense" }).click();
  await page.getByLabel("Expense").selectOption({ label: "Other expenses" });
  await page.getByLabel("Description").fill("Refrigerated truck");
  await page.getByLabel("Unit cost").fill("500");
  await page.getByLabel("Tax %").fill("14");
  await page.getByRole("button", { name: "Save invoice" }).click();
  const invoice = page.getByRole("row", { name: /TR-55.*Refrigerated/ });
  await expect(invoice).toContainText("570.00");

  await invoice.getByRole("button", { name: "Use the advance" }).click();
  await expect(invoice).toContainText("370.00");
  await invoice.getByRole("button", { name: "Pay", exact: true }).click();
  await invoice.getByRole("button", { name: "Save the payment" }).click();
  await expect(invoice).toContainText("Paid");
  await expect(invoice.getByRole("button", { name: "Pay" })).toHaveCount(0);

  // The bank transfer is taken back first; voiding then frees the advance again.
  await page
    .getByRole("row", { name: /Bank transfer.*370\.00/ })
    .getByRole("button", { name: "Take back the payment" })
    .click();
  await page.getByLabel("Reason").fill("Wrong supplier");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(invoice).toContainText("370.00");
  await invoice.getByRole("button", { name: "Void" }).click();
  await page.getByLabel("Reason").fill("Wrong supplier");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(invoice).toContainText("Voided");
  await page.goto("/suppliers");
  await expect(
    page.getByRole("row", { name: /Delta Cold Transport/ })
  ).toContainText("200.00");
});
