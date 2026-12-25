import ExcelJS from "exceljs";
import { expect, test } from "./auth.fixture";

const sheet = async (rows: string[][]) => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Customers").addRows(rows);
  return {
    name: "customers.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
};
const titles = ["Name", "Type", "Phone", "Territory code"];

test("a manager imports customers from Excel, then finds and edits one", async ({
  authenticatedPage: page,
}) => {
  await page.goto("/crm/accounts");
  await page.getByRole("button", { name: "Import from Excel" }).click();
  const [template] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download template" }).click(),
  ]);
  expect(template.suggestedFilename()).toBe("customers.xlsx");

  const file = page.getByLabel("Customer file");
  await file.setInputFiles(
    await sheet([
      titles,
      ["El Nour", "Pharmacy", "", ""],
      ["Bad", "Shop", "", ""],
    ])
  );
  await expect(page.getByRole("alert")).toContainText(
    "Row 3: check the column Type"
  );
  await file.setInputFiles(
    await sheet([titles, ["El Nour", "Pharmacy", "", "NOWHERE"]])
  );
  await expect(page.getByRole("alert")).toContainText(
    "Row 2: this territory code is not registered"
  );
  await expect(page.getByText("No customers found.")).toBeVisible();

  const good = await sheet([
    titles,
    ["El Nour", "Pharmacy", "01001234567", ""],
    ["el  nour", "Pharmacy", "", ""],
    ["Dr. Mona", "Doctor", "", ""],
  ]);
  await file.setInputFiles(good);
  await expect(
    page.getByText("Customers added: 2 · Already registered: 1")
  ).toBeVisible();

  await page.getByLabel("Search customers").fill("0100123");
  const row = page.getByRole("row", { name: /El Nour/ });
  await expect(page.getByRole("row")).toHaveCount(2);
  await row.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Address").fill("12 Tahrir Street");
  await page.getByRole("combobox", { name: /^Class/ }).selectOption("a");
  await page
    .getByRole("combobox", { name: /^Status/ })
    .selectOption("inactive");
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(row).toContainText("12 Tahrir Street");
  await expect(row).toContainText("Inactive");
});
