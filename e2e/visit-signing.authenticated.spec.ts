import { accessToken, expect, test } from "./auth.fixture";

test("a representative signs their own visit and the manager signs the review", async ({
  authenticatedPage: page,
  identity,
  browser,
  baseURL,
}) => {
  const password = "first-password-123";
  const call = async (token: string | null, procedure: string, data: object) =>
    page.request.post(`${baseURL}/api/trpc/${procedure}`, {
      headers: { authorization: `Bearer ${token}` },
      data,
    });
  const adminToken = await accessToken(page.request, baseURL!, identity);
  const visit = (accountName: string) => ({
    json: {
      accountName,
      objective: "Introduce the product",
      productsDiscussed: ["Cardio"],
      occurredAt: "2026-06-01T10:00:00.000Z",
    },
    meta: { values: { occurredAt: ["Date"] } },
  });
  await call(adminToken, "directory.create", {
    json: { name: "Mona Rep", email: "mona@e2e.local", password, role: "rep" },
  });
  await call(adminToken, "compliance.visits.create", visit("Dr. Admin"));

  const context = await browser.newContext({ baseURL });
  const rep = await context.newPage();
  await rep.goto("/");
  await rep.getByLabel(/tenant slug/i).fill(identity.tenantSlug);
  await rep.getByLabel(/email address/i).fill("mona@e2e.local");
  await rep.getByLabel(/^password/i).fill(password);
  await rep.getByRole("button", { name: /sign in securely/i }).click();
  await expect(rep.getByRole("button", { name: /My Field Day/ })).toBeVisible();
  const repToken = await accessToken(page.request, baseURL!, {
    email: "mona@e2e.local",
    password,
    tenantSlug: identity.tenantSlug,
  });
  await call(repToken, "compliance.visits.create", visit("Dr. Mona Visit"));

  await rep.goto("/visits");
  await expect(rep.getByRole("row")).toHaveCount(2);
  const repRow = rep.getByRole("row", { name: /Dr. Mona Visit/ });
  await repRow.getByRole("button", { name: "Sign visit" }).click();
  await repRow.getByLabel("Your password").fill("wrong-password-1");
  await repRow.getByRole("button", { name: "Sign", exact: true }).click();
  await expect(rep.getByText("The password is not correct")).toBeVisible();
  await expect(repRow).toContainText("Not signed");
  await repRow.getByLabel("Your password").fill(password);
  await repRow.getByRole("button", { name: "Sign", exact: true }).click();
  await expect(repRow).toContainText("Signed by Mona Rep");
  await expect(repRow.getByRole("button")).toHaveCount(0);

  const records = await page.request.get(
    `${baseURL}/api/trpc/visitRecords.list`,
    { headers: { authorization: `Bearer ${adminToken}` } }
  );
  const visits: { id: string; accountName: string }[] = (await records.json())
    .result.data.json;
  const idOf = (name: string) =>
    visits.find(item => item.accountName === name)?.id;
  const sign = (visitId?: string) =>
    call(repToken, "visitRecords.sign", { json: { visitId, password } });
  expect(await (await sign(idOf("Dr. Admin"))).text()).toContain(
    "Visit not found"
  );
  expect(await (await sign(idOf("Dr. Mona Visit"))).text()).toContain(
    "already signed"
  );

  await page.goto("/visits");
  const row = page.getByRole("row", { name: /Dr. Mona Visit/ });
  await row.getByRole("button", { name: "Sign review" }).click();
  await row.getByLabel("Your password").fill(identity.password);
  await row.getByRole("button", { name: "Sign", exact: true }).click();
  await expect(row).toContainText("Reviewed by");
  await page.goto("/signatures");
  await expect(page.getByRole("row", { name: /Mona Rep/ })).toContainText(
    "Dr. Mona Visit"
  );
  await context.close();
});
