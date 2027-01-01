import { randomUUID } from "crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  inventorySites,
  inventoryStockLedger,
  procurementRequests,
  purchaseOrders,
} from "../../drizzle/schema";
import type { TenantScope } from "../security/access";
import type { Transaction } from "./companyLock";

/** Adds what arrived to a warehouse; an order can arrive in several deliveries. */
export async function receivePurchase(
  tx: Transaction,
  scope: TenantScope,
  orderId: string,
  siteId: string,
  lots: { quantity: number; lotNumber: string; expiryDate: Date }[]
) {
  const [order] = await tx
    .select({
      status: purchaseOrders.status,
      orderedQuantity: purchaseOrders.orderedQuantity,
      productName: procurementRequests.productName,
    })
    .from(purchaseOrders)
    .innerJoin(
      procurementRequests,
      eq(purchaseOrders.requestId, procurementRequests.id)
    )
    .where(
      and(
        eq(purchaseOrders.tenantId, scope.tenantId),
        eq(purchaseOrders.id, orderId)
      )
    )
    .limit(1);
  if (!order || !["issued", "partially_received"].includes(order.status))
    throw new Error("This purchase order cannot be received");
  const [site] = await tx
    .select({ id: inventorySites.id })
    .from(inventorySites)
    .where(
      and(
        eq(inventorySites.tenantId, scope.tenantId),
        eq(inventorySites.id, siteId),
        eq(inventorySites.status, "active")
      )
    )
    .limit(1);
  if (!site) throw new Error("Choose an active warehouse");
  const [before] = await tx
    .select({
      received: sql<string>`COALESCE(SUM(${inventoryStockLedger.quantityDelta}), 0)`,
    })
    .from(inventoryStockLedger)
    .where(
      and(
        eq(inventoryStockLedger.tenantId, scope.tenantId),
        eq(inventoryStockLedger.referenceType, "purchase_order"),
        eq(inventoryStockLedger.referenceId, orderId)
      )
    );
  const received = lots.reduce(
    (total, lot) => total + lot.quantity,
    Number(before.received)
  );
  if (received > order.orderedQuantity)
    throw new Error("The quantity is more than what is left on the order");
  await tx.insert(inventoryStockLedger).values(
    lots.map(lot => ({
      id: randomUUID(),
      tenantId: scope.tenantId,
      siteId,
      productName: order.productName,
      lotNumber: lot.lotNumber,
      expiryDate: lot.expiryDate,
      transactionType: "receipt" as const,
      quantityDelta: String(lot.quantity),
      referenceType: "purchase_order",
      referenceId: orderId,
      reason: "Purchase order received",
      occurredAt: new Date(),
      createdBy: scope.userId,
    }))
  );
  const status =
    received === order.orderedQuantity
      ? ("received" as const)
      : ("partially_received" as const);
  await tx
    .update(purchaseOrders)
    .set({ status })
    .where(eq(purchaseOrders.id, orderId));
  return { status, productName: order.productName };
}
