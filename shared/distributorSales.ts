import { z } from "zod";

/** The columns a distributor's file can have. Every distributor names them differently. */
export const sheetFields = {
  productName: {
    label: "Product name",
    titles: [
      "product",
      "product name",
      "item",
      "item name",
      "الصنف",
      "اسم الصنف",
      "المنتج",
      "اسم المنتج",
      "البيان",
    ],
  },
  productCode: {
    label: "Product code",
    titles: [
      "product code",
      "item code",
      "sku",
      "كود الصنف",
      "كود المنتج",
      "رقم الصنف",
    ],
  },
  quantity: {
    label: "Units sold",
    titles: [
      "quantity",
      "qty",
      "units",
      "sales units",
      "net units",
      "الكمية",
      "الكميه",
      "كمية البيع",
      "صافي الكمية",
      "المبيعات",
      "عدد",
    ],
  },
  freeQuantity: {
    label: "Free units",
    titles: [
      "bonus",
      "free",
      "foc",
      "free units",
      "bonus units",
      "بونص",
      "البونص",
      "مجاني",
      "كمية مجانية",
    ],
  },
  value: {
    label: "Sales value",
    titles: [
      "value",
      "amount",
      "net value",
      "sales value",
      "total",
      "القيمة",
      "قيمة المبيعات",
      "صافي القيمة",
      "الإجمالي",
    ],
  },
  customerName: {
    label: "Customer name",
    titles: [
      "customer",
      "customer name",
      "client",
      "pharmacy",
      "pharmacy name",
      "العميل",
      "اسم العميل",
      "الصيدلية",
      "اسم الصيدلية",
    ],
  },
  customerCode: {
    label: "Customer code",
    titles: ["customer code", "client code", "كود العميل", "رقم العميل"],
  },
  area: {
    label: "Area",
    titles: [
      "area",
      "brick",
      "territory",
      "region",
      "governorate",
      "المنطقة",
      "البريك",
      "المحافظة",
    ],
  },
} as const;
export type SheetField = keyof typeof sheetFields;
export const sheetFieldNames = Object.keys(sheetFields) as SheetField[];
/** The position of each column in the sheet, or -1 when the file does not have it. */
export type ColumnChoice = Record<SheetField, number>;

export const maxSheetRows = 100_000;
export const maxUploadRows = 60_000;

/** The same name written with other spaces, letter forms or capitals. */
export const plainName = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

/** A distributor's own code tells names apart better than how they were typed. */
export const nameKey = (item: { code: string | null; name: string }) =>
  item.code ? `code:${plainName(item.code)}` : `name:${plainName(item.name)}`;

/** Reads 1,234.50 and ١٢٣٤ and (5) for minus five. Null when it is not a number. */
export function readNumber(text: string): number | null {
  const western = text
    .normalize("NFKC")
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/٫/g, ".")
    .replace(/[,٬\s\u200e\u200f]/g, "");
  const negative = /^\(.*\)$/.test(western) || /^[^-]+-$/.test(western);
  const digits = western.replace(/^\((.*)\)$/, "$1").replace(/-$/, "");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(digits)) return null;
  const value = Math.round(Number(digits) * 100) / 100;
  return negative ? -Math.abs(value) : value;
}

/** Finds the row with the titles and which column holds what. */
export function guessColumns(sheet: string[][]): {
  titleRow: number;
  columns: ColumnChoice;
} {
  let best = { titleRow: 0, columns: {} as ColumnChoice, found: -1 };
  sheet.slice(0, 20).forEach((cells, titleRow) => {
    const titles = cells.map(plainName);
    const columns = Object.fromEntries(
      sheetFieldNames.map(field => [
        field,
        titles.findIndex(title =>
          sheetFields[field].titles.some(name => plainName(name) === title)
        ),
      ])
    ) as ColumnChoice;
    const found = Object.values(columns).filter(column => column >= 0).length;
    if (found > best.found) best = { titleRow, columns, found };
  });
  return { titleRow: best.titleRow, columns: best.columns };
}

const code = z.string().max(64).nullable();
const name = z.string().min(1).max(255);
const quantity = z.number().min(-99_999_999).max(99_999_999).multipleOf(0.01);
export const salesRowSchema = z.object({
  product: z.object({ code, name }),
  customer: z.object({ code, name }).nullable(),
  area: z.string().min(1).max(255).nullable(),
  quantity,
  freeQuantity: quantity,
  value: quantity.nullable(),
});
export type SalesRow = z.infer<typeof salesRowSchema>;

const isTotal = (text: string) =>
  /^(grand |sub ?)?totals?\b|^(ال)?(اجمالي|مجموع)/.test(plainName(text));

/**
 * Turns the sheet into one line for each product and customer. Lines without a product and
 * total lines are left out, because the distributor's totals would be counted twice.
 */
export function readSalesRows(
  sheet: string[][],
  titleRow: number,
  columns: ColumnChoice
) {
  const lines = new Map<string, SalesRow>();
  const problems: number[] = [];
  let skipped = 0;
  const add = (a: number, b: number) => Math.round((a + b) * 100) / 100;
  sheet.slice(titleRow + 1).forEach((cells, index) => {
    if (cells.every(cell => !cell.trim())) return;
    const cell = (field: SheetField, max: number) =>
      (columns[field] < 0 ? "" : (cells[columns[field]] ?? ""))
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, max) || null;
    const product = {
      code: cell("productCode", 64),
      name: cell("productName", 255) ?? cell("productCode", 64) ?? "",
    };
    const customerCode = cell("customerCode", 64);
    const customerName = cell("customerName", 255) ?? customerCode;
    if (!product.name || isTotal(product.name) || isTotal(customerName ?? "")) {
      skipped++;
      return;
    }
    const number = (field: SheetField) => {
      const text = cell(field, 64);
      return text === null ? 0 : readNumber(text);
    };
    const sold = number("quantity");
    const free = number("freeQuantity");
    const value = number("value");
    if (sold === null || free === null || value === null) {
      problems.push(titleRow + index + 2);
      return;
    }
    const row: SalesRow = {
      product,
      customer: customerName
        ? { code: customerCode, name: customerName }
        : null,
      area: cell("area", 255),
      quantity: sold,
      freeQuantity: free,
      value: columns.value < 0 ? null : value,
    };
    const key = JSON.stringify([
      nameKey(product),
      row.customer && nameKey(row.customer),
      row.area && plainName(row.area),
    ]);
    const same = lines.get(key);
    if (same) {
      same.quantity = add(same.quantity, sold);
      same.freeQuantity = add(same.freeQuantity, free);
      if (same.value !== null) same.value = add(same.value, value);
    } else lines.set(key, row);
  });
  return { rows: Array.from(lines.values()), problems, skipped };
}

export const nameKinds = ["customer", "area", "product"] as const;
export type NameKind = (typeof nameKinds)[number];
