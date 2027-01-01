import { describe, expect, it } from "vitest";
import {
  guessColumns,
  nameKey,
  plainName,
  readNumber,
  readSalesRows,
} from "../shared/distributorSales";

const sheet = [
  ["تقرير مبيعات شهر ديسمبر", "", "", "", ""],
  [],
  ["كود العميل", "اسم العميل", "اسم الصنف", "الكمية", "بونص", "المنطقة"],
  ["10", "صيدلية النور", "Cardio 10mg", "1,200", "20", "الدقي"],
  ["10", "صيدليه النور", "cardio  10MG", "(200)", "", "الدقى"],
  ["11", "صيدلية الأمل", "Cardio 10mg", "٥٠", "", "الدقي"],
  ["", "", "إجمالي الصنف", "1050", "20", ""],
  ["", "", "", "1050", "", ""],
];

describe("distributor files", () => {
  it("finds the titles under a heading, in Arabic or English", () => {
    const { titleRow, columns } = guessColumns(sheet);
    expect(titleRow).toBe(2);
    expect(columns).toMatchObject({
      customerCode: 0,
      customerName: 1,
      productName: 2,
      quantity: 3,
      freeQuantity: 4,
      area: 5,
      value: -1,
      productCode: -1,
    });
    expect(
      guessColumns([["Item Name", "QTY", "Pharmacy"]]).columns
    ).toMatchObject({ productName: 0, quantity: 1, customerName: 2 });
  });

  it("adds up the same customer and product, and leaves out totals", () => {
    const { titleRow, columns } = guessColumns(sheet);
    const { rows, problems, skipped } = readSalesRows(sheet, titleRow, columns);
    expect(problems).toEqual([]);
    expect(skipped).toBe(2);
    expect(rows).toEqual([
      {
        product: { code: null, name: "Cardio 10mg" },
        customer: { code: "10", name: "صيدلية النور" },
        area: "الدقي",
        quantity: 1000,
        freeQuantity: 20,
        value: null,
      },
      expect.objectContaining({ quantity: 50, freeQuantity: 0 }),
    ]);
  });

  it("names the rows of the file whose numbers cannot be read", () => {
    const { columns } = guessColumns(sheet);
    const broken = [...sheet, ["12", "X", "Cardio 10mg", "n/a", "", ""]];
    expect(readSalesRows(broken, 2, columns).problems).toEqual([9]);
  });

  it("reads numbers the ways distributors write them", () => {
    for (const [text, value] of [
      ["1,234.50", 1234.5],
      ["١٬٢٣٤٫٥", 1234.5],
      ["(5)", -5],
      ["5-", -5],
      ["-5", -5],
      ["12 units", null],
      ["", null],
      ["1-2", null],
    ] as const)
      expect(readNumber(text), text).toBe(value);
  });

  it("treats spelling variants as one name, and a code as surer than a name", () => {
    expect(plainName("صيدليّة  الأمـل")).toBe(plainName("صيدليه الامل"));
    expect(nameKey({ code: "A1", name: "x" })).toBe(
      nameKey({ code: " a1", name: "y" })
    );
    expect(nameKey({ code: null, name: "a1" })).not.toBe(
      nameKey({ code: "a1", name: "a1" })
    );
  });
});
