import { expect, test } from "./auth.fixture";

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
