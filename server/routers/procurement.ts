import { randomUUID } from "crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  inventorySites,
  inventoryStockLedger,
  procurementRequests,
  purchaseOrders,
  suppliers,
} from "../../drizzle/schema";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import { companyCurrency } from "../services/currency";
import { router, tenantRoleProcedure } from "../_core/trpc";

const staff = ["admin", "manager", "rep", "hr", "exec"] as const;
const operators = ["admin", "manager", "hr"] as const;
const orderReaders = [...operators, "accountant"] as const;
const stockManagers = ["admin", "manager"] as const;
const id = z.string().uuid();
const quantity = z.number().int().positive().max(1_000_000);
const reason = z.string().trim().min(3).max(2000);

const evidence = (
  scope: TenantScope,
  entityType: string,
  entityId: string,
  eventType: string,
  operation: "create" | "status_change",
  newValue: unknown,
  why: string
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType,
    entityId,
    eventType,
    operation,
    oldValue: null,
    newValue,
    reason: why,
  });

async function requestForTenant(
  tx: Transaction,
  tenantId: string,
  requestId: string
) {
  const [row] = await tx
    .select()
    .from(procurementRequests)
    .where(
      and(
        eq(procurementRequests.tenantId, tenantId),
        eq(procurementRequests.id, requestId)
      )
    )
    .limit(1);
  if (!row)
    throw new Error("Procurement request was not found in the active tenant");
  return row;
}

/** The supplier with this name; ordering from a new one creates its record. */
async function supplierByName(
  tx: Transaction,
  scope: TenantScope,
  name: string
) {
  const [known] = await tx
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.tenantId, scope.tenantId), eq(suppliers.name, name)))
    .limit(1);
  if (known?.status === "archived")
    throw new Error("This supplier is archived. Open its record first.");
  if (known) return known;
  const supplier = { id: randomUUID(), name };
  await tx.insert(suppliers).values({
    ...supplier,
    tenantId: scope.tenantId,
    createdBy: scope.userId,
  });
  return supplier;
}

