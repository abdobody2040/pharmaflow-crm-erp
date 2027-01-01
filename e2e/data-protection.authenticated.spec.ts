import { createHash, randomBytes } from "crypto";
import mysql from "mysql2/promise";
import superjson from "superjson";
import { STEP_SECONDS, totpCode } from "../server/security/totp";
import { accessToken, expect, test } from "./auth.fixture";
import { serveMobileApp } from "./mobile/serve";

const password = "first-password-123";
/** Each code works once, so later sign-ins take one from the next half minute. */
const appCode = (key: string, ahead = 0) =>
  totpCode(
    key.replace(/\s/g, ""),
    Math.floor(Date.now() / 1000 / STEP_SECONDS) + ahead
  );

test("two-step sign-in is required by the company, set up and used", async ({
  authenticatedPage: page,
  identity,
}) => {
  await page.goto("/settings");
  await page.getByLabel("Who must use it").selectOption("everyone");
  await page.getByRole("button", { name: "Save the rule" }).click();

  // The rule now covers this administrator too, so nothing else opens first.
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" })
  ).toBeVisible();
  await page.goto("/crm/accounts");
  await page.getByLabel("Current password").fill(identity.password);
  await page.getByRole("button", { name: "Continue" }).click();
  const key = await page.getByTestId("two-step-key").innerText();
  await page.getByLabel("The 6-digit code from the app").fill(appCode(key, -1));
  await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  const codes = page.getByRole("list", { name: "Recovery codes" });
  await expect(codes.getByRole("listitem")).toHaveCount(10);
  const recoveryCode = await codes.getByRole("listitem").first().innerText();
  // Coming back from another window must not take the codes away before they are saved.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))
  );
  await page.waitForTimeout(700);
  await expect(codes).toBeVisible();
  await page.getByRole("button", { name: "I saved the codes" }).click();
  await expect(
    page.getByRole("heading", { name: /account/i }).first()
  ).toBeVisible();

  const signIn = async (code: string) => {
    await page.context().clearCookies();
    await page.goto("/");
    await page.getByLabel(/tenant slug/i).fill(identity.tenantSlug);
    await page.getByLabel(/email address/i).fill(identity.email);
    await page.getByLabel(/^password/i).fill(identity.password);
    await page.getByRole("button", { name: /sign in securely/i }).click();
    await page.getByLabel("Code").fill(code);
    await page.keyboard.press("Enter");
  };
  await signIn("000000");
  await expect(page.getByText("The code is not correct.")).toBeVisible();
  await page.getByLabel("Code").fill(appCode(key));
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: /^Accounts/ }).first()
  ).toBeVisible();
  await signIn(recoveryCode);
  await expect(
    page.getByRole("button", { name: /^Accounts/ }).first()
  ).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByText(/Recovery codes left: 9/)).toBeVisible();
});

