import { describe, expect, it } from "vitest";
import {
  guessColumns,
  readAmount,
  readCsv,
  readDate,
  readStatement,
} from "../shared/bankStatement";
import { matchStatement } from "./services/bankMatching";
import { counterAccount, moveStock, type CostState } from "./services/costing";

describe("product cost", () => {
  const empty: CostState = { quantity: 0, value: 0, unitCost: null };

  it("averages what goods were bought for, and keeps the last cost when empty", () => {
    const first = moveStock(empty, 1000, 40).state;
    const second = moveStock(first, 1000, 60).state;
    expect(second).toEqual({ quantity: 2000, value: 100_000, unitCost: 50 });
    const sold = moveStock(second, -500, null);
    expect(sold.value).toBe(-25_000);
    const none = moveStock(sold.state, -1500, null).state;
    expect(none).toEqual({ quantity: 0, value: 0, unitCost: 50 });
  });

  it("leaves no piastres behind when the last units go", () => {
    let state = moveStock(empty, 300, 10 / 3).state;
    let out = 0;
    for (let unit = 0; unit < 3; unit++) {
      const moved = moveStock(state, -100, null);
      state = moved.state;
      out += moved.value;
    }
    expect(out).toBe(-1000);
    expect(state.value).toBe(0);
  });

  it("knows what each stock movement was for", () => {
    const account = (transactionType: string, referenceType: string | null) =>
      counterAccount({ transactionType, referenceType } as never);
    expect(account("issue", "sales_invoice")).toBe("costOfSales");
    expect(account("return", "sales_return")).toBe("costOfSales");
    expect(account("issue", "sample_transaction")).toBe("samples");
    expect(account("receipt", "purchase_order")).toBe("notInvoiced");
    expect(account("receipt", null)).toBe("opening");
    expect(account("transfer_out", null)).toBe("transit");
    expect(account("adjustment", "stock_count")).toBe("stockLoss");
  });
});

describe("bank statement files", () => {
  it("reads the dates and amounts banks write", () => {
    for (const text of ["2026-12-31", "31/12/2026", "31-12-26", "31 Dec 2026"])
      expect(readDate(text)).toBe("2026-12-31");
    expect(readDate("٣١/١٢/٢٠٢٦")).toBe("2026-12-31");
    expect(readDate("31/02/2026")).toBeNull();
    expect(readDate("Total")).toBeNull();
    expect(readAmount("1,234.50")).toBe(1234.5);
    expect(readAmount("(1,234.50)")).toBe(-1234.5);
    expect(readAmount("1234.50-")).toBe(-1234.5);
    expect(readAmount("١٬٢٣٤٫٥٠ ج.م")).toBe(1234.5);
    expect(readAmount("")).toBe(0);
    expect(readAmount("n/a")).toBeNull();
  });

  it("finds the columns of an Arabic statement under its heading", () => {
    const rows = readCsv(
      "كشف حساب\nالتاريخ;البيان;مدين;دائن;الرصيد\n" +
        '05/01/2026;"إيداع; فرع المعادي";;500.00;500.00\n' +
        "06/01/2026;عمولة;5.00;;495.00\nالإجمالي;;5.00;500.00;\n"
    );
    const guess = guessColumns(rows)!;
    expect(guess.headerRow).toBe(1);
    expect(guess.columns).toMatchObject({ date: 0, moneyIn: 3, moneyOut: 2 });
    const read = readStatement(rows, guess.headerRow, guess.columns);
    expect(read.skipped).toBe(1);
    expect(read.lines.map(line => [line.date, line.amount])).toEqual([
      ["2026-01-05", 500],
      ["2026-01-06", -5],
    ]);
  });
});

describe("matching the bank with the books", () => {
  const line = (id: string, date: string, amount: number, text = "") => ({
    id,
    date,
    amount,
    text,
  });

  it("goes by the cheque number first, then by the nearest day", () => {
    expect(
      matchStatement(
        [
          line("s1", "2026-01-20", 500, "CHQ 7002"),
          line("s2", "2026-01-06", 500),
        ],
        [
          line("b1", "2026-01-05", 500, "CH-7001"),
          line("b2", "2026-01-07", 500, "CH-7002"),
        ]
      )
    ).toEqual([
      { statementLineId: "s1", journalLineId: "b2" },
      { statementLineId: "s2", journalLineId: "b1" },
    ]);
  });

  it("leaves a doubtful or distant pair for a person", () => {
    expect(
      matchStatement(
        [line("s1", "2026-01-06", 500), line("s2", "2026-01-06", 70)],
        [
          line("b1", "2026-01-05", 500),
          line("b2", "2026-01-07", 500),
          line("b3", "2026-02-07", 70),
          line("b4", "2026-01-06", 71),
        ]
      )
    ).toEqual([]);
  });
});
