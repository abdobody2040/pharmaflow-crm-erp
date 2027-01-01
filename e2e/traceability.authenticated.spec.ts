import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { barcodeText, checkDigit, separator, writtenCode } from "../shared/gs1";
import { accessToken, expect, test } from "./auth.fixture";

const withCheck = (body: string) => body + checkDigit(body);
const gtin = withCheck("0622123400001");
const expiryDate = `${new Date().getUTCFullYear() + 2}-06-30`;
const pack = (serial: string, lotNumber = "LOT7") => ({
  gtin,
  serial,
  lotNumber,
  expiryDate,
});

/** Types like a scanner does, with the separator sent as Ctrl+]. */
async function scan(page: Page, label: string, code: string) {
  const field = page.getByLabel(label);
  const [before, after] = code.split(separator);
  await field.pressSequentially(before);
  if (after !== undefined) {
    await field.press("Control+]");
    await field.pressSequentially(after);
  }
  await field.press("Enter");
}

test("packs are followed from the supplier to the customer and back", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const token = await accessToken(page.request, baseURL!, identity);
  const headers = { authorization: `Bearer ${token}` };
  const answer = async (response: {
    json: () => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  }) => {
    const body = await response.json();
    return {
      data: body.result?.data.json,
      error: body.error?.json.message as string | undefined,
    };
  };
  const call = async (procedure: string, json: object) =>
    answer(
      await page.request.post(`${baseURL}/api/trpc/${procedure}`, {
        headers,
        data: { json },
      })
    );
  const read = async (procedure: string, json?: object) =>
    answer(
      await page.request.get(
        `${baseURL}/api/trpc/${procedure}${json ? `?input=${encodeURIComponent(JSON.stringify({ json }))}` : ""}`,
        { headers }
      )
    );
  const stock = async () => {
    const rows = (await read("inventory.ledger.balances")).data as {
      siteId: string;
      lotNumber: string;
      quantity: number;
    }[];
    return Object.fromEntries(
      rows.map(row => [
        `${row.siteId === main ? "main" : "branch"} ${row.lotNumber}`,
        row.quantity,
      ])
    );
  };

  const main = (
    await call("inventory.sites.create", { name: "Main store", code: "MAIN" })
  ).data.id;
  const branch = (
    await call("inventory.sites.create", { name: "Branch", code: "BR" })
  ).data.id;
  const account = (
    await call("crm.accounts.create", {
      accountType: "pharmacy",
      name: "El Nour Pharmacy",
      phone: "01012345678",
    })
  ).data;
  const product = (
    await call("sales.products.create", {
      code: "C10",
      name: "Cardio 10mg",
      unitPrice: 100,
      taxRate: 0,
    })
  ).data;

  // Setup: a wrong digit is refused.
  await page.goto("/traceability");
  await page.getByRole("tab", { name: "Setup" }).click();
  const code = page.getByLabel("GTIN Cardio 10mg");
  await code.fill(gtin.slice(1, 13) + ((Number(gtin[13]) + 1) % 10));
  const save = code.locator("xpath=..").getByRole("button", { name: "Save" });
  await save.click();
  await expect(
    page.getByText("This international code is not correct")
  ).toBeVisible();
  await code.fill(gtin.slice(1));
  await save.click();
  await expect(page.getByText("Saved.").first()).toBeVisible();
  await page.getByLabel("Your company's prefix").fill("6221234");
  await page
    .locator("form", { has: page.getByLabel("Your company's prefix") })
    .getByRole("button", { name: "Save" })
    .click();
  for (const [target, body] of [
    [{ siteId: main }, "622123400010"],
    [{ siteId: branch }, "622123400020"],
  ] as const)
    expect(
      (
        await call("traceability.setup.saveGln", {
          ...target,
          gln: withCheck(body),
        })
      ).error
    ).toBeUndefined();

  // The supplier's list: one carton of three packs.
  const carton = withCheck("06229999000000001".slice(0, 17));
  await page.getByRole("tab", { name: "Code lists" }).click();
  const form = page.getByRole("form", { name: "Add a list of codes" });
  await form.getByLabel("File").setInputFiles({
    name: "codes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      [carton, ...["A1", "A2", "a1"].map(s => barcodeText(pack(s)))].join("\n")
    ),
  });
  await form.getByLabel("Warehouse").selectOption({ label: "Main store" });
  await form.getByRole("button", { name: "Add the list" }).click();
  await expect(page.getByText("The list was added.")).toBeVisible();

  // Receive the carton and a loose pack that was not on any list.
  await page.getByRole("tab", { name: "Scan", exact: true }).click();
  await page.getByLabel(/^Warehouse/).selectOption({ label: "Main store" });
  await scan(page, "Scan a pack or carton", `00${carton}`);
  await expect(page.getByText("Not received yet")).toBeVisible();
  await scan(page, "Scan a pack or carton", barcodeText(pack("B1")));
  await expect(page.getByText("New here")).toBeVisible();
  await scan(page, "Scan a pack or carton", barcodeText(pack("B1")));
  await expect(page.getByRole("alert")).toHaveText("Scanned twice: B1");
  await page.getByRole("button", { name: "Receive goods (4)" }).click();
  await expect(page.getByText("Goods received.")).toBeVisible();
  expect(await stock()).toEqual({ "main LOT7": 4 });
  expect(
    (
      await call("traceability.receive", {
        siteId: main,
        codes: [writtenCode(pack("B1"))],
      })
    ).error
  ).toBe("This pack is already in stock: B1");

  // An invoice for two packs; a batch or quantity that is not on it is refused.
  const order = await call("sales.orders.create", {
    requestId: crypto.randomUUID(),
    accountId: account.id,
    lines: [{ productId: product.id, quantity: 2 }],
  });
  const invoice = (
    await call("sales.invoices.issue", {
      orderId: order.data.id,
      siteId: main,
      dueDate: expiryDate,
    })
  ).data;
  expect(
    (
      await call("traceability.ship", {
        invoiceId: invoice.id,
        codes: [`00${carton}`],
      })
    ).error
  ).toBe("This is more than the invoice has of this batch: Cardio 10mg LOT7");
  await page.reload();
  await page.getByRole("button", { name: "Scan now" }).click();
  await scan(page, "Scan a pack or carton", writtenCode(pack("A1")));
  await scan(page, "Scan a pack or carton", writtenCode(pack("B1")));
  await expect(page.getByText("2 / 2")).toBeVisible();
  await page.getByRole("button", { name: "Send out an invoice (2)" }).click();
  await expect(page.getByText("Shipment recorded.")).toBeVisible();
  // The invoice already took the quantity out of stock.
  expect(await stock()).toEqual({ "main LOT7": 2 });
  expect(
    (
      await call("sales.invoices.void", {
        id: invoice.id,
        reason: "Wrong customer",
      })
    ).error
  ).toBe("Cancel the scanned shipment of this invoice first");
  expect((await read("traceability.differences")).data).toEqual([]);

  // Files need the customer's location number first.
  const events = (await read("traceability.reports.list")).data as {
    id: string;
    kind: string;
  }[];
  const shipping = events.find(event => event.kind === "shipping")!;
  expect(events.some(event => event.kind === "unpacking")).toBe(true);
  expect(
    (await read("traceability.reports.xml", { id: shipping.id })).error
  ).toBe(
    "Add the location number (GLN) on the Setup tab for: El Nour Pharmacy"
  );
  await call("traceability.setup.saveGln", {
    accountId: account.id,
    gln: withCheck("622123400030"),
  });
  const xml = (await read("traceability.reports.xml", { id: shipping.id }))
    .data as string;
  expect(xml).toContain("urn:epc:id:sgtin:6221234.000001.A1</epc>");
  const parsed = await page.evaluate(text => {
    const file = new DOMParser().parseFromString(text, "application/xml");
    return {
      failed: file.querySelector("parsererror") !== null,
      epcs: file.getElementsByTagName("epc").length,
    };
  }, xml);
  expect(parsed).toEqual({ failed: false, epcs: 2 });

  // One pack comes back: only after the return is on the invoice.
  const back = {
    invoiceId: invoice.id,
    damaged: false,
    codes: [writtenCode(pack("A1"))],
  };
  expect((await call("traceability.takeBack", back)).error).toContain(
    "Save the return on the invoice first"
  );
  const details = (await read("sales.invoices.get", { id: invoice.id })).data;
  await call("sales.returns.create", {
    invoiceId: invoice.id,
    reason: "Ordered too many",
    lines: [
      {
        orderLineId: details.lines[0].id,
        lotNumber: "LOT7",
        quantity: 1,
        bonusQuantity: 0,
        condition: "sellable",
      },
    ],
  });
  expect((await call("traceability.takeBack", back)).error).toBeUndefined();
  expect((await read("traceability.differences")).data).toEqual([]);

  // To the branch: stock moves with the scans.
  const sent = await call("traceability.transfer", {
    siteId: main,
    toSiteId: branch,
    codes: [`00${carton}`],
  });
  expect(sent.data.packs).toBe(2);
  expect(await stock()).toEqual({ "main LOT7": 1 });
  await call("traceability.receive", {
    siteId: branch,
    codes: [`00${carton}`],
  });
  expect(await stock()).toEqual({ "main LOT7": 1, "branch LOT7": 2 });
  expect(
    (
      await call("traceability.cancelShipment", {
        id: sent.data.id,
        reason: "Too late now",
      })
    ).error
  ).toBe("Some of these packs already arrived or came back");

  // Pack a carton and print its label.
  await page.reload();
  await page
    .getByLabel("What are you doing?")
    .selectOption({ label: "Pack a carton or pallet" });
  await page.getByLabel(/^Warehouse/).selectOption({ label: "Main store" });
  await scan(page, "Scan a pack or carton", writtenCode(pack("A1")));
  await page
    .getByRole("button", { name: "Pack a carton or pallet (1)" })
    .click();
  await page.getByRole("link", { name: "Print label" }).click();
  await expect(page.getByRole("img", { name: /^SSCC 0622123/ })).toBeVisible();
  await expect(page.getByText("QTY 1")).toBeVisible();

  // Look up the pack's whole story.
  await page.goto("/traceability");
  await page.getByRole("tab", { name: "Look up a code" }).click();
  await scan(
    page,
    "Scan a pack, a carton or a product",
    writtenCode(pack("A1"))
  );
  for (const step of ["Receipt", "Shipment", "Customer return", "Packing"])
    await expect(
      page.getByRole("cell", { name: step, exact: true })
    ).toBeVisible();

  // A recall names the customer, and stops the batch.
  await page.getByRole("tab", { name: "Recalls" }).click();
  const recall = page.getByRole("form", { name: "Find or recall a batch" });
  await recall.getByLabel("Product").selectOption({ label: "Cardio 10mg" });
  await recall.getByLabel("Batch number").fill("lot7");
  await recall.getByLabel("Reason for the recall").fill("Supplier's letter");
  await recall.getByRole("button", { name: "Recall the batch" }).click();
  await expect(
    page.getByRole("row", { name: /El Nour Pharmacy 01012345678 .* 2 1 1/ })
  ).toBeVisible();
  const second = await call("sales.orders.create", {
    requestId: crypto.randomUUID(),
    accountId: account.id,
    lines: [{ productId: product.id, quantity: 1 }],
  });
  expect(
    (
      await call("sales.invoices.issue", {
        orderId: second.data.id,
        siteId: main,
        dueDate: expiryDate,
      })
    ).error
  ).toBe("Not enough valid stock: Cardio 10mg (missing 1)");

  // Taking a pack out of stock corrects the books.
  await call("traceability.remove", {
    siteId: main,
    codes: [writtenCode(pack("A1"))],
    reason: "Destroyed after the recall",
  });
  expect(await stock()).toEqual({ "branch LOT7": 2 });
  expect((await read("traceability.differences")).data).toEqual([]);
});