test("a customer's agreement, refusal and erasure", async ({
  authenticatedPage: page,
  identity,
  request,
  baseURL,
}) => {
  page.on("dialog", dialog => void dialog.accept());
  const token = await accessToken(request, baseURL!, identity);
  const api = async (path: string, input: unknown) => {
    const response = await request.post(`${baseURL}/api/trpc/${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      data: JSON.stringify(superjson.serialize(input)),
    });
    expect(response.ok(), await response.text()).toBe(true);
    return superjson.deserialize<any>((await response.json()).result.data);
  };
  await api("crm.accounts.create", {
    accountType: "hcp",
    name: "Dr. Hala Mansour",
    specialty: "Cardiology",
  });

  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Add contact" }).click();
  await page.getByLabel("Account").selectOption({ label: "Dr. Hala Mansour" });
  await page.getByLabel("First name").fill("Hala");
  await page.getByLabel("Last name").fill("Mansour");
  await page.getByLabel("Email").fill("hala@clinic.example");
  await page.getByRole("button", { name: "Save contact" }).click();
  const row = page.getByRole("row", { name: /Hala Mansour/ });
  await expect(row.getByText("Not asked yet")).toBeVisible();

  // Nothing is sent to someone who was not asked, and the campaign screen says so.
  await page.goto("/marketing");
  await page.getByRole("tab", { name: /Campaigns/ }).click();
  await expect(page.getByText("0 / 1")).toBeVisible();
  await expect(
    page.getByText(/Write the sender name and address on the Data/)
  ).toBeVisible();
  await page.goto("/privacy");
  await page.getByRole("tab", { name: "Company details" }).click();
  await page.getByLabel("Sender name").fill("Alpha Pharma");
  await page
    .getByLabel("Email, phone or address to reach you")
    .fill("privacy@alpha.example");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("The details were saved.")).toBeVisible();

  await page.goto("/crm/contacts");
  await row.getByRole("button", { name: "Message consent" }).click();
  await page.getByLabel("Email", { exact: true }).check();
  await page.getByLabel("Proof (optional)").fill("Form 12");
  await page.getByRole("button", { name: "Record the decision" }).click();
  await expect(page.getByText("Email: Agreed")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(row.getByText("Email: Agreed")).toBeVisible();
  await page.goto("/marketing");
  await page.getByRole("tab", { name: /Campaigns/ }).click();
  await expect(page.getByText("1 / 1")).toBeVisible();

  const { id } = await api("marketing.campaigns.create", {
    name: "News",
    channel: "email",
    subject: "News",
    messageBody: "Hello",
  });
  await api("marketing.campaigns.review", { id, status: "approved" });
  expect(await api("marketing.campaigns.queue", { id })).toMatchObject({
    queued: 1,
    withoutConsent: 0,
  });
  // The link is made when a message is sent, and no gateway is set up here.
  const link = randomBytes(24).toString("base64url");
  const database = await mysql.createConnection(process.env.DATABASE_URL!);
  await database.execute(
    "UPDATE campaignDeliveries SET optOutTokenHash = ? WHERE campaignId = ?",
    [createHash("sha256").update(link).digest("hex"), id]
  );
  await api("analytics.ask", { question: "Visits to Hala Mansour" });
  await api("analytics.ask", { question: "Visits this month" });
  const customer = await page.context().browser()!.newContext({ baseURL });
  const visitor = await customer.newPage();
  await visitor.goto(`/unsubscribe/${link}`);
  await expect(visitor.getByText("Alpha Pharma")).toBeVisible();
  await visitor.getByRole("button", { name: "Stop email messages" }).click();
  await expect(
    visitor.getByRole("heading", { name: "These messages are stopped" })
  ).toBeVisible();
  await customer.close();
  await page.goto("/crm/contacts");
  await expect(row.getByText("Email: Refused")).toBeVisible();

  await page.goto("/privacy");
  await page.getByLabel("What the person wants").selectOption("erasure");
  await page.getByLabel("Find the person in the records").fill("hala@clinic");
  await page.getByRole("button", { name: /Hala Mansour/ }).click();
  await page.getByRole("button", { name: "Register the request" }).click();
  await expect(page.getByText("Waiting for an answer")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download their data" }).click();
  expect((await download).suggestedFilename()).toMatch(
    /^personal-data-.*xlsx$/
  );
  await page.getByRole("button", { name: "Erase their data" }).click();
  await expect(
    page.getByText("Name and contact details erased.")
  ).toBeVisible();
  const [questions] = await database.execute<mysql.RowDataPacket[]>(
    "SELECT question FROM analyticsQueries WHERE tenantId = (SELECT tenantId FROM users WHERE email = ?)",
    [identity.email]
  );
  expect(questions.map(item => item.question).sort()).toEqual([
    "Visits this month",
    "—",
  ]);
  await database.end();
  await page.getByRole("tab", { name: "Breaches" }).click();
  await page.getByLabel("What happened").fill("A phone was lost");
  await page
    .getByLabel("Which data, and what harm it may cause")
    .fill("Names of 40 doctors");
  await page.getByRole("button", { name: "Register the breach" }).click();
  await expect(page.getByText(/Tell the data protection centre/)).toBeVisible();
  await page.goto("/crm/contacts");
  await expect(
    page.getByText("No contact relationships recorded.")
  ).toBeVisible();
});

test("the phone app sets up and asks for the second step", async ({
  request,
  identity,
  browser,
  baseURL,
}) => {
  const admin = await accessToken(request, baseURL!, identity);
  const post = async (path: string, input: unknown) => {
    const response = await request.post(`${baseURL}/api/trpc/${path}`, {
      headers: { authorization: `Bearer ${admin}` },
      data: { json: input },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await post("directory.create", {
    name: "Mona Rep",
    email: "mona@e2e.local",
    role: "rep",
    password,
  });
  await post("company.setTwoStepPolicy", { twoStepPolicy: "everyone" });
  const phone = await serveMobileApp(baseURL!);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "ar-EG",
  });
  try {
    const app = await context.newPage();
    app.on("dialog", dialog => void dialog.accept());
    const button = (name: string) =>
      app.getByRole("button", { name, exact: true });
    const signIn = async () => {
      await app.getByLabel("عنوان السيرفر").fill(phone.url);
      await app.getByLabel("كود الشركة").fill(identity.tenantSlug);
      await app.getByLabel("البريد الإلكتروني").fill("mona@e2e.local");
      await app.getByLabel("كلمة المرور").fill(password);
      await button("دخول").click();
    };
    await app.goto(phone.url);
    await signIn();
    const key = await app.getByTestId("two-step-key").innerText();
    await app.getByLabel("الكود").fill("000000");
    await button("تفعيل").click();
    await expect(app.getByText("الكود غير صحيح.")).toBeVisible();
    await app.getByLabel("الكود").fill(appCode(key, -1));
    await button("تفعيل").click();
    await expect(app.getByText("احتفظ بأكواد الطوارئ")).toBeVisible();
    await button("حفظت الأكواد").click();
    await expect(app.getByText("كل الزيارات أُرسلت")).toBeVisible();

    await button("خروج").click();
    await signIn();
    await expect(app.getByText("الخطوة الثانية")).toBeVisible();
    // An Arabic keyboard types these digits.
    await app
      .getByLabel("الكود")
      .fill(appCode(key).replace(/\d/g, digit => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]!));
    await button("دخول").click();
    await expect(app.getByText("كل الزيارات أُرسلت")).toBeVisible();
  } finally {
    await context.close();
    phone.close();
  }
});
