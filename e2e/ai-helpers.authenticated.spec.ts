import type { Page } from "@playwright/test";
import superjson from "superjson";
import { openAiProvider } from "./aiProvider";
import { accessToken, expect, test } from "./auth.fixture";
import { serveMobileApp } from "./mobile/serve";

const password = "first-password-123";
const shots = process.env.AI_SCREENSHOTS;
test.use({ deviceScaleFactor: shots ? 2 : 1 });

test("summary before a visit, note check and questions in Arabic", async ({
  authenticatedPage: page,
  request,
  identity,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const call = async (path: string, input: unknown, token: string) => {
    const payload = JSON.stringify(superjson.serialize(input));
    const headers = { authorization: `Bearer ${token}` };
    const url = `${baseURL}/api/trpc/${path}`;
    const reads = /\.(get|list|status)$/.test(path);
    const response = reads
      ? await request.get(`${url}?input=${encodeURIComponent(payload)}`, {
          headers,
        })
      : await request.post(url, {
          headers: { ...headers, "content-type": "application/json" },
          data: payload,
        });
    return { status: response.status(), body: await response.json() };
  };
  const api = async (path: string, input?: unknown, token = admin) => {
    const { status, body } = await call(path, input, token);
    expect(status, `${path}: ${JSON.stringify(body)}`).toBe(200);
    return superjson.deserialize<any>(body.result.data);
  };
  const admin = await accessToken(request, baseURL!, identity);
  const ask = (question: string) => api("analytics.ask", { question });
  const employee = async (name: string, email: string) => {
    const { id } = await api("directory.create", {
      name,
      email,
      role: "rep",
      password,
    });
    const token = await accessToken(request, baseURL!, {
      email,
      password,
      tenantSlug: identity.tenantSlug,
    });
    return { id, token };
  };
  const mona = await employee("منى سالم", "mona-ai@e2e.local");
  const karim = await employee("كريم عادل", "karim-ai@e2e.local");
  const customer = async (
    accountType: string,
    name: string,
    specialty?: string
  ) => ({
    ...(await api("crm.accounts.create", { accountType, name, specialty })),
    name,
  });
  const doctor = await customer("hcp", "د. هالة منصور", "قلب");
  await customer("hcp", "د. سامي رزق", "باطنة");
  const pharmacy = await customer("pharmacy", "صيدلية النور");
  const visit = (token: string, account: any, change: object = {}) =>
    api(
      "rep.syncVisit",
      {
        clientMutationId: crypto.randomUUID(),
        accountId: account.id,
        accountName: account.name,
        objective: "ناقشنا نشرة Cardio",
        productsDiscussed: ["Cardio"],
        occurredAt: new Date(Date.now() - 1000),
        ...change,
      },
      token
    );
  await visit(mona.token, doctor, {
    objective: "قلت للدكتورة إن Cardio أفضل دواء ومفيش له أعراض جانبية",
    nextSteps: "أرسل للدكتورة هالة النشرة",
  });
  await visit(mona.token, pharmacy);
  await visit(karim.token, doctor, {
    occurredAt: new Date(Date.now() - 60_000),
  });

  // Two invoices of 500 before tax; one part is paid and one unit of the first returned.
  const site = await api("inventory.sites.create", { name: "Main", code: "MAIN" });
  await api("inventory.ledger.record", {
    siteId: site.id,
    productName: "Cardio",
    lotNumber: "LOT-1",
    expiryDate: new Date("2031-01-31"),
    transactionType: "receipt",
    quantityDelta: 30,
    reason: "Opening stock",
  });
  const product = await api("sales.products.create", {
    code: "C10",
    name: "Cardio",
    unitPrice: 100,
    taxRate: 14,
  });
  const invoice = async (token: string) => {
    const order = await api(
      "sales.orders.create",
      {
        requestId: crypto.randomUUID(),
        accountId: pharmacy.id,
        lines: [{ productId: product.id, quantity: 5 }],
      },
      token
    );
    return api("sales.invoices.issue", {
      orderId: order.id,
      siteId: site.id,
      dueDate: "2031-01-01",
    });
  };
  const first = await invoice(mona.token);
  await invoice(karim.token);
  await api("sales.payments.record", {
    requestId: crypto.randomUUID(),
    invoiceId: first.id,
    amount: 300,
    method: "cash",
  });
  const { lines } = await api("sales.invoices.get", { id: first.id });
  await api("sales.returns.create", {
    invoiceId: first.id,
    reason: "Customer sent it back",
    lines: [
      {
        orderLineId: lines[0].id,
        lotNumber: "LOT-1",
        quantity: 1,
        condition: "sellable",
      },
    ],
  });

  const answers: Array<[string, number, Array<[string, number]>]> = [
    [
      "مين أكتر مندوب عمل زيارات الشهر ده؟",
      3,
      [
        ["منى سالم", 2],
        ["كريم عادل", 1],
      ],
    ],
    ["زيارات منى آخر أسبوع", 2, []],
    [
      "مبيعات آخر 3 شهور حسب المندوب",
      900,
      [
        ["كريم عادل", 500],
        ["منى سالم", 400],
      ],
    ],
    // 1140 invoiced with tax, 114 returned, 300 paid.
    ["مين العملاء اللي عليهم فلوس؟", 726, [["صيدلية النور", 726]]],
    ["التحصيل النهارده حسب طريقة الدفع", 300, [["cash", 300]]],
    ["المخزون كام؟", 21, [["Cardio", 21]]],
    ["الدكاترة اللي محدش زارهم آخر شهرين", 1, [["د. سامي رزق", 1]]],
  ];
  for (const [question, total, rows] of answers) {
    const answer = await ask(question);
    expect(answer.readBy, question).toBe("rules");
    expect(answer.unused, question).toEqual([]);
    expect(answer.totals[0].value, question).toBe(total);
    if (rows.length)
      expect(
        answer.rows.map((row: any) => [row.label, row.value]),
        question
      ).toEqual(rows);
  }

  // A rep sees the customer's visits, but only the invoices of their own orders.
  const brief = await api(
    "ai.brief.get",
    { accountId: pharmacy.id },
    mona.token
  );
  expect(brief.sales.owed).toEqual([{ amount: "156.00", currency: "EGP" }]);
  expect(brief.visitsThisYear).toBe(1);
  // Another company's customer does not exist here, and reps cannot ask about the company.
  const missing = await call(
    "ai.brief.get",
    { accountId: crypto.randomUUID() },
    mona.token
  );
  expect(missing.status).toBe(404);
  expect(
    (await call("analytics.ask", { question: "المبيعات" }, mona.token)).status
  ).toBe(403);

  const arabic = async (target: Page) =>
    target.addInitScript(() =>
      localStorage.setItem("pharmaflow-language", "ar")
    );
  const shot = async (target: Page, name: string) => {
    if (shots)
      await target.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  };
  await arabic(page);
  await page.goto("/analytics");
  await page.getByRole("button", { name: /^مين أكتر مندوب/ }).click();
  const answer = page.getByTestId("answer");
  await expect(answer).toContainText("الزيارات المنفذة");
  await expect(answer.getByRole("row", { name: /منى سالم/ })).toContainText(
    "2"
  );
  await shot(page, "ask-your-data");
  // Nothing was sent to a provider so far, because a new company starts with it off.
  await page.getByLabel("سؤالك").fill("مين شاطر في الشغل؟");
  await page.getByRole("button", { name: "اسأل", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("لا يوجد تقرير");

  const provider = await openAiProvider();
  const phone = await serveMobileApp(baseURL!);
  const context = await browser.newContext({
    baseURL,
    deviceScaleFactor: shots ? 2 : 1,
  });
  try {
    await page.goto("/visits");
    const noted = page.getByRole("row", { name: /أفضل دواء/ });
    await expect(noted).toContainText("يقول إن الدواء هو الأفضل");
    await expect(
      page.getByRole("button", { name: /افحص بالذكاء/ })
    ).toHaveCount(0);
    await page.getByLabel("الزيارات التي عليها ملاحظات فقط").check();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await shot(page, "visit-remarks");

    await page.goto("/ai");
    await page.getByLabel(/^استخدم مزود ذكاء اصطناعي/).check();
    await page.getByLabel(/^استخدم فقط نموذجاً خاصاً/).check();
    await page.getByLabel("نموذج محلي خاص").fill("private-model");
    await page.getByRole("button", { name: "حفظ", exact: true }).click();
    await expect(page.getByText("تم حفظ إعدادات الذكاء")).toBeVisible();
    await shot(page, "ai-provider");

    const asked = await ask("مين شاطر في الشغل يا منى؟");
    expect(asked.readBy).toBe("ai");
    expect(asked.rows).toEqual([{ label: "منى سالم", value: 2 }]);

    const rep = await context.newPage();
    await arabic(rep);
    const signedIn = await rep.request.post("/api/trpc/auth.localLogin", {
      data: {
        json: {
          email: "mona-ai@e2e.local",
          password,
          tenantSlug: identity.tenantSlug,
        },
      },
    });
    expect(signedIn.ok()).toBe(true);
    await rep.goto("/rep");
    await rep.getByRole("button", { name: /هالة منصور/ }).click();
    const card = rep.getByTestId("visit-brief");
    await expect(card).toContainText("أرسل للدكتورة هالة النشرة");
    await expect(card).toContainText("آخر الزيارات (2 خلال سنة)");
    await card.getByRole("button", { name: /اقترح نقاط كلام/ }).click();
    await expect(rep.getByTestId("ai-brief")).toContainText(
      "اسأل عن نتيجة العينات"
    );
    await rep
      .getByPlaceholder("هدف الزيارة")
      .fill("الدواء آمن تماماً ومفيش زيه في البلد يا هالة");
    await expect(rep.getByTestId("note-remarks")).toContainText(
      "آمن تماماً أو بلا أعراض"
    );
    await rep.getByRole("button", { name: "افحص بالذكاء الاصطناعي" }).click();
    await expect(rep.getByText("ادعاء تفوق بدون دراسة.")).toBeVisible();
    await shot(rep, "rep-brief-and-check");

    // What left the server: the words, without the people.
    expect(provider.received).toHaveLength(3);
    for (const text of provider.received)
      expect(text).not.toMatch(/هالة|منصور|منى|سالم|كريم/);
    expect(provider.received[2]).toContain("مفيش زيه في البلد");

    const app = await (
      await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: shots ? 2 : 1,
        locale: "ar-EG",
      })
    ).newPage();
    await app.goto(phone.url);
    await app.getByLabel("عنوان السيرفر").fill(phone.url);
    await app.getByLabel("كود الشركة").fill(identity.tenantSlug);
    await app.getByLabel("البريد الإلكتروني").fill("mona-ai@e2e.local");
    await app.getByLabel("كلمة المرور").fill(password);
    await app.getByRole("button", { name: "دخول", exact: true }).click();
    await app.getByRole("button", { name: "تسجيل زيارة" }).click();
    await app.getByRole("button", { name: /هالة منصور/ }).click();
    await expect(app.getByText("قبل الزيارة")).toBeVisible();
    await expect(app.getByText(/اتفقتم المرة الماضية/)).toBeVisible();
    await app.getByLabel("ما موضوع الزيارة؟").fill("Cardio أفضل دواء");
    await expect(app.getByText(/يقول إن الدواء هو الأفضل/)).toBeVisible();
    await shot(app, "mobile-visit");
    await app.context().close();
  } finally {
    await context.close();
    phone.close();
    await provider.close();
  }
});
