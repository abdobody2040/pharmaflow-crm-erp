/** Money is calculated in whole piastres/cents, because decimals lose precision as floats. */
export const toCents = (value: string | number) =>
  Math.round(Number(value) * 100);
export const fromCents = (cents: number) => (cents / 100).toFixed(2);

export function lineAmounts(line: {
  quantity: number;
  unitPrice: string | number;
  discountPercent: number;
  taxRate: string | number;
}) {
  const gross = toCents(line.unitPrice) * line.quantity;
  // Percentages have two decimals, so they are applied as whole hundredths of a percent.
  const net =
    gross - Math.round((gross * toCents(line.discountPercent)) / 10_000);
  const tax = Math.round((net * toCents(line.taxRate)) / 10_000);
  return { net, tax };
}

export type StockRow = {
  productName: string;
  lotNumber: string | null;
  expiryDate: Date | null;
  quantityDelta: string | number;
};

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Takes the lots that expire first, and never an expired lot. */
export function allocateStock(
  rows: StockRow[],
  productName: string,
  quantity: number,
  today: Date
) {
  const lots = new Map<
    string,
    { lotNumber: string | null; expiryDate: Date | null; available: number }
  >();
  for (const row of rows) {
    if (row.productName !== productName) continue;
    if (row.expiryDate && day(row.expiryDate) <= day(today)) continue;
    const key = `${row.lotNumber ?? ""}|${row.expiryDate ? day(row.expiryDate) : ""}`;
    const lot = lots.get(key) ?? {
      lotNumber: row.lotNumber,
      expiryDate: row.expiryDate,
      available: 0,
    };
    lot.available += toCents(row.quantityDelta);
    lots.set(key, lot);
  }
  const sorted = Array.from(lots.values())
    .filter(lot => lot.available > 0)
    .sort(
      (a, b) =>
        (a.expiryDate?.getTime() ?? Infinity) -
          (b.expiryDate?.getTime() ?? Infinity) || 0
    );
  let remaining = quantity * 100;
  const taken: {
    lotNumber: string | null;
    expiryDate: Date | null;
    quantity: number;
  }[] = [];
  for (const lot of sorted) {
    if (remaining === 0) break;
    const take = Math.min(lot.available, remaining);
    taken.push({
      lotNumber: lot.lotNumber,
      expiryDate: lot.expiryDate,
      quantity: take / 100,
    });
    remaining -= take;
  }
  return { taken, missing: remaining / 100 };
}

/**
 * The credit in cents for returning `quantity` more units of an invoiced line. It takes the
 * value of everything returned so far and subtracts what was already credited, so returning
 * a whole line in parts credits exactly its value.
 */
export function returnCredit(
  line: { quantity: number; netAmount: string; taxAmount: string },
  earlier: { quantity: number; net: number; tax: number },
  quantity: number
) {
  const worth = (amount: string) =>
    Math.round(
      (toCents(amount) * (earlier.quantity + quantity)) / line.quantity
    );
  return {
    net: worth(line.netAmount) - earlier.net,
    tax: worth(line.taxAmount) - earlier.tax,
  };
}
