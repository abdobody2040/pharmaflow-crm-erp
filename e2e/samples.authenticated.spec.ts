import type { Page } from "@playwright/test";
import superjson from "superjson";
import { accessToken, expect, test } from "./auth.fixture";
import { serveMobileApp } from "./mobile/serve";

const password = "first-password-123";
const shots = process.env.SAMPLE_SCREENSHOTS;

async function sign(page: Page, name: string) {
  const pad = page.getByLabel(name);
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  const at = (x: number, y: number) =>
    [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(0.15, 0.6));
  await page.mouse.down();
  for (let step = 1; step <= 40; step++)
    await page.mouse.move(
      ...at(0.15 + step * 0.0175, 0.5 + 0.28 * Math.sin(step / 2.2))
    );
  await page.mouse.up();
}

test("samples go from the warehouse to the doctor who signs, on the web and on the phone", async ({
  authenticatedPage: page,
  identity,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const send = async (path: string, input: unknown, token: string | null) => {
    const url = `${baseURL}/api/trpc/${path}`;
    const headers = { authorization: `Bearer ${token}` };
    const payload = superjson.serialize(input);
    const query = /\.(list|balances|held|given|receipt|bag|rules)$/.test(path);
    const response = query
      ? await page.request.get(
          `${url}?input=${encodeURIComponent(JSON.stringify(payload))}`,
          { headers }
        )
      : await page.request.post(url, { headers, data: payload });
    const body = await response.json();
    return {
      data: body.result && superjson.deserialize<any>(body.result.data),
      error: body.error?.json.message as string | undefined,
    };
  };
  const admin = await accessToken(page.request, baseURL!, identity);
  const api = async (path: string, input?: unknown, token = admin) => {
    const { data, error } = await send(path, input, token);
    expect(error, path).toBeUndefined();
    return data;
  };
  const newRep = async (name: string) => {
    const email = `${name.toLowerCase()}@e2e.local`;
    const { id } = await api("directory.create", {
      name,
      email,
      role: "rep",
      password,
    });
    const credentials = { email, password, tenantSlug: identity.tenantSlug };
    return {
      id,
      ...credentials,
      token: await accessToken(page.request, baseURL!, credentials),
    };
  };
  const mona = await newRep("Mona");
  const omar = await newRep("Omar");
  const doctor = await api("crm.accounts.create", {
    accountType: "hcp",
    name: "Dr. Hala Mansour",
  });
  const second = await api("crm.accounts.create", {
    accountType: "hcp",
    name: "د. أحمد فؤاد",
  });
  const site = await api("inventory.sites.create", {
    name: "Main store",
    code: "MAIN",
  });
  const receive = (lotNumber: string | undefined, expiry: string, n: number) =>
    api("inventory.ledger.record", {
      siteId: site.id,
      productName: "Cardio 5mg",
      lotNumber,
      expiryDate: new Date(expiry),
      transactionType: "receipt",
      quantityDelta: n,
      reason: "Opening stock",
    });
  await receive("LATE", "2031-01-31", 20);
  await receive("SOON", "2030-01-31", 4);
  await receive("EXPIRED", "2025-01-31", 50);
  await receive(undefined, "2030-01-31", 50);
  const stock = async () =>
    Object.fromEntries(
      (await api("inventory.ledger.balances")).map((row: any) => [
        row.lotNumber,
        row.quantity,
      ])
    );

  // The manager gives Mona samples and sets a limit.
  await page.goto("/samples");
  await page
    .getByRole("combobox", { name: /^Representative/ })
    .selectOption({ label: "Mona" });
  await page
    .getByRole("combobox", { name: /^Take stock from/ })
    .selectOption({ label: "Main store" });
  await page
    .getByRole("combobox", { name: /^Product/ })
    .selectOption("Cardio 5mg");
  await page.getByLabel("Quantity").fill("10");
  await page.getByRole("button", { name: "Give samples" }).click();
  await expect(page.getByRole("row", { name: /Mona.*SOON.*4/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Mona.*LATE.*6/ })).toBeVisible();
  expect(await stock()).toMatchObject({ LATE: 14, EXPIRED: 50 });
  await page.getByRole("tab", { name: "Limits and signature" }).click();
  await page
    .getByRole("combobox", { name: /^Product/ })
    .selectOption("Cardio 5mg");
  await page.getByLabel("Most units").fill("3");
  await page.getByRole("button", { name: "Save limit" }).click();
  await expect(page.getByRole("row", { name: /Cardio 5mg.*3/ })).toBeVisible();

  // A repeated request moves the stock once, and more than the valid stock is refused.
  const request = {
    requestId: crypto.randomUUID(),
    repUserId: omar.id,
    siteId: site.id,
    productName: "Cardio 5mg",
    quantity: 4,
  };
  await Promise.all([1, 2].map(() => api("samples.allocate", request)));
  expect(await stock()).toMatchObject({ LATE: 10 });
  expect(
    (
      await send(
        "samples.allocate",
        { ...request, requestId: crypto.randomUUID(), quantity: 11 },
        admin
      )
    ).error
  ).toMatch(/Not enough valid stock/);

  // Mona hands over samples from the web.
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 1000 },
    deviceScaleFactor: shots ? 2 : 1,
  });
  const phoneContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: shots ? 2 : 1,
    locale: "en-GB",
  });
  const phone = await serveMobileApp(baseURL!);
  try {
    const web = await context.newPage();
    await web.request.post("/api/trpc/auth.localLogin", {
      data: { json: { ...mona, id: undefined, token: undefined } },
    });
    await web.goto("/rep");
    await web.getByRole("button", { name: /Dr. Hala Mansour/ }).click();
    await web.getByPlaceholder("Visit objective").fill("New dosage");
    await web.getByPlaceholder(/Products discussed/).fill("Cardio 5mg");
    const soon = web.getByLabel("Quantity Cardio 5mg SOON");
    await soon.fill("4");
    const record = web.getByRole("button", { name: "Record visit" });
    await record.click();
    await expect(web.getByText(/above the sample limit/)).toBeVisible();
    await soon.fill("2");
    await record.click();
    await expect(web.getByText(/has to sign/)).toBeVisible();
    await sign(web, "Signature area");
    if (shots)
      await web.screenshot({ path: `${shots}/web-visit.png`, fullPage: true });
    await record.click();
    await expect(soon).toHaveCount(0);
    await expect
      .poll(async () => (await api("samples.bag", undefined, mona.token)).held)
      .toMatchObject([
        { lotNumber: "SOON", quantity: 2 },
        { lotNumber: "LATE", quantity: 6 },
      ]);
    const [webVisit] = await api("visitRecords.list", undefined, mona.token);
    expect(webVisit).toMatchObject({ samplesSignedBy: "Dr. Hala Mansour" });
    const receipt = { visitId: webVisit.id };
    expect((await api("samples.receipt", receipt, mona.token)).statement).toBe(
      "I received the samples listed here."
    );
    expect((await send("samples.receipt", receipt, omar.token)).error).toBe(
      "Signature not found"
    );

    // Samples she gives without a connection were already taken back: the visit waits for her.
    const late = web.getByLabel("Quantity Cardio 5mg LATE");
    await web.getByRole("button", { name: /Dr. Hala Mansour/ }).click();
    await web.getByPlaceholder("Visit objective").fill("Second visit");
    await web.getByPlaceholder(/Products discussed/).fill("Cardio 5mg");
    await late.fill("1");
    await sign(web, "Signature area");
    await context.setOffline(true);
    await record.click();
    await expect(web.getByText(/1 visit record/)).toBeVisible();
    await api("samples.takeBack", {
      requestId: crypto.randomUUID(),
      repUserId: mona.id,
      siteId: site.id,
      productName: "Cardio 5mg",
      lotNumber: "LATE",
      expiryDate: "2031-01-31",
      quantity: 6,
      reason: "Needed in the warehouse",
    });
    await context.setOffline(false);
    await web.getByRole("button", { name: "Retry sync" }).click();
    await web.getByRole("button", { name: "Correct visit" }).click();
    await web.reload();
    await web.getByRole("button", { name: "Correct visit" }).click();
    await expect(web.getByPlaceholder("Visit objective")).toHaveValue(
      "Second visit"
    );
    await late.fill("");
    await expect(late).toHaveCount(0);
    await record.click();
    await expect(web.getByText(/No visit data is waiting/)).toBeVisible();
    expect(await api("visitRecords.list", undefined, mona.token)).toHaveLength(
      2
    );
    await api("samples.allocate", {
      ...request,
      requestId: crypto.randomUUID(),
      repUserId: mona.id,
      quantity: 6,
    });

    // The phone gives the last samples of a batch without a connection.
    const app = await phoneContext.newPage();
    app.on("dialog", dialog => void dialog.accept());
    const button = (name: string | RegExp) => app.getByRole("button", { name });
    await app.goto(phone.url);
    await app.getByLabel("Server address").fill(phone.url);
    await app.getByLabel("Company code").fill(mona.tenantSlug);
    await app.getByLabel("Email").fill(mona.email);
    await app.getByLabel("Password").fill(password);
    await button("Sign in").click();
    await expect(app.getByText("All visits are sent")).toBeVisible();
    await app.route("**/api/trpc/**", route => route.abort());
    await button("عربي").click();
    const visitAhmed = async () => {
      await button("تسجيل زيارة").click();
      await button(/أحمد فؤاد/).click();
      await app.getByLabel("ما موضوع الزيارة؟").fill("متابعة العلاج الجديد");
      await app.getByLabel("المنتجات التي ناقشتها").fill("كارديو");
    };
    await visitAhmed();
    await app.getByLabel("الكمية Cardio 5mg SOON").fill("٢");
    await button("حفظ الزيارة").click();
    await expect(app.getByText("يجب أن يوقّع الدكتور")).toBeVisible();
    await sign(app, "مكان التوقيع");
    if (shots) await app.screenshot({ path: `${shots}/phone-sign.png` });
    await button("حفظ الزيارة").click();
    await expect(app.getByText("زيارة واحدة في انتظار الإرسال")).toBeVisible();
    await visitAhmed();
    await expect(app.getByLabel("الكمية Cardio 5mg SOON")).toHaveCount(0);
    await expect(app.getByText(/المتبقي لهذا العميل: 1/)).toBeVisible();
    await button("رجوع").click();
    // Meanwhile Omar gives the same doctor samples, which the phone cannot know.
    await api(
      "rep.syncVisit",
      {
        clientMutationId: crypto.randomUUID(),
        accountName: "د. أحمد فؤاد",
        accountId: second.id,
        objective: "Visit",
        productsDiscussed: ["Cardio 5mg"],
        occurredAt: new Date(Date.now() - 60_000),
        samples: [
          {
            productName: "Cardio 5mg",
            lotNumber: "LATE",
            expiryDate: "2031-01-31",
            quantity: 2,
          },
        ],
      },
      omar.token
    );
    await app.unroute("**/api/trpc/**");
    await app.evaluate(() => window.dispatchEvent(new Event("phone-online")));
    await expect(app.getByText("كل الزيارات أُرسلت")).toBeVisible();
  } finally {
    phone.close();
    await context.close();
    await phoneContext.close();
  }
  const signed = (await api("samples.given", { attention: true })).map(
    (row: any) => [row.repName, row.overLimit, row.signerName]
  );
  expect(signed).toEqual([
    ["Mona", true, "د. أحمد فؤاد"],
    ["Omar", false, null],
  ]);

  // Only one of two visits sent together may use the last samples Mona holds.
  const give = (quantity: number) =>
    send(
      "rep.syncVisit",
      {
        clientMutationId: crypto.randomUUID(),
        accountName: "Dr. Hala Mansour",
        accountId: doctor.id,
        objective: "Visit",
        productsDiscussed: ["Cardio 5mg"],
        occurredAt: new Date(),
        samples: [
          {
            productName: "Cardio 5mg",
            lotNumber: "LATE",
            expiryDate: "2031-01-31",
            quantity,
          },
        ],
      },
      mona.token
    );
  const together = await Promise.all([give(4), give(4)]);
  expect(together.filter(result => result.error)).toHaveLength(1);

  // The manager sees the signature, cancels a mistake and takes samples back.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("tab", { name: "Given to customers" }).click();
  await expect(page.getByRole("row", { name: /Cardio 5mg/ })).toHaveCount(4);
  await page
    .getByRole("row", { name: /أحمد فؤاد.*Mona/ })
    .getByRole("button", { name: "Show signature" })
    .click();
  await expect(page.getByRole("img", { name: /^Signature/ })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/manager.png` });
  const mistake = page.getByRole("row", { name: /Hala Mansour.*4/ });
  await mistake
    .filter({ hasText: "Not signed" })
    .getByRole("button", { name: "Cancel hand-over" })
    .click();
  await page.getByLabel("Reason").fill("Typed the wrong quantity");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/Typed the wrong quantity/)).toBeVisible();
  await page.getByRole("tab", { name: "With representatives" }).click();
  const held = page.getByRole("row", { name: /Mona.*LATE/ });
  await expect(held).toContainText("6");
  await held.getByRole("button", { name: "Take back" }).click();
  await held
    .getByRole("combobox", { name: /^Where/ })
    .selectOption({ label: "Main store" });
  await held.getByLabel("Quantity").fill("5");
  await held.getByLabel("Reason").fill("End of the cycle");
  await held.getByRole("button", { name: "Confirm" }).click();
  await expect(
    held.getByRole("cell", { name: "1", exact: true })
  ).toBeVisible();
  expect(await stock()).toMatchObject({ LATE: 15 });
});
