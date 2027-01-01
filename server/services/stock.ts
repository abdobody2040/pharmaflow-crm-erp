import { and, eq, sql } from "drizzle-orm";
import { inventoryStockLedger } from "../../drizzle/schema";
import type { Reader } from "./records";

type Lot = {
  productName: string;
  lotNumber: string | null;
  expiryDate: Date | null;
};

/** The same product with another batch or expiry date is counted separately. */
export const lotKey = (lot: Lot) =>
  JSON.stringify([
    // MySQL compares names without regard to case.
    lot.productName.toLowerCase(),
    lot.lotNumber?.toLowerCase() ?? "",
    lot.expiryDate?.toISOString().slice(0, 10) ?? "",
  ]);

/** What is in stock for each site, product, batch and expiry date, without empty rows. */
export function stockBalances<
  T extends Lot & { siteId: string; quantityDelta: string | number },
>(rows: T[]) {
  const lots = new Map<string, Lot & { siteId: string; quantity: number }>();
  for (const { quantityDelta, ...row } of rows) {
    const key = `${row.siteId}${lotKey(row)}`;
    const lot = lots.get(key) ?? { ...row, quantity: 0 };
    lot.quantity =
      Math.round((lot.quantity + Number(quantityDelta)) * 100) / 100;
    lots.set(key, lot);
  }
  return Array.from(lots.values()).filter(lot => lot.quantity !== 0);
}

/** The sum of all movements of each batch, for `stockBalances`. */
export const ledgerOf = (db: Reader, tenantId: string, siteId?: string) =>
  db
    .select({
      siteId: inventoryStockLedger.siteId,
      productName: inventoryStockLedger.productName,
      lotNumber: inventoryStockLedger.lotNumber,
      expiryDate: inventoryStockLedger.expiryDate,
      quantityDelta: sql<string>`SUM(${inventoryStockLedger.quantityDelta})`,
    })
    .from(inventoryStockLedger)
    .where(
      and(
        eq(inventoryStockLedger.tenantId, tenantId),
        siteId ? eq(inventoryStockLedger.siteId, siteId) : undefined
      )
    )
    .groupBy(
      inventoryStockLedger.siteId,
      inventoryStockLedger.productName,
      inventoryStockLedger.lotNumber,
      inventoryStockLedger.expiryDate
    );
