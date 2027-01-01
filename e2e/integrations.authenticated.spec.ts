import { createHmac } from "crypto";
import { createServer, type IncomingHttpHeaders } from "http";
import { expect, test } from "./auth.fixture";

test("another system connects with a key and hears about changes", async ({
  authenticatedPage: page,
  request,
}) => {
  test.setTimeout(60_000);
  const received: { headers: IncomingHttpHeaders; body: string }[] = [];
  let answer = 500;
  const system = createServer((incoming, response) => {
    let body = "";
    incoming.on("data", chunk => (body += chunk));
    incoming.on("end", () => {
      received.push({ headers: incoming.headers, body });
      response.writeHead(answer).end();
    });
  });
  await new Promise<void>(done => system.listen(3227, "127.0.0.1", done));
  try {
    await page.goto("/integrations");
    await page.getByLabel("System name").fill("Online shop");
    await page.getByLabel("Read customers").check();
    await page.getByLabel("Add and update customers").check();
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("New key").inputValue();
    expect(key).toMatch(/^pf_v1_/);

    await page.getByLabel("Name", { exact: true }).fill("Books");
    await page
      .getByLabel("Address that receives the messages")
      .fill("http://webhooks.test/hook");
    await page.getByLabel("Customer added").check();
    await page.getByRole("button", { name: "Add address" }).click();
    await expect(
      page.getByText("Use a public address that starts with https://")
    ).toBeVisible();
    await page
      .getByLabel("Address that receives the messages")
      .fill("https://webhooks.test/hook");
    await page.getByRole("button", { name: "Add address" }).click();
    const secret = await page.getByLabel("Signing secret").inputValue();

    await page.getByRole("button", { name: "Send a test" }).click();
    await expect(
      page.getByText("The message did not arrive. HTTP 500")
    ).toBeVisible();
    answer = 200;
    await page.getByRole("button", { name: "Send again" }).click();
    await expect(page.getByText("The message arrived.")).toBeVisible();

    received.length = 0;
    const added = await request.post("/api/v1/customers", {
      headers: { authorization: `Bearer ${key}` },
      data: { name: "صيدلية النور", type: "pharmacy", externalId: "C-1" },
    });
    expect(added.status()).toBe(201);
    await expect.poll(() => received.length, { timeout: 20_000 }).toBe(1);
    const [{ headers, body }] = received;
    const signature = createHmac(
      "sha256",
      Buffer.from(secret.slice(6), "base64")
    )
      .update(
        `${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${body}`
      )
      .digest("base64");
    expect(headers["webhook-signature"]).toBe(`v1,${signature}`);
    const message = JSON.parse(body);
    expect(message.type).toBe("customer.created");
    expect(message.data).toEqual(await added.json());
    expect(message.apiKeyId).toBeTruthy();

    await page.reload();
    await expect(
      page.getByRole("row", { name: /Customer added Books/ })
    ).toContainText("delivered");
    await page.getByRole("button", { name: "Stop key" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Stop key" })
      .click();
    await expect(page.getByRole("button", { name: "Stop key" })).toHaveCount(0);
    const refused = await request.get("/api/v1/customers", {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(refused.status()).toBe(401);

    if (process.env.SHOTS) {
      await page.evaluate(() =>
        localStorage.setItem("pharmaflow-language", "ar")
      );
      await page.reload();
      await page.getByLabel("اسم النظام").fill("المتجر الإلكتروني");
      await page.getByText("كل ما يمكن للنظام طلبه").click();
      await page.waitForTimeout(800);
      await page.screenshot({
        path: `${process.env.SHOTS}/ar.png`,
        fullPage: true,
      });
    }
  } finally {
    system.close();
  }
});
