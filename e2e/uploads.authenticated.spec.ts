import { adminOf } from "./company";
import { expect, test } from "./auth.fixture";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

test("a receipt and a document are uploaded and opened from the screen", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  await page.goto("/hr");
  await page.getByRole("tab", { name: "Expenses" }).click();
  await page.getByPlaceholder(/^Amount/).fill("40");
  await page
    .locator("input[type=file]")
    .setInputFiles({ name: "r.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText("Receipt attached")).toBeVisible();
  await page.getByRole("button", { name: "Submit expense" }).click();
  const [receipt] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: "Open receipt" }).click(),
  ]);
  await expect(receipt.locator("img")).toHaveJSProperty("naturalWidth", 1);

  await page.goto("/documents");
  const register = page.getByRole("button", { name: "Register", exact: true });
  await page.getByPlaceholder("QMS-001").fill("SOP-1");
  await page.getByPlaceholder("Policy or procedure title").fill("Cold chain");
  await expect(register).toBeDisabled();
  const file = page.getByLabel("File", { exact: true });
  await file.setInputFiles({
    name: "cold chain.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("not a pdf"),
  });
  await register.click();
  await expect(page.getByText(/^Choose a PDF, Word/)).toBeVisible();
  const pdf = Buffer.from("%PDF-1.4 first");
  await file.setInputFiles({
    name: "cold chain.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  await register.click();
  const link = page.getByRole("link", { name: "cold chain.pdf" });
  await expect(link).toBeVisible();
  await expect(file).toHaveValue("");
  const first = await page.request.get((await link.getAttribute("href"))!);
  expect(await first.body()).toEqual(pdf);

  // A new version brings its own file, and the earlier one stays readable.
  await page.getByRole("button", { name: "New version" }).click();
  const create = page.getByRole("button", { name: "Create version" });
  await expect(create).toBeDisabled();
  await file.setInputFiles({
    name: "cold chain 2.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 second"),
  });
  await create.click();
  await expect(page.getByRole("link", { name: /cold chain/ })).toHaveCount(2);
  const admin = await adminOf(page.request, baseURL!, identity);
  const { data } = await admin.get("documents.list");
  expect(data.map((row: { version: number }) => row.version).sort()).toEqual([
    1, 2,
  ]);
});
