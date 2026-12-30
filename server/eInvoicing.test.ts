import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import etaSample from "./eInvoicing.etaSample.json";
import { testSeal } from "./eInvoicing.fixture";
import { decryptSecret, encryptSecret } from "./security/secrets";
import {
  cancelDocument,
  etaMessages,
  findDelivered,
  submitDocument,
  type EtaAccount,
} from "./services/eInvoicing/client";
import {
  buildDocument,
  canonicalText,
  type DocumentLine,
} from "./services/eInvoicing/document";
import { checkSignature } from "./services/eInvoicing/signature";

const line: DocumentLine = {
  productCode: "C10",
  productName: 'كارديو "10" مجم',
  quantity: 3,
  unitPrice: "33.33",
  discountPercent: "10.00",
  taxRate: "14.00",
  itemType: "GS1",
  itemCode: "6221234567890",
  unitType: "BOX",
  taxSubtype: "V009",
};
const place = {
  governorate: "Cairo",
  city: "Nasr City",
  street: "Abbas",
  buildingNumber: "1",
};
const build = (changes: Partial<Parameters<typeof buildDocument>[0]> = {}) =>
  buildDocument({
    type: "I",
    internalId: "7",
    issuedAt: new Date("2026-12-30T10:20:30.400Z"),
    issuer: {
      ...place,
      registrationNumber: "123456789",
      legalName: "Test Pharma",
      activityCode: "2100",
      branchCode: "0",
    },
    receiver: {
      ...place,
      receiverType: "B",
      registrationId: "987654321",
      legalName: "Pharmacy",
      country: "EG",
    },
    currency: "EGP",
    lines: [line],
    ...changes,
  });

describe("the e-invoice document", () => {
  it("calculates every amount to five decimals, as the tax authority checks it", () => {
    const document = build({
      lines: [
        line,
        { ...line, unitPrice: "0.10", taxRate: "0.00", taxSubtype: "V003" },
      ],
    });
    // 3 × 33.33 = 99.99, less 10% = 89.991, and 14% of that = 12.59874.
    expect(document.invoiceLines[0]).toMatchObject({
      salesTotal: 99.99,
      discount: { rate: 10, amount: 9.999 },
      netTotal: 89.991,
      taxableItems: [
        { taxType: "T1", subType: "V009", rate: 14, amount: 12.59874 },
      ],
      total: 102.58974,
    });
    expect(document).toMatchObject({
      dateTimeIssued: "2026-12-30T10:20:30Z",
      totalSalesAmount: 100.29,
      totalDiscountAmount: 10.029,
      netAmount: 90.261,
      taxTotals: [{ taxType: "T1", amount: 12.59874 }],
      totalAmount: 102.85974,
    });
  });

  it("converts another currency to pounds and needs its rate", () => {
    expect(() => build({ currency: "USD" })).toThrow("exchange rate");
    const [converted] = build({
      currency: "USD",
      exchangeRate: 50.12345,
      lines: [
        { ...line, quantity: 1, unitPrice: "2.50", discountPercent: "0" },
      ],
    }).invoiceLines;
    expect(converted.unitValue).toEqual({
      currencySold: "USD",
      amountEGP: 125.30863,
      amountSold: 2.5,
      currencyExchangeRate: 50.12345,
    });
    expect(converted.salesTotal).toBe(125.30863);
  });

  it("asks for a person's national ID from 25,000 pounds", () => {
    const person = {
      ...place,
      receiverType: "P" as const,
      registrationId: null,
      legalName: "Mona",
      country: "EG",
    };
    const priced = (unitPrice: string) => ({
      receiver: person,
      lines: [
        {
          ...line,
          quantity: 1,
          unitPrice,
          discountPercent: "0",
          taxRate: "0",
          taxSubtype: "V003" as const,
        },
      ],
    });
    expect(build(priced("24999.99")).receiver).not.toHaveProperty("id");
    expect(() => build(priced("25000"))).toThrow("national ID");
  });

  it("writes the same text to sign as the tax authority's own sample", () => {
    // sdk.invoicing.eta.gov.eg/files/one-doc.json and one-doc-serialized.json.txt, with
    // the numbers kept as text because JSON would shorten 5.00 to 5.
    expect(canonicalText(etaSample.document)).toBe(etaSample.text);
  });

  it("writes the text to sign as the tax authority describes", () => {
    expect(
      canonicalText({
        issuer: { id: "1" },
        amount: 0.5,
        references: ["A", "B"],
        lines: [{ taxType: "T1" }, { taxType: "T2" }],
      })
    ).toBe(
      '"ISSUER""ID""1""AMOUNT""0.5""REFERENCES""REFERENCES""A""REFERENCES""B"' +
        '"LINES""LINES""TAXTYPE""T1""LINES""TAXTYPE""T2"'
    );
    expect(canonicalText(build())).toContain(`"DESCRIPTION""كارديو '10' مجم"`);
  });
});

