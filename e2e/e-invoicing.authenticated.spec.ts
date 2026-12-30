import { execFile, execFileSync } from "child_process";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import { testSeal } from "../server/eInvoicing.fixture";
import { accessToken, expect, test } from "./auth.fixture";
import { openTaxAuthority } from "./taxAuthority";

const program = path.resolve("client/public/PharmaFlow-Signer.ps1");

/** The company's computer: its own certificate store with the seal, and the real program. */
function sealComputer(pfx: string, server: string, key: string) {
  const home = mkdtempSync(path.join(tmpdir(), "seal-computer-"));
  const env = { ...process.env, HOME: home, KEY: key, PFX: pfx };
  const settings = path.join(home, "signer.json");
  const setup = `
    $seal = New-Object Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList $env:PFX, 'test', 'PersistKeySet'
    $store = New-Object Security.Cryptography.X509Certificates.X509Store 'My', 'CurrentUser'
    $store.Open('ReadWrite'); $store.Add($seal); $store.Close()
    @{ server = '${server}'; seal = $seal.Thumbprint
       key = ConvertFrom-SecureString (ConvertTo-SecureString $env:KEY -AsPlainText -Force) } | ConvertTo-Json`;
  writeFileSync(
    settings,
    execFileSync("pwsh", ["-NoProfile", "-Command", setup], { env })
  );
  return {
    sign: async () =>
      (
        await promisify(execFile)(
          "pwsh",
          ["-NoProfile", "-File", program, "-Once", "-SettingsPath", settings],
          { env }
        )
      ).stdout,
    remove: () => rmSync(home, { recursive: true }),
  };
}

