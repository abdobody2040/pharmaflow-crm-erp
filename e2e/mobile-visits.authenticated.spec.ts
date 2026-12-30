import superjson from "superjson";
import { accessToken, expect, test } from "./auth.fixture";
import { serveMobileApp } from "./mobile/serve";

const password = "first-password-123";
const shots = process.env.MOBILE_SCREENSHOTS;

test("a representative records visits on the phone without a connection", async ({
  request,
  identity,
  browser,
  baseURL,
}) => {
  const api = async (path: string, input?: unknown, token = admin) => {
    const payload = JSON.stringify(superjson.serialize(input));
    const headers = { authorization: `Bearer ${token}` };
    const url = `${baseURL}/api/trpc/${path}`;
    const response = /\.(list|current)$/.test(path)
      ? await request.get(url, { headers })
      : await request.post(url, {
          headers: { ...headers, "content-type": "application/json" },
          data: payload,
        });
    expect(response.ok(), await response.text()).toBe(true);
    return superjson.deserialize<any>((await response.json()).result.data);
  };
  const admin = await accessToken(request, baseURL!, identity);
  const rep = {
    email: "mona@e2e.local",
    password,
    tenantSlug: identity.tenantSlug,
  };
  const { id: repUserId } = await api("directory.create", {
    name: "Mona Rep",
    email: rep.email,
    role: "rep",
    password,
  });
  const customer = (name: string, specialty: string) =>
    api("crm.accounts.create", { accountType: "hcp", name, specialty });
  const planned = await customer("Dr. Hala Mansour", "Cardiology");
  await customer("د. أحمد فؤاد", "باطنة");
  await api("sales.products.create", {
    code: "C1",
    name: "Cardio 5mg",
    unitPrice: 100,
    taxRate: 14,
  });
  const today = new Date();
  const cycle = await api("crm.plans.create", {
    name: "Cycle",
    startDate: new Date(today.getTime() - 86_400_000),
    endDate: new Date(today.getTime() + 10 * 86_400_000),
  });
  await api("crm.plans.schedule", {
    cyclePlanId: cycle.id,
    accountId: planned.id,
    repUserId,
    plannedStartAt: today,
  });

  const phone = await serveMobileApp(baseURL!);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: shots ? 2 : 1,
    locale: "en-GB",
  });
  try {
    const app = await context.newPage();
    app.on("dialog", dialog => void dialog.accept());
    const shot = async (name: string) => {
      if (shots) await app.screenshot({ path: `${shots}/${name}.png` });
    };
    const button = (name: string | RegExp) => app.getByRole("button", { name });
    const signIn = async () => {
      await app.getByLabel("Password").fill(password);
      await button("Sign in").click();
    };
    await app.goto(phone.url);
    await app.getByLabel("Server address").fill(phone.url);
    await app.getByLabel("Company code").fill(rep.tenantSlug);
    await app.getByLabel("Email").fill(rep.email);
    await signIn();
    await expect(button(/Dr. Hala Mansour/)).toBeVisible();

    // The connection goes away, and the app is even opened again without it.
    await app.route("**/api/trpc/**", route => route.abort());
    await app.reload();
    await button(/Dr. Hala Mansour/).click();
    await app.getByLabel("What was the visit about?").fill("New dosage");
    await button("Save visit").click();
    await expect(app.getByText("Write one to 40 products.")).toBeVisible();
    await button("Cardio 5mg").click();
    await button("Save visit").click();
    await expect(app.getByText("1 visit is waiting to be sent")).toBeVisible();
    await expect(button(/Dr. Hala Mansour/)).toHaveCount(0);

    await button("عربي").click();
    await shot("home-offline");
    await button("تسجيل زيارة").click();
    // Written without the hamza on purpose.
    await app.getByLabel("ابحث بالاسم أو التخصص").fill("احمد");
    await shot("choose");
    await button(/أحمد فؤاد/).click();
    await app.getByLabel("ما موضوع الزيارة؟").fill("متابعة العلاج الجديد");
    await app.getByLabel("المنتجات التي ناقشتها").fill("كارديو، بانادول");
    await app.getByLabel("الخطوات القادمة (اختياري)").fill("إرسال الدراسة");
    await button("أمس").click();
    await app.getByLabel("الساعة").fill("٠٩:٣٠");
    await shot("visit");
    await button("حفظ الزيارة").click();
    await expect(app.getByText("زيارات في انتظار الإرسال: 2")).toBeVisible();
    await button("English").click();
    expect(await api("visitRecords.list")).toHaveLength(0);

    // The first answer is lost on the way back, so the app sends that visit twice.
    let lost = 0;
    await app.unroute("**/api/trpc/**");
    await app.route("**/api/trpc/rep.syncVisit", async route => {
      if (lost++) return route.continue();
      await route.fetch();
      await route.abort();
    });
    await button("Send now").click();
    await expect(app.getByText(/No connection. You can keep/)).toBeVisible();
    await app.evaluate(() => window.dispatchEvent(new Event("phone-online")));
    await expect(app.getByText("All visits are sent")).toBeVisible();
    expect(lost).toBe(3);
    await shot("home-sent");

    const visits = await api("visitRecords.list");
    expect(visits.map((visit: any) => visit.accountName).sort()).toEqual([
      "Dr. Hala Mansour",
      "د. أحمد فؤاد",
    ]);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(9, 30, 0, 0);
    expect(
      visits.find((visit: any) => visit.accountName === "د. أحمد فؤاد")
        .occurredAt
    ).toEqual(yesterday);

    // A shift whose last point and end reach the server late.
    const mobileToken = await accessToken(request, baseURL!, rep);
    await button("Start shift").click();
    await button("I agree, start the shift").click();
    await expect(button("End shift")).toBeVisible();
    expect(await api("rep.shift.current", undefined, mobileToken)).toBeTruthy();
    await app.route("**/api/trpc/**", route => route.abort());
    const moved = () =>
      app.evaluate(() => (window as any).phoneMoved(30.0444, 31.2357));
    expect(await moved()).toBe(true);
    await button("End shift").click();
    await expect(button("Start shift")).toBeVisible();
    expect(await moved()).toBe(false);
    await app.unroute("**/api/trpc/**");
    const point = app.waitForResponse(/rep\.location/);
    await app.evaluate(() => window.dispatchEvent(new Event("phone-online")));
    expect((await point).status()).toBe(200);
    await expect
      .poll(() => api("rep.shift.current", undefined, mobileToken))
      .toBeNull();

    // An ended session keeps the visit and asks for the password again.
    await app.evaluate(() =>
      localStorage.setItem("pharmaflow-mobile-access-token", "expired")
    );
    await button("Record a visit").click();
    await button(/Hala Mansour/).click();
    await app.getByLabel("What was the visit about?").fill("Follow up");
    await button("Cardio 5mg").click();
    await button("Save visit").click();
    await expect(app.getByText(/Sign in again to send/)).toBeVisible();
    await button("Sign in").click();
    await signIn();
    await expect(app.getByText("All visits are sent")).toBeVisible();
    expect(await api("visitRecords.list")).toHaveLength(3);
  } finally {
    await context.close();
    phone.close();
  }
});
