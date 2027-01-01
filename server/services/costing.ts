import { randomUUID } from "crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  costChanges,
  inventoryStockLedger,
  procurementRequests,
  productCosts,
  purchaseOrders,
  salesReturns,
  stockValues,
  tenants,
} from "../../drizzle/schema";
import type { AccountKey } from "../../shared/accounting";
import type { Transaction } from "./companyLock";
import { fromCents, toCents } from "./sales";

/** Quantity in hundredths and value in cents. */
export type CostState = {
  quantity: number;
  value: number;
  unitCost: number | null;
};

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * Moves stock in or out and returns what the movement is worth. Goods that arrive with a
 * cost of their own change the average; everything else moves at the current average.
 */
export function moveStock(
  state: CostState,
  quantity: number,
  ownCost: number | null
): { state: CostState; value: number } {
  const average =
    state.quantity > 0 ? state.value / state.quantity : state.unitCost!;
  const left = state.quantity + quantity;
  const value =
    ownCost === null && left === 0
      ? // The last units take the remaining value, so no piastres stay behind.
        -state.value
      : Math.round(quantity * (ownCost ?? average));
  const total = state.value + value;
  return {
    value,
    state: {
      quantity: left,
      value: total,
      unitCost: round4(left > 0 && total >= 0 ? total / left : average),
    },
  };
}

type LedgerRow = typeof inventoryStockLedger.$inferSelect;

/** The account on the other side when stock moves. */
export function counterAccount(
  row: Pick<LedgerRow, "transactionType" | "referenceType">
): AccountKey {
  const reference = row.referenceType ?? "";
  if (reference === "sales_invoice" || reference === "sales_return")
    return "costOfSales";
  if (reference.startsWith("sample")) return "samples";
  if (row.transactionType.startsWith("transfer")) return "transit";
  if (row.transactionType === "receipt")
    return reference === "purchase_order" ? "notInvoiced" : "opening";
  return "stockLoss";
}

/** Long lists go to the database in parts. */
export const chunks = <T>(items: T[], size = 500) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  );

/** The first price each product was bought at, used for stock that has no cost of its own. */
async function firstPurchaseCosts(
  tx: Transaction,
  tenantId: string,
  currency: string
) {
  const rows = await tx
    .select({
      id: purchaseOrders.id,
      productName: procurementRequests.productName,
      unitCost: purchaseOrders.unitCost,
    })
    .from(purchaseOrders)
    .innerJoin(
      procurementRequests,
      eq(purchaseOrders.requestId, procurementRequests.id)
    )
    .where(
      and(
        eq(purchaseOrders.tenantId, tenantId),
        eq(purchaseOrders.currency, currency)
      )
    )
    .orderBy(purchaseOrders.createdAt);
  const byOrder = new Map(rows.map(row => [row.id, Number(row.unitCost)]));
  const byProduct = new Map<string, number>();
  for (const row of rows)
    if (!byProduct.has(row.productName))
      byProduct.set(row.productName, Number(row.unitCost));
  return { byOrder, byProduct };
}

/** What each unit cost when the invoice took it out, so a return brings back the same. */
async function invoiceUnitCosts(
  tx: Transaction,
  tenantId: string,
  invoiceIds: string[]
) {
  const costs = new Map<string, number>();
  for (const ids of chunks(invoiceIds)) {
    const rows = await tx
      .select({
        invoiceId: inventoryStockLedger.referenceId,
        productName: inventoryStockLedger.productName,
        quantity: sql<string>`SUM(${inventoryStockLedger.quantityDelta})`,
        value: sql<string>`SUM(${stockValues.value})`,
      })
      .from(inventoryStockLedger)
      .innerJoin(
        stockValues,
        eq(stockValues.ledgerEntryId, inventoryStockLedger.id)
      )
      .where(
        and(
          eq(inventoryStockLedger.tenantId, tenantId),
          eq(inventoryStockLedger.referenceType, "sales_invoice"),
          eq(inventoryStockLedger.transactionType, "issue"),
          inArray(inventoryStockLedger.referenceId, ids)
        )
      )
      .groupBy(
        inventoryStockLedger.referenceId,
        inventoryStockLedger.productName
      );
    for (const row of rows)
      if (Number(row.quantity))
        costs.set(
          `${row.invoiceId}|${row.productName}`,
          Number(row.value) / Number(row.quantity)
        );
  }
  return costs;
}

/**
 * Values the stock ledger rows that have no value yet, in the order they were saved. A
 * product with no known cost waits, with everything after it, until someone sets one.
 * Must run inside the company lock.
 */