test("a maker's serial numbers, cartons and the authority's CSV", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const token = await accessToken(page.request, baseURL!, identity);
  const call = async (procedure: string, json: object) => {
    const body = await (
      await page.request.post(`${baseURL}/api/trpc/${procedure}`, {
        headers: { authorization: `Bearer ${token}` },
        data: { json },
      })
    ).json();
    return body.result?.data.json ?? body.error.json.message;
  };
  const site = await call("inventory.sites.create", {
    name: "Factory",
    code: "FAC",
  });
  const product = await call("sales.products.create", {
    code: "C10",
    name: "Cardio 10mg",
    unitPrice: 100,
  });
  await call("traceability.setup.saveCompany", {
    companyPrefix: "6221234",
    otherPrefixes: [],
  });
  await call("traceability.setup.saveGtin", { productId: product.id, gtin });
  await call("traceability.setup.saveGln", {
    siteId: site.id,
    gln: withCheck("622123400010"),
  });

  await page.goto("/traceability");
  await page.getByRole("tab", { name: "Code lists" }).click();
  const form = page.getByRole("form", {
    name: "Make serial numbers for a batch",
  });
  await form.getByLabel("Product").selectOption({ label: "Cardio 10mg" });
  await form.getByLabel("Warehouse").selectOption({ label: "Factory" });
  await form.getByLabel("Batch number").fill("M1");
  await form.getByLabel("Manufacturing date").fill("2026-01-01");
  await form.getByLabel("Expiry date").fill(expiryDate);
  await form.getByLabel("Number of packs").fill("2500");
  await form.getByLabel("Packs in each carton").fill("50");
  await form.getByLabel("Cartons on each pallet").fill("25");
  await form.getByRole("button", { name: "Make the numbers" }).click();
  await expect(page.getByText("Serial numbers are ready.")).toBeVisible();

  await page.getByRole("tab", { name: "Drug authority files" }).click();
  await page.getByLabel("Record #1").check();
  await page.getByLabel("Record #2").check();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const file = await readFile(await (await downloading).path(), "utf8");
  const rows = file.trim().split("\r\n").slice(1);
  // 2,500 packs, 50 cartons and 2 pallets are made, then put inside each other.
  expect(rows.filter(row => row.includes(",commissioning,"))).toHaveLength(
    2552
  );
  expect(rows.filter(row => row.includes(",packing,"))).toHaveLength(2550);
  expect(rows.findIndex(row => row.includes(",packing,"))).toBe(2552);
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText("Sent", { exact: true })).toHaveCount(2);

  // Scanning the two pallets receives the whole batch.
  const pallets = rows
    .filter(row => row.includes(",packing,"))
    .map(row => /\(00\)(\d{18}),\(00\)(\d{18})/.exec(row)?.[2]);
  const codes = Array.from(new Set(pallets)).filter(Boolean);
  expect(codes).toHaveLength(2);
  expect(
    await call("traceability.receive", { siteId: site.id, codes })
  ).toMatchObject({
    packs: 2500,
  });

  // A scanner can fill in a stock count.
  const count = await call("inventory.counts.start", { siteId: site.id });
  expect(count.id).toBeTruthy();
  await page.goto("/inventory");
  await page.getByRole("tab", { name: "Stock counts" }).click();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await scan(
    page,
    "Scan each pack to count it",
    barcodeText(pack("ANY1", "M1"))
  );
  await expect(page.getByLabel("Counted Cardio 10mg M1")).toHaveValue("1");
  await scan(
    page,
    "Scan each pack to count it",
    barcodeText(pack("ANY1", "M1"))
  );
  await expect(page.getByText("This pack was already counted")).toBeVisible();
});
