import { describe, expect, it } from "vitest";
import { whatsappNumber } from "../client/src/lib/whatsapp";
import {
  checkCredit,
  limitInOtherCurrency,
  overLimit,
} from "./services/credit";
import { bonusUnits, chooseOffer } from "./services/pricing";
import { ageDebt } from "./services/receivables";
import { lotKey, stockBalances } from "./services/stock";

const invoice = (cents: number, dueDate: string) => ({
  id: "i",
  invoiceNumber: 1,
  accountId: "a",
  currency: "EGP" as const,
  cents,
  dueDate,
});

describe("debt and credit limits", () => {
  it("puts each debt in the bucket of how late it is and keeps credit apart", () => {
    expect(
      ageDebt(
        [
          invoice(100, "2026-06-15"),
          invoice(200, "2026-06-14"),
          invoice(300, "2026-05-15"),
          invoice(400, "2026-04-15"),
          invoice(500, "2026-03-16"),
          invoice(-50, "2026-01-01"),
        ],
        "2026-06-15"
      )
    ).toEqual({
      owed: 1500,
      late: 1400,
      credit: 50,
      count: 5,
      buckets: [100, 200, 300, 400, 500],
    });
  });

  it("allows an order up to the limit and nothing above it", () => {
    const terms = { creditLimit: "100.00", creditCurrency: "EGP" as const };
    const debt = [invoice(6000, "2026-01-01"), invoice(-1000, "2026-01-01")];
    const order = (total: string) => ({ total, currency: "EGP" });
    expect(checkCredit(terms, debt, order("50.00"))).toBeNull();
    expect(checkCredit(terms, debt, order("50.01"))).toBe(overLimit);
    expect(
      checkCredit({ ...terms, creditLimit: null }, debt, order("9999"))
    ).toBeNull();
    expect(checkCredit({ ...terms, creditLimit: "0.00" }, [], order("1"))).toBe(
      overLimit
    );
    expect(
      checkCredit({ ...terms, creditCurrency: "USD" }, [], order("1"))
    ).toBe(limitInOtherCurrency);
  });

  it("opens WhatsApp only for a number that is certain", () => {
    expect(whatsappNumber("010 1234 5678")).toBe("201012345678");
    expect(whatsappNumber("+20 101 234 5678")).toBe("201012345678");
    expect(whatsappNumber("00966 50 123 4567")).toBe("966501234567");
    expect(whatsappNumber("0223456789")).toBeNull();
    expect(whatsappNumber("23456789")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });
});

describe("bonus offers", () => {
  it("gives free units for whole groups only", () => {
    const offer = { buyQuantity: 10, freeQuantity: 2 };
    expect([9, 10, 25].map(units => bonusUnits(offer, units))).toEqual([
      0, 2, 4,
    ]);
    expect(bonusUnits(null, 100)).toBe(0);
  });

  it("prefers the offer of the customer's own list, then the newest", () => {
    const offer = (
      priceListId: string | null,
      buyQuantity: number,
      day: number
    ) => ({
      priceListId,
      buyQuantity,
      freeQuantity: 1,
      createdAt: new Date(2026, 0, day),
    });
    const offers = [
      offer(null, 10, 1),
      offer(null, 20, 2),
      offer("list", 5, 1),
    ];
    expect(chooseOffer([...offers], "list")?.buyQuantity).toBe(5);
    expect(chooseOffer([...offers], "other")?.buyQuantity).toBe(20);
    expect(chooseOffer([...offers], null)?.buyQuantity).toBe(20);
    expect(chooseOffer([], null)).toBeNull();
  });
});

describe("stock by batch", () => {
  it("adds up each batch and expiry date separately and drops empty ones", () => {
    const row = (lotNumber: string | null, quantityDelta: string) => ({
      siteId: "s",
      productName: "Cardio",
      lotNumber,
      expiryDate: null,
      quantityDelta,
    });
    expect(
      stockBalances([
        row("A", "10"),
        row("a", "-0.5"),
        row("B", "3"),
        row("B", "-3"),
        row(null, "1"),
      ])
    ).toMatchObject([
      { lotNumber: "A", quantity: 9.5 },
      { lotNumber: null, quantity: 1 },
    ]);
    expect(lotKey(row("A", "1"))).not.toBe(lotKey(row(null, "1")));
  });
});
