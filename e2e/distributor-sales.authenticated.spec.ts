import ExcelJS from "exceljs";
import { nextPeriod, periodAt } from "../shared/incentives";
import { accessToken, expect, test } from "./auth.fixture";
import { apiOf } from "./helpers";

const workbook = async (rows: (string | number)[][]) => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Sales").addRows(rows);
  return Buffer.from(await book.xlsx.writeBuffer());
};
const xlsx =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test("a distributor file is read, linked and compared with the visits", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const admin = await accessToken(page.request, baseURL!, identity);
  const { must } = apiOf(page, baseURL!, admin);
  const last = nextPeriod(periodAt(new Date(), "month"), "month", -1);
  const before = nextPeriod(last, "month", -1);
  const password = "Throwaway-Pass-2026";
  const reps: Record<string, string> = {};
  for (const [name, territory] of [
    ["Sara", "DLT"],
    ["Omar", "Cairo"],
  ]) {
    const email = `${name.toLowerCase()}@example.com`;
    await must("post", "directory.create", {
      name,
      email,
      role: "rep",
      password,
      territory,
    });
    const login = { email, password, tenantSlug: identity.tenantSlug };
    reps[name] = await accessToken(page.request, baseURL!, login);
  }
  const delta = await must("post", "crm.territories.create", {
    name: "Delta",
    code: "DLT",
  });
  await must("post", "crm.territories.create", { name: "Cairo", code: "CAI" });
  const account = async (name: string, accountType: string) =>
    (
      await must("post", "crm.accounts.create", {
        name,
        accountType,
        territoryId: accountType === "distributor" ? undefined : delta.id,
      })
    ).id as string;
  const distributorId = await account("United Distributor", "distributor");
  const nour = await account("El Nour Pharmacy", "pharmacy");
  await account("El Amal Pharmacy", "pharmacy");
  const hoda = await account("Hoda Pharmacy", "pharmacy");
  const visit = (accountId: string, accountName: string) =>
    must(
      "post",
      "compliance.visits.create",
      {
        accountId,
        accountName,
        objective: "Introduce",
        productsDiscussed: ["Cardio 10mg"],
        occurredAt: new Date(`${last.slice(0, 7)}-10T10:00:00Z`),
      },
      reps.Sara
    );
  await visit(nour, "El Nour Pharmacy");
  await visit(hoda, "Hoda Pharmacy");

  // The month before has one sale, so the change can be shown.
  await must("post", "distributorSales.files.upload", {
    id: crypto.randomUUID(),
    distributorId,
    month: before,
    fileName: "before.xlsx",
    replace: false,
    rows: [
      {
        product: { code: null, name: "Cardio 10mg" },
        customer: { code: "1", name: "El Nour Pharmacy" },
        area: null,
        quantity: 50,
        freeQuantity: 0,
        value: null,
      },
    ],
  });

  const titles = ["Customer code", "Customer", "Item", "Qty", "Bonus", "Area"];
  await page.goto("/distributor-sales");
  await page.getByRole("tab", { name: "Files" }).click();
  await page.getByRole("button", { name: "Add a distributor file" }).click();
  await page.getByLabel("Distributor").selectOption(distributorId);
  await page.getByRole("combobox", { name: "Month" }).selectOption(last);
  await page.getByLabel("Excel file for this month only").setInputFiles({
    name: "sales.xlsx",
    mimeType: xlsx,
    buffer: await workbook([
      ["United Distributor, monthly sales"],
      titles,
      ["1", "El Nour Pharmacy", "Cardio 10mg", 100, 10, "Delta"],
      ["2", "Amal Ph.", "Cardio 10mg", 40, 0, "Delta"],
      ["3", "Someone in Cairo", "Cardio 10mg", 25, 0, "cairo"],
      ["", "Total", "", 165, 10, ""],
    ]),
  });
  await expect(page.getByLabel("Row with the column titles")).toHaveValue("2");
  await expect(page.getByText(/Total units in the file: 165/)).toBeVisible();
  await page.getByRole("button", { name: "Save file" }).click();
  await expect(page.getByText("File saved.")).toBeVisible();

  // "Amal Ph." is written differently, so a person links it once.
  await page.getByRole("tab", { name: "Names" }).click();
  await page.getByRole("button", { name: "Link", exact: true }).first().click();
  await page.getByLabel("Search your list").fill("amal");
  await page.getByRole("button", { name: /El Amal Pharmacy/ }).click();
  await expect(page.getByText(/^Linked\./)).toBeVisible();

  await page.getByRole("tab", { name: "Comparison" }).click();
  await expect(page.getByRole("row", { name: /^Delta Sara/ })).toContainText(
    /2140\+180%10/
  );
  await expect(page.getByRole("row", { name: /^Cairo Omar/ })).toContainText(
    /025/
  );
  await expect(page.getByText(/25 units were sold/)).toBeVisible();
  await expect(page.getByRole("row", { name: /^El Amal/ })).toBeVisible();
  await page.getByRole("button", { name: /Visited but did not buy/ }).click();
  await expect(page.getByRole("row", { name: /^Hoda/ })).toBeVisible();
  await page.getByRole("button", { name: /Visited and bought/ }).click();
  await expect(page.getByRole("row", { name: /^El Nour/ })).toContainText(
    "+100%"
  );

  // A representative gets their own territory and visits only.
  const key = { month: last, distributorId: null };
  const sara = await must("get", "distributorSales.compare", key, reps.Sara);
  expect(sara.totals).toMatchObject({ units: 140, visits: 2 });
  expect(sara.territories).toHaveLength(1);
  const omar = await must("get", "distributorSales.compare", key, reps.Omar);
  expect(omar.totals).toMatchObject({ units: 25, visits: 0 });
  expect(omar.customers.both).toEqual([]);

  // A corrected file replaces the first one, and the link stays.
  await page.getByRole("tab", { name: "Files" }).click();
  await page.getByRole("button", { name: "Add a distributor file" }).click();
  await page.getByLabel("Distributor").selectOption(distributorId);
  await page.getByRole("combobox", { name: "Month" }).selectOption(last);
  await page.getByLabel("Excel file for this month only").setInputFiles({
    name: "corrected.xlsx",
    mimeType: xlsx,
    buffer: await workbook([
      titles,
      ["2", "Amal Ph.", "Cardio 10mg", 60, 0, "Delta"],
    ]),
  });
  const saveFile = page.getByRole("button", { name: "Save file" });
  await expect(saveFile).toBeDisabled();
  await page.getByRole("checkbox").check();
  await saveFile.click();
  await expect(page.getByText("Replaced by a newer file")).toBeVisible();
  const after = await must("get", "distributorSales.compare", key);
  expect(after.totals.units).toBe(60);
  expect(after.customers.soldNotVisited[0].name).toBe("El Amal Pharmacy");

  await page.getByRole("button", { name: "Cancel file" }).first().click();
  await page.getByLabel("Reason for cancelling").fill("Wrong month");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("File cancelled.")).toBeVisible();
  const empty = await must("get", "distributorSales.compare", key);
  expect(empty.hasFiles).toBe(false);
});