export async function valueStock(tx: Transaction, tenantId: string) {
  const pending = await tx
    .select({ row: inventoryStockLedger })
    .from(inventoryStockLedger)
    .leftJoin(
      stockValues,
      eq(stockValues.ledgerEntryId, inventoryStockLedger.id)
    )
    .where(
      and(
        eq(inventoryStockLedger.tenantId, tenantId),
        sql`${stockValues.ledgerEntryId} IS NULL`
      )
    )
    // In the same second goods arrive before they leave.
    .orderBy(
      inventoryStockLedger.createdAt,
      sql`${inventoryStockLedger.quantityDelta} DESC`,
      inventoryStockLedger.id
    );
  if (!pending.length) return { waiting: [] as string[] };

  const [{ currency }] = await tx
    .select({ currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const saved = await tx
    .select()
    .from(productCosts)
    .where(eq(productCosts.tenantId, tenantId));
  const states = new Map(
    saved.map(row => [
      row.productName,
      {
        id: row.id,
        changed: false,
        state: {
          quantity: toCents(row.quantity),
          value: toCents(row.value),
          unitCost: row.unitCost === null ? null : Number(row.unitCost),
        } as CostState,
      },
    ])
  );
  const purchases = await firstPurchaseCosts(tx, tenantId, currency);
  const returns = await tx
    .select({ id: salesReturns.id, invoiceId: salesReturns.invoiceId })
    .from(salesReturns)
    .where(eq(salesReturns.tenantId, tenantId));
  const invoiceOfReturn = new Map(returns.map(row => [row.id, row.invoiceId]));
  const invoiceOf = (row: LedgerRow) =>
    row.transactionType !== "return" || !row.referenceId
      ? undefined
      : row.referenceType === "sales_invoice"
        ? row.referenceId
        : row.referenceType === "sales_return"
          ? invoiceOfReturn.get(row.referenceId)
          : undefined;
  const invoiceCosts = await invoiceUnitCosts(
    tx,
    tenantId,
    Array.from(new Set(pending.flatMap(({ row }) => invoiceOf(row) ?? [])))
  );

  const waiting = new Set<string>();
  const values: (typeof stockValues.$inferInsert)[] = [];
  const justIssued = new Map<string, { quantity: number; value: number }>();
  for (const { row } of pending) {
    if (waiting.has(row.productName)) continue;
    const entry = states.get(row.productName) ?? {
      id: randomUUID(),
      changed: true,
      state: { quantity: 0, value: 0, unitCost: null } as CostState,
    };
    const invoiceId = invoiceOf(row);
    const key = `${invoiceId ?? row.referenceId}|${row.productName}`;
    const issued = justIssued.get(key);
    const ownCost =
      row.transactionType === "receipt" &&
      row.referenceType === "purchase_order"
        ? (purchases.byOrder.get(row.referenceId ?? "") ?? null)
        : invoiceId
          ? issued
            ? issued.value / issued.quantity
            : (invoiceCosts.get(key) ?? null)
          : null;
    const state = {
      ...entry.state,
      unitCost:
        entry.state.unitCost ??
        purchases.byProduct.get(row.productName) ??
        ownCost,
    };
    if (state.unitCost === null) {
      waiting.add(row.productName);
      continue;
    }
    const quantity = toCents(row.quantityDelta);
    const moved = moveStock(state, quantity, ownCost);
    states.set(row.productName, {
      id: entry.id,
      changed: true,
      state: moved.state,
    });
    if (
      row.referenceType === "sales_invoice" &&
      row.transactionType === "issue"
    )
      justIssued.set(key, {
        quantity: (issued?.quantity ?? 0) + quantity,
        value: (issued?.value ?? 0) + moved.value,
      });
    values.push({
      ledgerEntryId: row.id,
      tenantId,
      value: fromCents(moved.value),
      counterAccount: counterAccount(row),
    });
  }
  for (const part of chunks(values)) await tx.insert(stockValues).values(part);
  const known = new Set(saved.map(row => row.productName));
  for (const [productName, { id, changed, state }] of Array.from(states)) {
    if (!changed) continue;
    const amounts = {
      quantity: fromCents(state.quantity),
      value: fromCents(state.value),
      unitCost: state.unitCost!.toFixed(4),
    };
    if (known.has(productName))
      await tx.update(productCosts).set(amounts).where(eq(productCosts.id, id));
    else
      await tx
        .insert(productCosts)
        .values({ id, tenantId, productName, ...amounts });
  }
  return { waiting: Array.from(waiting) };
}

/** Sets the first cost of a product, or corrects the value of what is in stock. */
export async function setUnitCost(
  tx: Transaction,
  tenantId: string,
  userId: number,
  productName: string,
  unitCost: number
) {
  await valueStock(tx, tenantId);
  const [saved] = await tx
    .select()
    .from(productCosts)
    .where(
      and(
        eq(productCosts.tenantId, tenantId),
        eq(productCosts.productName, productName),
        sql`BINARY ${productCosts.productName} = ${productName}`
      )
    )
    .limit(1);
  const value = saved ? Math.round(toCents(saved.quantity) * unitCost) : 0;
  const difference = value - (saved ? toCents(saved.value) : 0);
  const next = { unitCost: unitCost.toFixed(4), value: fromCents(value) };
  if (saved)
    await tx
      .update(productCosts)
      .set(next)
      .where(eq(productCosts.id, saved.id));
  else await tx.insert(productCosts).values({ tenantId, productName, ...next });
  const id = randomUUID();
  await tx.insert(costChanges).values({
    id,
    tenantId,
    productName,
    unitCost: next.unitCost,
    difference: fromCents(difference),
    createdBy: userId,
  });
  return { id, difference: fromCents(difference) };
}
