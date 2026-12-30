import {
  nationalIdThreshold,
  taxSubtypes,
  type TaxSubtype,
} from "../../../shared/eInvoicing";

/** Amounts are whole hundred-thousandths, because the tax authority checks five decimals. */
const scale = BigInt(100_000);
const divide = (value: bigint, by: bigint) => (value + by / BigInt(2)) / by;
/** The value of a decimal string such as "14.00" in units of 1/10^digits. */
const units = (value: string | number, digits: number) =>
  BigInt(Math.round(Number(value) * 10 ** digits));
const amount = (value: bigint) => Number(value) / Number(scale);

type Address = {
  governorate: string;
  city: string;
  street: string;
  buildingNumber: string;
};
export type Issuer = Address & {
  registrationNumber: string;
  legalName: string;
  activityCode: string;
  branchCode: string;
};
export type Receiver = Address & {
  receiverType: "B" | "P" | "F";
  registrationId: string | null;
  legalName: string;
  country: string;
};
export type DocumentLine = {
  productCode: string;
  productName: string;
  quantity: number;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
  itemType: "GS1" | "EGS";
  itemCode: string;
  unitType: string;
  taxSubtype: TaxSubtype;
};

/**
 * Quotes, backslashes and control characters are replaced: the signed form of the text has
 * no escaping, so programs disagree about how these are signed.
 */
const plain = (value: string) =>
  value
    .replace(/["\u201c\u201d]/g, "'")
    .replace(/\\/g, "/")
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .trim();

const address = (value: Address, country: string) => ({
  country,
  governate: plain(value.governorate),
  regionCity: plain(value.city),
  street: plain(value.street),
  buildingNumber: plain(value.buildingNumber),
});

/** The JSON of an invoice ("I") or credit note ("C"), version 1.0, without its signature. */
export function buildDocument(input: {
  type: "I" | "C";
  internalId: string;
  issuedAt: Date;
  issuer: Issuer;
  receiver: Receiver;
  currency: "EGP" | "USD";
  /** EGP for one unit of the currency; needed when it is not EGP. */
  exchangeRate?: number;
  lines: DocumentLine[];
  /** The tax authority's ID of the invoice that a credit note corrects. */
  references?: string[];
}) {
  const { issuer, receiver, currency } = input;
  const rate = units(input.exchangeRate ?? 0, 5);
  if (currency !== "EGP" && rate <= BigInt(0))
    throw new Error("Enter the exchange rate to the Egyptian pound");
  const totals = {
    sales: BigInt(0),
    discount: BigInt(0),
    net: BigInt(0),
    tax: BigInt(0),
  };
  const taxTotals = new Map<string, bigint>();
  const invoiceLines = input.lines.map(line => {
    const tax = taxSubtypes[line.taxSubtype];
    const price = units(line.unitPrice, 2);
    const unit =
      currency === "EGP"
        ? price * BigInt(1000)
        : divide(price * rate, BigInt(100));
    const sales = unit * BigInt(line.quantity);
    const discount = divide(
      sales * units(line.discountPercent, 2),
      BigInt(10_000)
    );
    const net = sales - discount;
    const taxed = divide(net * units(line.taxRate, 2), BigInt(10_000));
    totals.sales += sales;
    totals.discount += discount;
    totals.net += net;
    totals.tax += taxed;
    taxTotals.set(tax.type, (taxTotals.get(tax.type) ?? BigInt(0)) + taxed);
    return {
      description: plain(line.productName),
      itemType: line.itemType,
      itemCode: plain(line.itemCode),
      unitType: line.unitType,
      quantity: line.quantity,
      internalCode: plain(line.productCode),
      salesTotal: amount(sales),
      total: amount(net + taxed),
      valueDifference: 0,
      totalTaxableFees: 0,
      netTotal: amount(net),
      itemsDiscount: 0,
      unitValue: {
        currencySold: currency,
        amountEGP: amount(unit),
        ...(currency === "EGP"
          ? {}
          : {
              amountSold: Number(line.unitPrice),
              currencyExchangeRate: amount(rate),
            }),
      },
      discount: {
        rate: Number(line.discountPercent),
        amount: amount(discount),
      },
      taxableItems: [
        {
          taxType: tax.type,
          amount: amount(taxed),
          subType: line.taxSubtype,
          rate: Number(line.taxRate),
        },
      ],
    };
  });
  const total = totals.net + totals.tax;
  if (
    receiver.receiverType === "P" &&
    !receiver.registrationId &&
    total >= BigInt(nationalIdThreshold) * scale
  )
    throw new Error("An invoice this large needs the customer's national ID");
  return {
    issuer: {
      address: {
        branchID: plain(issuer.branchCode),
        ...address(issuer, "EG"),
      },
      type: "B",
      id: issuer.registrationNumber,
      name: plain(issuer.legalName),
    },
    receiver: {
      address: address(receiver, receiver.country),
      type: receiver.receiverType,
      ...(receiver.registrationId ? { id: receiver.registrationId } : {}),
      name: plain(receiver.legalName),
    },
    documentType: input.type,
    documentTypeVersion: "1.0",
    dateTimeIssued: `${input.issuedAt.toISOString().slice(0, 19)}Z`,
    taxpayerActivityCode: issuer.activityCode,
    internalID: input.internalId,
    ...(input.references ? { references: input.references } : {}),
    invoiceLines,
    totalDiscountAmount: amount(totals.discount),
    totalSalesAmount: amount(totals.sales),
    netAmount: amount(totals.net),
    taxTotals: Array.from(taxTotals, ([taxType, value]) => ({
      taxType,
      amount: amount(value),
    })),
    totalAmount: amount(total),
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: 0,
  };
}

/**
 * The text that is signed: every name in capitals and every value, all in quotes and
 * without separators. A list's name comes once for the list and again before each item.
 */
export function canonicalText(value: unknown): string {
  if (Array.isArray(value)) throw new Error("A list needs a name");
  if (value === null || typeof value !== "object") return `"${value}"`;
  return Object.entries(value)
    .map(([key, item]) => {
      const name = `"${key.toUpperCase()}"`;
      return Array.isArray(item)
        ? name + item.map(entry => name + canonicalText(entry)).join("")
        : name + canonicalText(item);
    })
    .join("");
}