test("an invoice and its credit note are signed, accepted and cancelled at the tax authority", async ({
  authenticatedPage: page,
  identity,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const authority = await openTaxAuthority();
  const seal = testSeal("123456789");
  let computer: ReturnType<typeof sealComputer> | undefined;
  try {
    const token = await accessToken(page.request, baseURL!, identity);
    const call = async (procedure: string, json: object, meta?: object) => {
      const response = await page.request.post(
        `${baseURL}/api/trpc/${procedure}`,
        {
          headers: { authorization: `Bearer ${token}` },
          data: { json, meta },
        }
      );
      const body = await response.json();
      return { ...body.result?.data.json, error: body.error?.json.message };
    };
    const account = await call("crm.accounts.create", {
      accountType: "pharmacy",
      name: "صيدلية النور",
    });
    const site = await call("inventory.sites.create", {
      name: "Main store",
      code: "MAIN",
    });
    await call(
      "inventory.ledger.record",
      {
        siteId: site.id,
        productName: "Cardio",
        lotNumber: "LOT-1",
        expiryDate: "2030-01-31T00:00:00.000Z",
        transactionType: "receipt",
        quantityDelta: 100,
        reason: "Opening stock",
      },
      { values: { expiryDate: ["Date"] } }
    );
    const product = await call("sales.products.create", {
      code: "C10",
      name: "Cardio",
      unitPrice: 33.33,
      taxRate: 14,
    });
    const sell = async (quantity: number) => {
      const order = await call("sales.orders.create", {
        requestId: crypto.randomUUID(),
        accountId: account.id,
        lines: [{ productId: product.id, quantity, discountPercent: 5 }],
      });
      return call("sales.invoices.issue", {
        orderId: order.id,
        siteId: site.id,
        dueDate: "2030-01-01",
      });
    };
    const invoice = await sell(3);

    await page.goto("/e-invoicing");
    await page.getByRole("tab", { name: "Settings" }).click();
    const company = page.getByRole("form", { name: "Company tax details" });
    const fill = async (
      form: typeof company,
      values: Record<string, string>
    ) => {
      for (const [label, value] of Object.entries(values))
        await form.getByLabel(label, { exact: true }).fill(value);
    };
    const place = {
      Governorate: "القاهرة",
      "City or district": "مدينة نصر",
      Street: 'شارع "عباس العقاد"',
      "Building number": "12",
    };
    await fill(company, {
      "Tax registration number": "123456789",
      "Registered name": "شركة الاختبار للأدوية",
      "Activity code": "2100",
      ...place,
      "Client ID": "client",
      "Client secret": "wrong-secret",
    });
    await company.getByRole("button", { name: "Save" }).click();
    await page.getByRole("button", { name: "Test the connection" }).click();
    await expect(
      page.getByText("The tax authority refused the client ID or client secret")
    ).toBeVisible();
    await fill(company, { "Client secret": "right-secret" });
    await company.getByRole("button", { name: "Save" }).click();
    await expect(company.getByLabel("Client secret")).toHaveValue("");
    await page.getByRole("button", { name: "Test the connection" }).click();
    await expect(
      page.getByText("The tax authority accepted the client ID and secret.")
    ).toBeVisible();
    await page.getByRole("button", { name: "Create a signing key" }).click();
    const key = await page.getByTestId("signer-key").innerText();
    computer = sealComputer(seal.pfx, baseURL!, key);

    // Nothing can be sent before the customer and the product are described.
    await page.getByRole("tab", { name: "Documents" }).click();
    await expect(
      page.getByText("The customer's tax details are missing.")
    ).toBeVisible();
    await expect(page.getByText("No tax code: Cardio")).toBeVisible();
    await page.getByRole("tab", { name: "Customers" }).click();
    await page.getByRole("button", { name: "Enter tax details" }).click();
    const customer = page.getByRole("form", { name: "Customer tax details" });
    await fill(customer, { "Tax registration number": "987654321", ...place });
    await customer.getByRole("button", { name: "Save" }).click();
    await expect(customer).toHaveCount(0);
    await page.getByRole("tab", { name: "Products" }).click();
    await page.getByRole("button", { name: "Enter tax code" }).click();
    const code = page.getByRole("form", { name: "Product tax code" });
    await code.getByLabel("Code type").selectOption("EGS");
    await expect(
      code.getByLabel("Code registered at the tax authority")
    ).toHaveValue("EG-123456789-C10");
    await code.getByRole("button", { name: "Save" }).click();
    await expect(code).toHaveCount(0);

    await page.getByRole("tab", { name: "Documents" }).click();
    await page
      .getByRole("button", { name: "Send everything that is ready (1)" })
      .click();
    const row = (name: string) =>
      page.getByRole("row").filter({ hasText: name });
    await expect(row("Invoice #1")).toContainText("Waiting for the signature");
    // An invoice on its way cannot be voided behind the tax authority's back.
    expect(
      (await call("sales.invoices.void", { id: invoice.id, reason: "Mistake" }))
        .error
    ).toContain("E-invoicing screen first");

    authority.behaviour.refuse = "Unknown item code";
    expect(await computer.sign()).toContain("1 signed");
    await expect(row("Invoice #1")).toContainText("Unknown item code", {
      timeout: 20_000,
    });
    // The second try is delivered, but its answer is lost: it must not be sent twice.
    authority.behaviour.refuse = "";
    authority.behaviour.loseAnswer = true;
    await row("Invoice #1").getByRole("button", { name: "Send again" }).click();
    await expect(row("Invoice #1")).toContainText("Waiting for the signature");
    await computer.sign();
    await expect(row("Invoice #1")).toContainText("could not be reached", {
      timeout: 20_000,
    });
    await row("Invoice #1").getByRole("button", { name: "Check now" }).click();
    await expect(row("Invoice #1")).toContainText("Being checked");
    expect(authority.received).toHaveLength(1);
    expect(authority.received[0].document.receiver.name).toBe("صيدلية النور");
    authority.accept();
    await row("Invoice #1").getByRole("button", { name: "Check now" }).click();
    await expect(row("Invoice #1")).toContainText("Accepted");

    const { lines } = await (async () => {
      const response = await page.request.get(
        `${baseURL}/api/trpc/sales.invoices.get?input=${encodeURIComponent(JSON.stringify({ json: { id: invoice.id } }))}`,
        { headers: { authorization: `Bearer ${token}` } }
      );
      return (await response.json()).result.data.json;
    })();
    await call("sales.returns.create", {
      invoiceId: invoice.id,
      reason: "Damaged in transport",
      lines: [
        {
          orderLineId: lines[0].id,
          lotNumber: "LOT-1",
          quantity: 1,
          condition: "damaged",
        },
      ],
    });
    await page.reload();
    await row("Credit note #1").getByRole("button", { name: "Send" }).click();
    await expect(row("Credit note #1")).toContainText(
      "Waiting for the signature"
    );
    await computer.sign();
    await expect(row("Credit note #1")).toContainText("Being checked", {
      timeout: 20_000,
    });
    expect(authority.received[1].document).toMatchObject({
      documentType: "C",
      internalID: "CN-1",
      references: [authority.received[0].uuid],
      invoiceLines: [{ quantity: 1, netTotal: 31.6635 }],
    });
    authority.accept();
    const creditNote = row("Credit note #1");
    await creditNote.getByRole("button", { name: "Check now" }).click();
    await expect(creditNote).toContainText("Accepted");
    await creditNote.getByRole("button", { name: "Cancel" }).click();
    await creditNote.getByLabel("Reason").fill("Wrong quantity");
    await creditNote.getByRole("button", { name: "Confirm" }).click();
    await expect(creditNote).toContainText("Cancelled");
  } finally {
    computer?.remove();
    seal.remove();
    await authority.close();
  }
});
