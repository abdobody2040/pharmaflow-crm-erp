import mysql from "mysql2/promise";
import superjson from "superjson";
import { nextPeriod, periodAt } from "../shared/incentives";
import { accessToken, databaseConfig, expect, test } from "./auth.fixture";

test("a plan is set up, followed, approved and paid through payroll", async ({
  authenticatedPage: page,
  browser,
  identity,
  baseURL,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const admin = await accessToken(page.request, baseURL!, identity);
  const send = async (
    method: "post" | "get",
    procedure: string,
    json: object,
    token = admin
  ) => {
    const response = await page.request[method](
      `${baseURL}/api/trpc/${procedure}`,
      {
        headers: { authorization: `Bearer ${token}` },
        ...(method === "post"
          ? { data: superjson.serialize(json) }
          : { params: { input: superjson.stringify(json) } }),
      }
    );
    const body = await response.json();
    return { data: body.result?.data.json, error: body.error?.json.message };
  };
  const call = async (procedure: string, json: object, token?: string) => {
    const { data, error } = await send("post", procedure, json, token);
    expect(error, procedure).toBeUndefined();
    return data;
  };
  const password = "Throwaway-Pass-2026";
  const people = {} as Record<
    "Sara" | "Omar",
    { id: number; email: string; token: string }
  >;
  for (const name of ["Sara", "Omar"] as const) {
    const email = `${name.toLowerCase()}@example.com`;
    const { id } = await call("directory.create", {
      name,
      email,
      role: "rep",
      password,
      territory: name === "Omar" ? "delta" : undefined,
    });
    const login = { email, password, tenantSlug: identity.tenantSlug };
    people[name] = {
      id,
      email,
      token: await accessToken(page.request, baseURL!, login),
    };
  }
  const territory = await call("crm.territories.create", {
    name: "Delta",
    code: "DLT",
  });
  const account = await call("crm.accounts.create", {
    accountType: "pharmacy",
    name: "El Nour Pharmacy",
    territoryId: territory.id,
  });
  const site = await call("inventory.sites.create", {
    name: "Main store",
    code: "MAIN",
  });
  await call("inventory.ledger.record", {
    siteId: site.id,
    productName: "Cardio 10mg",
    lotNumber: "LOT-1",
    transactionType: "receipt",
    quantityDelta: 1000,
    reason: "Opening stock",
  });
  const product = await call("sales.products.create", {
    code: "C10",
    name: "Cardio 10mg",
    unitPrice: 100,
    taxRate: 14,
  });
  const sell = async (quantity: number) => {
    const order = await call(
      "sales.orders.create",
      {
        requestId: crypto.randomUUID(),
        accountId: account.id,
        lines: [{ productId: product.id, quantity }],
      },
      people.Sara.token
    );
    return call("sales.invoices.issue", {
      orderId: order.id,
      siteId: site.id,
      dueDate: "2030-01-01",
    });
  };
  const month = periodAt(new Date(), "month");
  const last = nextPeriod(month, "month", -1);
  const database = await mysql.createConnection(databaseConfig());
  const moveToLastMonth = (table: string, id: string, column = "createdAt") =>
    database.execute(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [
      `${last.slice(0, 7)}-15 10:00:00`,
      id,
    ]);

  // Last month: 90 sold, 5 returned, and 20 more on an invoice that is voided this month.
  const main = await sell(90);
  await moveToLastMonth("salesInvoices", main.id);
  const details = (await send("get", "sales.invoices.get", { id: main.id }))
    .data;
  const goodsBack = await call("sales.returns.create", {
    invoiceId: main.id,
    reason: "Damaged box",
    lines: [
      {
        orderLineId: details.lines[0].id,
        lotNumber: "LOT-1",
        quantity: 5,
        condition: "damaged",
      },
    ],
  });
  await moveToLastMonth("salesReturns", goodsBack.id);
  const voided = await sell(20);
  await moveToLastMonth("salesInvoices", voided.id);
  await call("sales.invoices.void", { id: voided.id, reason: "Wrong order" });

  // Sara's visit was corrected by the administrator and still counts once, for her.
  const visit = await call(
    "compliance.visits.create",
    {
      accountName: "El Nour Pharmacy",
      accountId: account.id,
      objective: "Introduce Cardio",
      productsDiscussed: ["Cardio 10mg"],
      occurredAt: new Date(`${last.slice(0, 7)}-10T10:00:00Z`),
    },
    people.Sara.token
  );
  await call("compliance.visits.create", {
    accountName: "El Nour Pharmacy",
    accountId: account.id,
    objective: "Introduce Cardio, corrected",
    productsDiscussed: ["Cardio 10mg"],
    occurredAt: new Date(`${last.slice(0, 7)}-11T10:00:00Z`),
    supersedesId: visit.id,
    reasonForChange: "Wrong day was entered",
  });

  await page.goto("/incentives");
  await page.getByRole("button", { name: "New plan" }).click();
  await page.getByLabel("Plan name").fill("Monthly bonus");
  await page.getByLabel("Starts in").selectOption(last);
  await page.getByLabel("Target", { exact: true }).fill("10000");
  await page.getByLabel("Share %").fill("80");
  await page.getByRole("button", { name: "Add goal" }).click();
  await page
    .getByRole("combobox", { name: /^Goal/ })
    .last()
    .selectOption("visits");
  await page.getByLabel("Target", { exact: true }).last().fill("1");
  await expect(page.getByLabel("Share %").last()).toHaveValue("20");
  await page.getByLabel(/^Full bonus at 100%/).fill("5000");
  await expect(page.getByText(/80%: EGP\s?2,500\.00/)).toBeVisible();
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(page.getByText("Plan saved.")).toBeVisible();

  // Net 10,500 (105%) at 80%, and 1 visit (100%) at 20%: 104% pays the full bonus.
  await page.getByRole("tab", { name: "Results" }).click();
  await page.getByRole("combobox", { name: /^Period/ }).selectOption(last);
  const sara = page.getByRole("row", { name: /^Sara/ });
  await expect(sara).toContainText(/EGP\s?10,500\.00 out of EGP\s?10,000\.00/);
  await expect(sara).toContainText("104%");
  await expect(sara).toContainText(/EGP\s?5,000\.00/);
  await expect(page.getByRole("row", { name: /^Omar/ })).toContainText(
    /EGP\s?0\.00/
  );

  await sara.getByRole("button", { name: "Change targets" }).click();
  await sara.getByRole("spinbutton").first().fill("12000");
  await sara.getByRole("button", { name: "Save targets" }).click();
  await expect(page.getByText("Targets saved.")).toBeVisible();
  // 87.5% of 80 and 100% of 20 make 90%.
  await expect(sara).toContainText("90%");
  await expect(sara).toContainText(/EGP\s?2,500\.00/);

  const plan = (await send("get", "incentives.plans.list", {})).data[0];
  const key = { planId: plan.id, period: last };
  expect(
    (await send("post", "incentives.results.approve", { ...key, total: 5000 }))
      .error
  ).toMatch(/figures changed/);
  expect(
    (
      await send("post", "incentives.results.approve", {
        planId: plan.id,
        period: month,
        total: 0,
      })
    ).error
  ).toMatch(/after it ends/);

  await page.getByRole("button", { name: "Approve incentives" }).click();
  await expect(page.getByText("Incentives approved.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Change targets" })
  ).toHaveCount(0);

  // Later changes leave the approved figures alone; the voided invoice counts this month.
  await call("incentives.plans.update", {
    id: plan.id,
    terms: {
      ...plan.terms,
      rule: {
        method: "commission",
        base: "net_sales",
        levels: [{ from: 0, percent: 50 }],
      },
      goals: [],
    },
  });
  const result = async (period: string, name: string) =>
    (
      await send("get", "incentives.results.period", {
        planId: plan.id,
        period,
      })
    ).data.rows.find((row: { repName: string }) => row.repName === name)
      .details;
  expect((await result(last, "Sara")).amount).toBe(2500);
  expect(await result(month, "Sara")).toMatchObject({ base: -2000, amount: 0 });

  // By territory the same sales belong to Omar, whose record says "delta".
  await sell(10);
  await call("incentives.plans.update", {
    id: plan.id,
    terms: {
      ...plan.terms,
      credit: "territory",
      goals: [],
      rule: {
        method: "commission",
        base: "net_sales",
        levels: [{ from: 0, percent: 10 }],
      },
    },
  });
  expect((await result(month, "Omar")).base).toBe(-1000);
  expect((await result(month, "Sara")).base).toBe(0);

  const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const payroll = await call("hr.payroll.export", {
    periodStart: new Date(today.getTime() - 86_400_000),
    periodEnd: new Date(today.getTime() + 86_400_000),
    format: "csv",
  });
  expect(payroll.content).toMatch(/"Sara".*"2500\.00"/);
  await database.end();

  const own = await browser.newContext({ baseURL });
  const phone = await own.newPage();
  await phone.request.post("/api/trpc/auth.localLogin", {
    data: {
      json: {
        email: people.Sara.email,
        password,
        tenantSlug: identity.tenantSlug,
      },
    },
  });
  await phone.goto("/incentives");
  await phone.getByLabel("Month").selectOption(last);
  await expect(phone.getByText(/^EGP\s?2,500\.00$/)).toBeVisible();
  await expect(phone.getByText("Final", { exact: true })).toBeVisible();
  await expect(phone.getByText("Omar")).toHaveCount(0);
  await own.close();

  await page.getByRole("button", { name: "Cancel approval" }).click();
  await page.getByLabel("Reason for cancelling").fill("Late return");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Approval cancelled.")).toBeVisible();
});