describe("the signature check", () => {
  const seal = testSeal("123456789");
  afterAll(seal.remove);
  const text = canonicalText(build());
  const signature = seal.sign(text);

  it("accepts the company's seal over exactly this document", () => {
    expect(() => checkSignature(signature, text, "123456789")).not.toThrow();
  });

  it("refuses another document, another taxpayer, another form and damage", () => {
    const refused = (value: string, over = text, owner = "123456789") =>
      expect(() => checkSignature(value, over, owner));
    refused(signature, `${text} `).toThrow("another document");
    refused(signature, text, "111111111").toThrow("another taxpayer");
    refused(seal.sign(text, "1.2.840.113549.1.7.1")).toThrow("form");
    refused("AAAA").toThrow("could not be read");
    const damaged = Buffer.from(signature, "base64");
    damaged[damaged.length - 5] ^= 1;
    refused(damaged.toString("base64")).toThrow("not genuine");
    expect(() =>
      checkSignature(signature, text, "123456789", new Date("2040-01-01"))
    ).toThrow("expired");
  });
});

describe("the tax authority client", () => {
  const account = (clientId: string): EtaAccount => ({
    environment: "preprod",
    clientId,
    clientSecret: "secret",
  });
  const calls: { url: string; init: RequestInit }[] = [];
  const answers: { status?: number; body: unknown; headers?: HeadersInit }[] =
    [];
  const token = { body: { access_token: "token-1", expires_in: 3600 } };
  beforeEach(() => {
    calls.length = 0;
    answers.length = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const { status = 200, body, headers } = answers.shift()!;
      return new Response(JSON.stringify(body), { status, headers });
    });
  });
  afterAll(() => vi.unstubAllGlobals());

  it("sends the document as signed and signs in once for several calls", async () => {
    const document = JSON.stringify(build());
    const accepted = {
      status: 202,
      body: {
        submissionUUID: "S1",
        acceptedDocuments: [{ uuid: "U1", longId: "L1", internalId: "7" }],
        rejectedDocuments: [],
      },
    };
    answers.push(token, accepted, accepted);
    expect(await submitDocument(account("one"), document, "c2ln")).toEqual({
      uuid: "U1",
      longId: "L1",
      submissionId: "S1",
    });
    await submitDocument(account("one"), document, "c2ln");
    expect(calls.map(call => call.url)).toEqual([
      "https://id.preprod.eta.gov.eg/connect/token",
      "https://api.preprod.invoicing.eta.gov.eg/api/v1.0/documentsubmissions",
      "https://api.preprod.invoicing.eta.gov.eg/api/v1.0/documentsubmissions",
    ]);
    const body = String(calls[1].init.body);
    expect(body).toContain(document.slice(0, -1));
    expect(JSON.parse(body).documents[0].signatures).toEqual([
      { signatureType: "I", value: "c2ln" },
    ]);
  });

  it("explains refusals, and tells passing problems from final ones", async () => {
    answers.push(token, {
      status: 202,
      body: {
        submissionUUID: null,
        acceptedDocuments: [],
        rejectedDocuments: [
          {
            internalId: "7",
            error: {
              code: "Error",
              message: "Validation Error",
              details: [{ message: "Unknown item code" }],
            },
          },
        ],
      },
    });
    expect(await submitDocument(account("two"), "{}", "s")).toEqual({
      problem: "Unknown item code",
    });
    answers.push({ status: 503, body: "busy" });
    await expect(
      submitDocument(account("two"), "{}", "s")
    ).rejects.toMatchObject({ temporary: true });
    answers.push({
      status: 422,
      body: { error: { code: "DuplicateSubmission", message: "Duplicate" } },
      headers: { "retry-after": "600" },
    });
    await expect(
      submitDocument(account("two"), "{}", "s")
    ).rejects.toMatchObject({ temporary: true, retryAfterSeconds: 600 });
    answers.push({
      status: 400,
      body: { error: { code: "OperationPeriodOver", message: "Over" } },
    });
    await expect(
      cancelDocument(account("two"), "U1", "Wrong buyer")
    ).rejects.toMatchObject({
      temporary: false,
      message: expect.stringContaining("Record a return"),
    });
    expect(etaMessages("text")).toEqual([]);
  });

  it("recognises a document that was delivered although no answer came back", async () => {
    const document = build();
    const row = {
      internalId: "7",
      uuid: "U1",
      submissionUUID: "S1",
      longId: "L1",
      dateTimeIssued: "2026-12-30T10:20:30Z",
      total: document.totalAmount,
      status: "Valid",
    };
    answers.push(token, {
      body: { result: [{ ...row, total: 1, uuid: "other" }, row] },
    });
    expect(
      await findDelivered(account("three"), JSON.stringify(document))
    ).toMatchObject({ uuid: "U1", submissionId: "S1" });
    answers.push({ body: { result: [{ ...row, status: "Invalid" }] } });
    expect(
      await findDelivered(account("three"), JSON.stringify(document))
    ).toBeNull();
  });
});

it("keeps client secrets readable only for their own company", () => {
  vi.stubEnv("SECRETS_KEY", "a".repeat(32));
  const stored = encryptSecret("s3cret", "tenant-a");
  expect(stored).not.toContain("s3cret");
  expect(decryptSecret(stored, "tenant-a")).toBe("s3cret");
  expect(() => decryptSecret(stored, "tenant-b")).toThrow();
  vi.unstubAllEnvs();
});
