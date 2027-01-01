import { accessToken, expect, test } from "./auth.fixture";

const shots = process.env.PROPOSAL_SCREENSHOTS;

test("a representative's visit plan is returned, corrected, approved and shown in a calendar", async ({
  authenticatedPage: page,
  identity,
  browser,
  baseURL,
}) => {
  const rep = {
    email: "salma@e2e.local",
    password: "first-password-123",
    tenantSlug: identity.tenantSlug,
  };
  const admin = await accessToken(page.request, baseURL!, identity);
  const create = async (path: string, json: object, meta?: object) => {
    const response = await page.request.post(`${baseURL}/api/trpc/${path}`, {
      headers: { authorization: `Bearer ${admin}` },
      data: { json, meta },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await create("directory.create", {
    name: "Salma Rep",
    email: rep.email,
    role: "rep",
    password: rep.password,
  });
  for (const name of ["Dr. Nabil Samir", "Dr. Rania Adel"])
    await create("crm.accounts.create", {
      accountType: "hcp",
      name,
      address: "12 Tahrir St, Cairo",
    });
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  await create(
    "crm.plans.create",
    { name: "Winter cycle", startDate: day(0), endDate: day(20) },
    { values: { startDate: ["Date"], endDate: ["Date"] } }
  );

  const context = await browser.newContext({ baseURL });
  const field = await context.newPage();
  await field.goto("/");
  await field.getByLabel(/tenant slug/i).fill(rep.tenantSlug);
  await field.getByLabel(/email address/i).fill(rep.email);
  await field.getByLabel(/^password/i).fill(rep.password);
  await field.getByRole("button", { name: /sign in securely/i }).click();
  await field.getByRole("button", { name: "Cycle Planner" }).click();
  await field.getByRole("button", { name: "Suggest visits" }).click();
  const add = async (name: string, date: string) => {
    await field.getByLabel("Doctor or account").selectOption({ label: name });
    await field.getByLabel("Visit date and time").fill(`${date}T10:00`);
    await field.getByRole("button", { name: "Add visit" }).click();
  };
  await add("Dr. Nabil Samir", day(60));
  await expect(
    field.getByText("Choose a date inside the cycle plan")
  ).toBeVisible();
  await add("Dr. Nabil Samir", day(3));
  const line = (name: string) =>
    field.getByRole("listitem").filter({ hasText: name });
  await expect(line("Dr. Nabil Samir")).toBeVisible();
  await field.getByRole("button", { name: "Send for approval" }).click();
  await expect(field.getByText("Waiting for approval")).toBeVisible();
  await expect(field.getByRole("button", { name: "Add visit" })).toHaveCount(0);

  await page.goto("/crm/cycles");
  const waiting = page.getByRole("region", { name: "Salma Rep" });
  await expect(waiting).toContainText("Dr. Nabil Samir");
  const giveBack = waiting.getByRole("button", { name: "Return for changes" });
  await expect(giveBack).toBeDisabled();
  await waiting.getByLabel("Note to the representative").fill("Add Dr. Rania");
  if (shots) await page.screenshot({ path: `${shots}/manager.png` });
  await giveBack.click();
  await expect(waiting).toHaveCount(0);

  await field.reload();
  await field.getByRole("button", { name: "Suggest visits" }).click();
  await expect(field.getByText(/Add Dr. Rania/)).toBeVisible();
  await line("Dr. Nabil Samir").getByRole("button", { name: "Remove" }).click();
  await expect(line("Dr. Nabil Samir")).toHaveCount(0);
  await add("Dr. Rania Adel", day(4));
  await expect(line("Dr. Rania Adel")).toBeVisible();
  if (shots) await field.screenshot({ path: `${shots}/rep.png` });
  await field.getByRole("button", { name: "Send for approval" }).click();
  await expect(field.getByText("Waiting for approval")).toBeVisible();
  await page.reload();
  await waiting.getByRole("button", { name: "Approve plan" }).click();
  await expect(waiting).toHaveCount(0);
  await page.getByRole("button", { name: "Plan visits" }).click();
  const planned = page.getByRole("listitem").filter({ hasText: "Salma Rep" });
  await expect(planned).toHaveCount(1);
  await expect(planned).toContainText("Dr. Rania Adel");

  await field.getByRole("button", { name: /My Field Day/ }).click();
  await field.getByRole("button", { name: "Create address" }).click();
  const address = await field.getByLabel("Calendar address").inputValue();
  if (shots)
    await field
      .getByLabel("Calendar address")
      .locator("xpath=ancestor::*[@data-slot='card'][1]")
      .screenshot({ path: `${shots}/calendar.png` });
  // A calendar service has no session.
  const anonymous = await browser.newContext();
  const calendar = await anonymous.request.get(address);
  expect(calendar.headers()["content-type"]).toContain("text/calendar");
  const text = await calendar.text();
  expect(text).toContain("SUMMARY:Dr. Rania Adel");
  expect(text).toContain("LOCATION:12 Tahrir St\\, Cairo");
  expect(text).not.toContain("Nabil");
  await field.getByRole("button", { name: "Turn off" }).click();
  await expect(
    field.getByRole("button", { name: "Create address" })
  ).toBeVisible();
  expect((await anonymous.request.get(address)).status()).toBe(404);
  await anonymous.close();
  await context.close();
});
