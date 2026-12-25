import { describe, expect, it } from "vitest";
import {
  allocateStock,
  fromCents,
  lineAmounts,
  returnCredit,
} from "./services/sales";

const today = new Date("2026-06-15T10:00:00Z");
const row = (
  lotNumber: string,
  expiry: string | null,
  quantityDelta: string
) => ({
  productName: "Cardio",
  lotNumber,
  expiryDate: expiry ? new Date(expiry) : null,
  quantityDelta,
});

describe("sales calculations", () => {
  it("applies the discount before tax and rounds each line to two decimals", () => {
    const { net, tax } = lineAmounts({
      quantity: 3,
      unitPrice: "100.50",
      discountPercent: 10,
      taxRate: "14.00",
    });
    expect([fromCents(net), fromCents(tax)]).toEqual(["271.35", "37.99"]);
  });

  it("takes the earliest expiry first and never an expired lot", () => {
    const stock = [
      row("LATE", "2027-12-31", "10"),
      row("SOON", "2026-09-30", "4"),
      row("SOON", "2026-09-30", "-1"),
      row("EXPIRED", "2026-06-15", "50"),
      row("NO-EXPIRY", null, "5"),
    ];
    expect(allocateStock(stock, "Cardio", 5, today)).toMatchObject({
      missing: 0,
      taken: [
        { lotNumber: "SOON", quantity: 3 },
        { lotNumber: "LATE", quantity: 2 },
      ],
    });
    expect(allocateStock(stock, "Cardio", 20, today).missing).toBe(2);
    expect(allocateStock(stock, "Other", 1, today).missing).toBe(1);
  });

  it("credits exactly the line's value when it is returned one unit at a time", () => {
    const line = { quantity: 3, netAmount: "100.00", taxAmount: "14.00" };
    const soFar = { quantity: 0, net: 0, tax: 0 };
    const nets = [1, 2, 3].map(() => {
      const credit = returnCredit(line, soFar, 1);
      soFar.quantity += 1;
      soFar.net += credit.net;
      soFar.tax += credit.tax;
      return credit.net;
    });
    expect(nets).toEqual([3333, 3334, 3333]);
    expect(soFar).toEqual({ quantity: 3, net: 10000, tax: 1400 });
  });
});
