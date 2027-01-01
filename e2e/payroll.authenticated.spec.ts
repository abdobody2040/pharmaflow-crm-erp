import ExcelJS from "exceljs";
import { nextPeriod, periodAt } from "../shared/incentives";
import { calculatePay, noAdjustments } from "../shared/payroll";
import { accessToken, expect, test } from "./auth.fixture";
import { apiOf } from "./helpers";

test("salaries are entered, approved with incentives, and seen by their owner only", async ({
  authenticatedPage: page,
  browser,
  identity,
  baseURL,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const admin = await accessToken(page.request, baseURL!, identity);
  const { send, must } = apiOf(page, baseURL!, admin);
  const password = "Throwaway-Pass-2026";
  const month = periodAt(new Date(), "month");
  const last = nextPeriod(month, "month", -1);
  const people = {} as Record<"Sara" | "Omar", { id: number; token: string }>;
  for (const name of ["Sara", "Omar"] as const) {
    const email = `${name.toLowerCase()}@example.com`;
    const { id } = await must("post", "directory.create", {
      name,
      email,
      role: "rep",
      password,
    });
    const login = { email, password, tenantSlug: identity.tenantSlug };
    people[name] = {
      id,
      token: await accessToken(page.request, baseURL!, login),
    };
  }

  await page.goto("/payroll");
  await page.getByRole("tab", { name: "Employees" }).click();
  // The list is ordered by name: the administrator, Omar, Sara.
  await page.getByRole("button", { name: "Enter salary" }).last().click();
  await page.getByLabel("Basic salary a month").fill("9000");
  await page.getByLabel("This salary starts from").fill(last.slice(0, 7));
  await page.getByLabel("Insured wage").fill("10000");
  await page.getByRole("button", { name: "Add an allowance" }).click();
  await page.getByLabel("Monthly allowances: Name").fill("Transport");
  await page.getByLabel("Monthly allowances: Amount").fill("1000");
  await page.getByLabel("First working day").fill("2020-01-05");
  await page.getByLabel("Bank account").fill("EG00123");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Salary details saved.")).toBeVisible();
  await expect(page.getByText(/EGP\s?10,000\.00/)).toBeVisible();

  await page.getByRole("tab", { name: "Monthly salaries" }).click();
  await page.getByRole("combobox", { name: "Month" }).selectOption(last);
  await expect(page.getByText(/not entered: .*Omar/)).toBeVisible();
  const sara = page.getByRole("row", { name: /^Sara/ });
  await sara.getByRole("button", { name: "Overtime and deductions" }).click();
  await page.getByLabel("Overtime hours, day (+35%)").fill("10");
  await page.getByLabel("Loan instalment").fill("500");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/figures were calculated again/)).toBeVisible();

  const terms = {
    basic: 9000,
    allowances: [{ name: "Transport", amount: 1000 }],
    insurance: "standard" as const,
    insuredWage: 10_000,
    tax: "standard" as const,
  };
  const common = {
    startDate: "2020-01-05",
    lastDay: null,
    terms,
    unpaidLeave: [],
  };
  const first = calculatePay({
    ...common,
    month: last,
    adjustments: { ...noAdjustments, dayOvertime: 10, loan: 500 },
    incentives: 0,
    before: { days: 0, taxable: 0, tax: 0 },
  });
  const shown = (amount: number) =>
    amount.toLocaleString("en-US", { minimumFractionDigits: 2 });
  await expect(sara).toContainText(shown(first.net));

  expect(
    (await send("post", "payroll.approve", { month: last, net: 1 })).error
  ).toMatch(/figures changed/);
  await page.getByRole("button", { name: "Approve salaries" }).click();
  await expect(page.getByText("Salaries approved.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Overtime and deductions" })
  ).toHaveCount(0);

  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Excel" }).click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile((await (await waiting).path())!);
  const sheet = book.worksheets[0];
  const cell = (title: string) =>
    sheet.getRow(2).getCell((sheet.getRow(1).values as string[]).indexOf(title))
      .value;
  expect(cell("Net pay")).toBe(first.net);
  expect(cell("Bank account")).toBe("EG00123");

  // An approved month cannot be changed by a salary that starts in it.
  const profile = {
    userId: people.Sara.id,
    startDate: "2020-01-05",
    lastDay: null,
    nationalId: null,
    insuranceNumber: null,
    bankAccount: null,
    opening: null,
  };
  expect(
    (
      await send("post", "payroll.saveEmployee", {
        ...profile,
        fromMonth: last,
        terms: { ...terms, basic: 20_000 },
      })
    ).error
  ).toMatch(/already approved/);

  // An incentive approved today is paid with this month, once.
  await must(
    "post",
    "compliance.visits.create",
    {
      accountName: "Pharmacy",
      objective: "Introduce",
      productsDiscussed: ["Cardio"],
      occurredAt: new Date(`${last.slice(0, 7)}-10T10:00:00Z`),
    },
    people.Sara.token
  );
  const planId = crypto.randomUUID();
  await must("post", "incentives.plans.create", {
    id: planId,
    period: "month",
    firstPeriod: last,
    terms: {
      name: "Visits",
      credit: "seller",
      goalCap: 100,
      repUserIds: null,
      goals: [
        {
          id: crypto.randomUUID(),
          measure: "visits",
          productId: null,
          target: 1,
          weight: 100,
          minimum: 0,
        },
      ],
      rule: {
        method: "levels",
        bonus: 1000,
        levels: [{ from: 100, percent: 100 }],
      },
    },
  });
  const period = { planId, period: last };
  await must("post", "incentives.results.approve", { ...period, total: 1000 });

  await page.reload();
  await expect(sara).toContainText(/EGP\s?1,000\.00/);
  const second = calculatePay({
    ...common,
    month,
    adjustments: noAdjustments,
    incentives: 1000,
    // A new year starts its tax from zero.
    before: month.endsWith("-01-01")
      ? { days: 0, taxable: 0, tax: 0 }
      : { days: first.days, taxable: first.taxable, tax: first.tax },
  });
  await expect(sara).toContainText(shown(second.net));
  await page.getByRole("button", { name: "Approve salaries" }).click();
  await expect(page.getByText("Salaries approved.")).toBeVisible();

  const reason = "Late correction";
  const undo = { ...period, reason };
  expect(
    (await send("post", "incentives.results.cancelApproval", undo)).error
  ).toMatch(/approved month of salaries/);
  expect(
    (await send("post", "payroll.cancel", { month: last, reason })).error
  ).toMatch(/last approved month/);

  const [slip, older] = await must(
    "get",
    "payroll.mine",
    undefined,
    people.Sara.token
  );
  expect(Number(slip.net)).toBe(second.net);
  expect(Number(older.net)).toBe(first.net);
  expect(
    await must("get", "payroll.mine", undefined, people.Omar.token)
  ).toEqual([]);
  expect(
    (await send("get", "payroll.slip", { id: slip.id }, people.Omar.token))
      .error
  ).toMatch(/not found/);

  const own = await browser.newContext({ baseURL });
  const phone = await own.newPage();
  await phone.request.post("/api/trpc/auth.localLogin", {
    data: {
      json: {
        email: "sara@example.com",
        password,
        tenantSlug: identity.tenantSlug,
      },
    },
  });
  await phone.goto("/payroll");
  await phone.getByRole("link", { name: "Payslip" }).first().click();
  await expect(phone.getByText("Transport")).toBeVisible();
  await expect(phone.getByText(shown(second.net))).toBeVisible();
  await own.close();

  await page.getByRole("button", { name: "Cancel approval" }).click();
  await page.getByLabel("Reason for cancelling").fill(reason);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Approval cancelled.")).toBeVisible();
  await must("post", "incentives.results.cancelApproval", undo);
});
