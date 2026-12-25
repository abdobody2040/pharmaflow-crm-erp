import { expect, test } from "./auth.fixture";

test("a purchase request is approved, ordered, and received into stock in two deliveries", async ({
  authenticatedPage: page,
  baseURL,
}) => {
  const token = await page.evaluate(() =>
    sessionStorage.getItem("pharmaflow-local-token")
  );
  const headers = { authorization: `Bearer ${token}` };
  await page.request.post(`${baseURL}/api/trpc/inventory.sites.create`, {
    headers,
    data: { json: { name: "Main store", code: "MAIN" } },
  });

  await page.goto("/operations");
  await page.getByLabel("Product name").fill("Cardio 10mg");
  await page.getByLabel("Requested quantity").fill("10");
  await page.getByLabel("Reason for the request").fill("Stock is low");
  await page.getByRole("button", { name: "Submit purchase request" }).click();
  await expect(page.getByText("Waiting for approval")).toBeVisible();
  await page.getByLabel("Decision note").fill("Within budget");
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByLabel("Supplier").fill("United Pharma");
  await page.getByLabel("Unit cost").fill("55.25");
  await page.getByRole("button", { name: "Issue purchase order" }).click();
  await expect(page.getByText("Waiting for delivery")).toBeVisible();

  const receive = async (quantity: string, batch: string) => {
    await page.getByRole("button", { name: "Receive" }).click();
    await page
      .getByRole("combobox", { name: /^Warehouse/ })
      .selectOption({ label: "Main store" });
    await page.getByLabel("Quantity received").fill(quantity);
    await page.getByLabel("Batch number").fill(batch);
    await page.getByLabel("Expiry").fill("2030-01-31");
    await page.getByRole("button", { name: "Add to stock" }).click();
  };
  await receive("4", "LOT-1");
  await expect(page.getByText("Partly received")).toBeVisible();
  await expect(page.getByText(/Received 4 \/ 10/)).toBeVisible();
  await receive("6", "LOT-2");
  await expect(page.getByText(/Received 10 \/ 10/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Receive" })).toHaveCount(0);

  const response = await page.request.get(
    `${baseURL}/api/trpc/inventory.ledger.balances`,
    { headers }
  );
  const balances = (await response.json()).result.data.json;
  expect(
    balances.map((row: { quantity: number }) => Number(row.quantity)).sort()
  ).toEqual([4, 6]);
});

test("vehicles are chosen from a list when fuel is recorded", async ({
  authenticatedPage: page,
}) => {
  await page.goto("/operations");
  await page.getByLabel("Registration").fill("CAR 123");
  await page.getByLabel("Make / model").fill("Toyota");
  await page.getByRole("button", { name: "Register vehicle" }).click();
  const fuel = page.getByRole("form", { name: "New refuelling" });
  await fuel
    .getByRole("combobox", { name: /^Vehicle/ })
    .selectOption({ label: "CAR 123 · Toyota" });
  await fuel.getByLabel("Odometer km").fill("15000");
  await fuel.getByLabel("Liters").fill("40");
  await fuel.getByLabel("Total cost").fill("600");
  await fuel.getByRole("button", { name: "Record fuel" }).click();
  await expect(page.getByText("600.00")).toBeVisible();
});