export const procurementRouter = router({
  list: tenantRoleProcedure(staff).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await getDb();
    if (!db) return [];
    const seesAll = operators.some(role => role === scope.role);
    return db
      .select()
      .from(procurementRequests)
      .where(
        and(
          eq(procurementRequests.tenantId, scope.tenantId),
          seesAll ? undefined : eq(procurementRequests.createdBy, scope.userId)
        )
      )
      .orderBy(desc(procurementRequests.createdAt));
  }),
  submit: tenantRoleProcedure(staff)
    .input(
      z.object({
        productName: z.string().trim().min(2).max(255),
        sku: z.string().trim().max(128).optional(),
        requestedQuantity: quantity,
        neededBy: z.coerce.date().optional(),
        rationale: reason.optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      const requestId = randomUUID();
      await db.insert(procurementRequests).values({
        id: requestId,
        tenantId: scope.tenantId,
        ...input,
        sku: input.sku ?? null,
        neededBy: input.neededBy ?? null,
        rationale: input.rationale ?? null,
        createdBy: scope.userId,
      });
      await evidence(
        scope,
        "procurement_request",
        requestId,
        "procurement.submitted",
        "create",
        input,
        "Procurement request submitted"
      );
      return { id: requestId };
    }),
  review: tenantRoleProcedure(operators)
    .input(
      z.object({ id, status: z.enum(["approved", "rejected"]), note: reason })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await inCompanyLock(scope.tenantId, async tx => {
        const request = await requestForTenant(tx, scope.tenantId, input.id);
        if (request.status !== "submitted")
          throw new Error("Only submitted requests can be reviewed");
        await tx
          .update(procurementRequests)
          .set({
            status: input.status,
            reviewerUserId: scope.userId,
            reviewedAt: new Date(),
            reviewNote: input.note,
          })
          .where(eq(procurementRequests.id, request.id));
      });
      await evidence(
        scope,
        "procurement_request",
        input.id,
        `procurement.${input.status}`,
        "status_change",
        input,
        "Procurement request reviewed"
      );
      return { success: true };
    }),
  orders: tenantRoleProcedure(orderReaders).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await getDb();
    if (!db) return [];
    return db
      .select({
        id: purchaseOrders.id,
        productName: procurementRequests.productName,
        supplierName: purchaseOrders.supplierName,
        orderedQuantity: purchaseOrders.orderedQuantity,
        receivedQuantity: sql<string>`(
          SELECT COALESCE(SUM(${inventoryStockLedger.quantityDelta}), 0)
          FROM ${inventoryStockLedger}
          WHERE ${inventoryStockLedger.tenantId} = ${tenantId}
            AND ${inventoryStockLedger.referenceType} = 'purchase_order'
            AND ${inventoryStockLedger.referenceId} = ${purchaseOrders.id}
        )`.mapWith(Number),
        unitCost: purchaseOrders.unitCost,
        currency: purchaseOrders.currency,
        expectedDeliveryDate: purchaseOrders.expectedDeliveryDate,
        status: purchaseOrders.status,
      })
      .from(purchaseOrders)
      .innerJoin(
        procurementRequests,
        eq(purchaseOrders.requestId, procurementRequests.id)
      )
      .where(eq(purchaseOrders.tenantId, tenantId))
      .orderBy(desc(purchaseOrders.createdAt));
  }),
  createOrder: tenantRoleProcedure(operators)
    .input(
      z.object({
        requestId: id,
        supplierName: z.string().trim().min(2).max(255),
        orderedQuantity: quantity,
        unitCost: z.number().nonnegative(),
        expectedDeliveryDate: z.coerce.date().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const orderId = randomUUID();
      const currency = await companyCurrency(scope.tenantId);
      await inCompanyLock(scope.tenantId, async tx => {
        const request = await requestForTenant(
          tx,
          scope.tenantId,
          input.requestId
        );
        if (request.status !== "approved")
          throw new Error("Only approved requests can receive purchase orders");
        const supplier = await supplierByName(tx, scope, input.supplierName);
        await tx.insert(purchaseOrders).values({
          id: orderId,
          tenantId: scope.tenantId,
          ...input,
          supplierId: supplier.id,
          supplierName: supplier.name,
          currency,
          unitCost: String(input.unitCost),
          expectedDeliveryDate: input.expectedDeliveryDate ?? null,
          createdBy: scope.userId,
        });
        await tx
          .update(procurementRequests)
          .set({ status: "ordered" })
          .where(eq(procurementRequests.id, request.id));
      });
      await evidence(
        scope,
        "purchase_order",
        orderId,
        "procurement.order_issued",
        "create",
        { ...input, currency },
        "Approved procurement request converted to purchase order"
      );
      return { id: orderId };
    }),
  /** Adds what arrived to a warehouse; an order can arrive in several deliveries. */
  receive: tenantRoleProcedure(stockManagers)
    .input(
      z.object({
        orderId: id,
        siteId: id,
        quantity,
        lotNumber: z.string().trim().min(1).max(128),
        expiryDate: z.coerce.date(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const status = await inCompanyLock(scope.tenantId, async tx => {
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
              eq(purchaseOrders.id, input.orderId)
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
              eq(inventorySites.id, input.siteId),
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
              eq(inventoryStockLedger.referenceId, input.orderId)
            )
          );
        const received = Number(before.received) + input.quantity;
        if (received > order.orderedQuantity)
          throw new Error(
            "The quantity is more than what is left on the order"
          );
        await tx.insert(inventoryStockLedger).values({
          id: randomUUID(),
          tenantId: scope.tenantId,
          siteId: input.siteId,
          productName: order.productName,
          lotNumber: input.lotNumber,
          expiryDate: input.expiryDate,
          transactionType: "receipt",
          quantityDelta: String(input.quantity),
          referenceType: "purchase_order",
          referenceId: input.orderId,
          reason: "Purchase order received",
          occurredAt: new Date(),
          createdBy: scope.userId,
        });
        const next =
          received === order.orderedQuantity
            ? ("received" as const)
            : ("partially_received" as const);
        await tx
          .update(purchaseOrders)
          .set({ status: next })
          .where(eq(purchaseOrders.id, input.orderId));
        return next;
      });
      await evidence(
        scope,
        "purchase_order",
        input.orderId,
        "procurement.order_received",
        "status_change",
        { ...input, status },
        "Purchase order received into stock"
      );
      return { status };
    }),
});
