import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  inventoryStockLedger,
  productCosts,
  products,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  salesReturnLines,
  salesReturns,
  stockValues,
  users,
} from "../../drizzle/schema";
import { appendAuditEvent } from "../db";
import { resolveTenantScope } from "../security/access";
import { businessDay } from "../services/businessDay";
import { inCompanyLock } from "../services/companyLock";
import { setUnitCost, valueStock } from "../services/costing";
import { companyCurrency } from "../services/currency";
import { fromCents, toCents } from "../services/sales";
import { router, tenantRoleProcedure } from "../_core/trpc";

const readers = ["admin", "manager", "accountant", "exec"] as const;
const bookkeepers = ["admin", "accountant"] as const;
const day = z.string().date();

type Sums = {
  name: string;
  quantity: number;
  revenue: number;
  cost: number;
  /** Units sold or returned whose cost is not known yet. */
  uncosted: boolean;
};

export const costingRouter = router({
  /** What the stock of each product is worth, and products still waiting for a cost. */
  stock: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const currency = await companyCurrency(tenantId);
    return inCompanyLock(tenantId, async tx => {
      const { waiting } = await valueStock(tx, tenantId);
      const costs = await tx
        .select()
        .from(productCosts)
        .where(eq(productCosts.tenantId, tenantId))
        .orderBy(productCosts.productName);
      const prices = await tx
        .select({
          name: products.name,
          unitPrice: products.unitPrice,
          currency: products.currency,
          status: products.status,
        })
        .from(products)
        .where(eq(products.tenantId, tenantId));
      const uncounted = waiting.length
        ? await tx
            .select({
              name: inventoryStockLedger.productName,
              quantity: sql<string>`SUM(${inventoryStockLedger.quantityDelta})`,
            })
            .from(inventoryStockLedger)
            .where(
              and(
                eq(inventoryStockLedger.tenantId, tenantId),
                inArray(inventoryStockLedger.productName, waiting)
              )
            )
            .groupBy(inventoryStockLedger.productName)
        : [];
      const known = new Set(costs.map(row => row.productName));
      // A product on the price list can be given a cost before any of it arrives.
      const unknown = Array.from(
        new Set([
          ...waiting,
          ...prices
            .filter(row => row.status === "active" && !known.has(row.name))
            .map(row => row.name),
        ])
      ).sort();
      return {
        currency,
        waiting,
        rows: [
          ...costs,
          ...unknown.map(productName => ({
            productName,
            quantity:
              uncounted.find(row => row.name === productName)?.quantity ?? null,
            value: null,
            unitCost: null,
          })),
        ].map(row => ({
          productName: row.productName,
          quantity: row.quantity,
          value: row.value,
          unitCost: row.unitCost,
          unitPrice:
            prices.find(
              price =>
                price.name === row.productName && price.currency === currency
            )?.unitPrice ?? null,
        })),
        total: fromCents(
          costs.reduce((sum, row) => sum + toCents(row.value), 0)
        ),
      };
    });
  }),
  setCost: tenantRoleProcedure(bookkeepers)
    .input(
      z.object({
        productName: z.string().trim().min(1).max(255),
        unitCost: z.number().min(0).max(99_999_999).multipleOf(0.0001),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const change = await inCompanyLock(scope.tenantId, tx =>
        setUnitCost(
          tx,
          scope.tenantId,
          scope.userId,
          input.productName,
          input.unitCost
        )
      );
      await appendAuditEvent({
        tenantId: scope.tenantId,
        actorUserId: scope.userId,
        entityType: "product_cost",
        entityId: change.id,
        eventType: "product_cost.set",
        operation: "create",
        oldValue: null,
        newValue: { ...input, difference: change.difference },
        reason: "Product cost set by hand",
      });
      return change;
    }),

  /** Sales less returns, and what the goods cost, for each product, customer or seller. */
  margins: tenantRoleProcedure(readers)
    .input(
      z.object({
        from: day,
        to: day,
        by: z.enum(["product", "customer", "seller"]),
      })
    )
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const currency = await companyCurrency(tenantId);
      const inRange = (moment: Date) => {
        const date = businessDay(moment);
        return date >= input.from && date <= input.to;
      };
      return inCompanyLock(tenantId, async tx => {
        await valueStock(tx, tenantId);
        const invoices = await tx
          .select({
            id: salesInvoices.id,
            orderId: salesInvoices.orderId,
            createdAt: salesInvoices.createdAt,
            customerId: accounts.id,
            customer: accounts.name,
            sellerId: users.id,
            seller: users.name,
          })
          .from(salesInvoices)
          .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
          .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
          .innerJoin(users, eq(salesOrders.createdBy, users.id))
          .where(
            and(
              eq(salesInvoices.tenantId, tenantId),
              eq(salesInvoices.status, "issued"),
              eq(salesInvoices.currency, currency)
            )
          );
        const returns = (
          await tx
            .select({
              id: salesReturns.id,
              invoiceId: salesReturns.invoiceId,
              createdAt: salesReturns.createdAt,
            })
            .from(salesReturns)
            .where(
              and(
                eq(salesReturns.tenantId, tenantId),
                eq(salesReturns.status, "issued")
              )
            )
        ).filter(row => inRange(row.createdAt));
        const invoiceById = new Map(invoices.map(row => [row.id, row]));
        const sold = invoices.filter(row => inRange(row.createdAt));
        const invoiceByOrder = new Map(sold.map(row => [row.orderId, row]));
        const invoiceOfDocument = new Map([
          ...sold.map(row => [row.id, row] as const),
          ...returns.flatMap(row => {
            const invoice = invoiceById.get(row.invoiceId);
            return invoice ? [[row.id, invoice] as const] : [];
          }),
        ]);

        const groups = new Map<string, Sums>();
        const group = (
          invoice: (typeof invoices)[number],
          productName: string
        ) => {
          const [groupId, name] =
            input.by === "product"
              ? [productName, productName]
              : input.by === "customer"
                ? [invoice.customerId, invoice.customer]
                : [String(invoice.sellerId), invoice.seller ?? ""];
          const sums = groups.get(groupId) ?? {
            name,
            quantity: 0,
            revenue: 0,
            cost: 0,
            uncosted: false,
          };
          groups.set(groupId, sums);
          return sums;
        };

        if (sold.length)
          for (const line of await tx
            .select()
            .from(salesOrderLines)
            .where(
              and(
                eq(salesOrderLines.tenantId, tenantId),
                inArray(
                  salesOrderLines.orderId,
                  sold.map(row => row.orderId)
                )
              )
            )) {
            const sums = group(
              invoiceByOrder.get(line.orderId)!,
              line.productName
            );
            sums.quantity += line.quantity;
            sums.revenue += toCents(line.netAmount);
          }
        if (returns.length)
          for (const line of await tx
            .select()
            .from(salesReturnLines)
            .where(
              inArray(
                salesReturnLines.returnId,
                returns.map(row => row.id)
              )
            )) {
            const invoice = invoiceOfDocument.get(line.returnId);
            if (!invoice) continue;
            const sums = group(invoice, line.productName);
            sums.quantity -= line.quantity;
            sums.revenue -= toCents(line.netAmount);
          }
        const documents = Array.from(invoiceOfDocument.keys());
        if (documents.length)
          for (const row of await tx
            .select({
              documentId: inventoryStockLedger.referenceId,
              productName: inventoryStockLedger.productName,
              value: stockValues.value,
            })
            .from(inventoryStockLedger)
            .leftJoin(
              stockValues,
              eq(stockValues.ledgerEntryId, inventoryStockLedger.id)
            )
            .where(
              and(
                eq(inventoryStockLedger.tenantId, tenantId),
                sql`${inventoryStockLedger.referenceType} IN ('sales_invoice', 'sales_return')`,
                inArray(inventoryStockLedger.referenceId, documents)
              )
            )) {
            const sums = group(
              invoiceOfDocument.get(row.documentId!)!,
              row.productName
            );
            if (row.value === null) sums.uncosted = true;
            else sums.cost -= toCents(row.value);
          }
        const rows = Array.from(groups, ([key, sums]) => ({
          key,
          name: sums.name,
          quantity: sums.quantity,
          revenue: fromCents(sums.revenue),
          cost: fromCents(sums.cost),
          profit: fromCents(sums.revenue - sums.cost),
          uncosted: sums.uncosted,
        })).sort((a, b) => Number(b.profit) - Number(a.profit));
        const total = (field: "revenue" | "cost" | "profit") =>
          fromCents(rows.reduce((sum, row) => sum + toCents(row[field]), 0));
        return {
          currency,
          rows,
          revenue: total("revenue"),
          cost: total("cost"),
          profit: total("profit"),
        };
      });
    }),
});
