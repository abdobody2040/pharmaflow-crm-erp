import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  inventorySites,
  inventoryStockLedger,
  products,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  salesPayments,
  tenants,
  users,
} from "../../drizzle/schema";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import {
  allocateStock,
  fromCents,
  lineAmounts,
  toCents,
} from "../services/sales";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const sellers = ["admin", "manager", "rep"] as const;
const readers = ["admin", "manager", "rep", "exec"] as const;
const id = z.string().uuid();
const price = z.number().min(0).max(9_999_999).multipleOf(0.01);
const percent = z.number().min(0).max(100).multipleOf(0.01);

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const fail = (
  message: string,
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" = "BAD_REQUEST"
) => new TRPCError({ code, message });

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

/**
 * Locking the tenant row makes sales changes in one company run one at a time. That keeps
 * document numbers in sequence and stops two invoices from taking the same stock.
 */
async function inCompanyLock<T>(
  scope: TenantScope,
  work: (tx: Transaction) => Promise<T>
) {
  return (await database()).transaction(async tx => {
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, scope.tenantId))
      .for("update");
    return work(tx);
  });
}

// Written after the transaction commits, because it uses its own connection.
const audit = (
  scope: TenantScope,
  entityType: string,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string,
  operation: "create" | "status_change" = "create"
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
    reason,
  });

/** Representatives see and collect only what they sold themselves. */
const ownOrders = (scope: TenantScope) =>
  scope.role === "rep" ? eq(salesOrders.createdBy, scope.userId) : undefined;

const paidCents = async (
  tx: Transaction,
  tenantId: string,
  invoiceId: string
) => {
  const [row] = await tx
    .select({ paid: sql<string>`COALESCE(SUM(${salesPayments.amount}), 0)` })
    .from(salesPayments)
    .where(
      and(
        eq(salesPayments.tenantId, tenantId),
        eq(salesPayments.invoiceId, invoiceId)
      )
    );
  return toCents(row.paid);
};

async function findInvoice(
  tx: Transaction,
  scope: TenantScope,
  invoiceId: string
) {
  const [row] = await tx
    .select({ invoice: salesInvoices })
    .from(salesInvoices)
    .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
    .where(
      and(
        eq(salesInvoices.tenantId, scope.tenantId),
        eq(salesInvoices.id, invoiceId),
        ownOrders(scope)
      )
    )
    .limit(1);
  if (!row) throw fail("Invoice not found", "NOT_FOUND");
  return row.invoice;
}

export const salesRouter = router({
  products: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      return (await database())
        .select()
        .from(products)
        .where(eq(products.tenantId, scope.tenantId))
        .orderBy(products.name)
        .limit(2000);
    }),
    create: tenantRoleProcedure(managers)
      .input(
        z.object({
          code: z.string().trim().toUpperCase().min(1).max(64),
          name: z.string().trim().min(2).max(255),
          unitPrice: price,
          taxRate: percent.default(0),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const productId = randomUUID();
        await inCompanyLock(scope, async tx => {
          const [existing] = await tx
            .select({ id: products.id })
            .from(products)
            .where(
              and(
                eq(products.tenantId, scope.tenantId),
                sql`(${products.code} = ${input.code} OR ${products.name} = ${input.name})`
              )
            )
            .limit(1);
          if (existing)
            throw fail(
              "A product with this code or name already exists",
              "CONFLICT"
            );
          await tx.insert(products).values({
            id: productId,
            tenantId: scope.tenantId,
            code: input.code,
            name: input.name,
            unitPrice: input.unitPrice.toFixed(2),
            taxRate: input.taxRate.toFixed(2),
            createdBy: scope.userId,
          });
        });
        await audit(
          scope,
          "product",
          productId,
          "product.created",
          input,
          "Product created"
        );
        return { id: productId };
      }),
    update: tenantRoleProcedure(managers)
      .input(
        z.object({
          id,
          unitPrice: price,
          taxRate: percent,
          status: z.enum(["active", "archived"]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
        const [result] = await db
          .update(products)
          .set({
            unitPrice: input.unitPrice.toFixed(2),
            taxRate: input.taxRate.toFixed(2),
            status: input.status,
          })
          .where(
            and(
              eq(products.tenantId, scope.tenantId),
              eq(products.id, input.id)
            )
          );
        if (!result.affectedRows) throw fail("Product not found", "NOT_FOUND");
        await audit(
          scope,
          "product",
          input.id,
          "product.updated",
          input,
          "Product price, tax or status changed",
          "status_change"
        );
        return { success: true } as const;
      }),
  }),

  orders: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      const orders = await db
        .select({
          id: salesOrders.id,
          orderNumber: salesOrders.orderNumber,
          accountName: accounts.name,
          sellerName: users.name,
          status: salesOrders.status,
          note: salesOrders.note,
          total: salesOrders.total,
          createdAt: salesOrders.createdAt,
        })
        .from(salesOrders)
        .innerJoin(accounts, eq(salesOrders.accountId, accounts.id))
        .innerJoin(users, eq(salesOrders.createdBy, users.id))
        .where(and(eq(salesOrders.tenantId, scope.tenantId), ownOrders(scope)))
        .orderBy(desc(salesOrders.orderNumber))
        .limit(200);
      if (!orders.length) return [];
      const lines = await db
        .select()
        .from(salesOrderLines)
        .where(
          and(
            eq(salesOrderLines.tenantId, scope.tenantId),
            inArray(
              salesOrderLines.orderId,
              orders.map(order => order.id)
            )
          )
        );
      return orders.map(order => ({
        ...order,
        lines: lines.filter(line => line.orderId === order.id),
      }));
    }),
    create: tenantRoleProcedure(sellers)
      .input(
        z.object({
          accountId: id,
          note: z.string().trim().max(3000).optional(),
          lines: z
            .array(
              z.object({
                productId: id,
                quantity: z.number().int().positive().max(1_000_000),
                discountPercent: percent.default(0),
              })
            )
            .min(1)
            .max(100),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const orderId = randomUUID();
        const created = await inCompanyLock(scope, async tx => {
          const [account] = await tx
            .select({ id: accounts.id })
            .from(accounts)
            .where(
              and(
                eq(accounts.tenantId, scope.tenantId),
                eq(accounts.id, input.accountId),
                eq(accounts.status, "active")
              )
            )
            .limit(1);
          if (!account) throw fail("Choose an active account");
          const catalogue = await tx
            .select()
            .from(products)
            .where(
              and(
                eq(products.tenantId, scope.tenantId),
                eq(products.status, "active"),
                inArray(
                  products.id,
                  input.lines.map(line => line.productId)
                )
              )
            );
          let net = 0;
          let tax = 0;
          const lines = input.lines.map(line => {
            const product = catalogue.find(item => item.id === line.productId);
            if (!product) throw fail("Choose an active product");
            const amounts = lineAmounts({ ...line, ...product });
            net += amounts.net;
            tax += amounts.tax;
            return {
              id: randomUUID(),
              tenantId: scope.tenantId,
              orderId,
              productId: product.id,
              productName: product.name,
              quantity: line.quantity,
              unitPrice: product.unitPrice,
              discountPercent: line.discountPercent.toFixed(2),
              taxRate: product.taxRate,
              netAmount: fromCents(amounts.net),
              taxAmount: fromCents(amounts.tax),
            };
          });
          const [last] = await tx
            .select({
              value: sql<number>`COALESCE(MAX(${salesOrders.orderNumber}), 0)`,
            })
            .from(salesOrders)
            .where(eq(salesOrders.tenantId, scope.tenantId));
          const orderNumber = Number(last.value) + 1;
          await tx.insert(salesOrders).values({
            id: orderId,
            tenantId: scope.tenantId,
            orderNumber,
            accountId: input.accountId,
            note: input.note || null,
            netTotal: fromCents(net),
            taxTotal: fromCents(tax),
            total: fromCents(net + tax),
            createdBy: scope.userId,
          });
          await tx.insert(salesOrderLines).values(lines);
          return { id: orderId, orderNumber, total: fromCents(net + tax) };
        });
        await audit(
          scope,
          "sales_order",
          orderId,
          "sales_order.submitted",
          { ...created, ...input },
          "Sales order submitted"
        );
        return created;
      }),
    cancel: tenantRoleProcedure(sellers)
      .input(z.object({ id }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope, async tx => {
          const [result] = await tx
            .update(salesOrders)
            .set({ status: "cancelled" })
            .where(
              and(
                eq(salesOrders.tenantId, scope.tenantId),
                eq(salesOrders.id, input.id),
                eq(salesOrders.status, "submitted"),
                ownOrders(scope)
              )
            );
          if (!result.affectedRows)
            throw fail("Only an order that is not invoiced can be cancelled");
        });
        await audit(
          scope,
          "sales_order",
          input.id,
          "sales_order.cancelled",
          { status: "cancelled" },
          "Sales order cancelled",
          "status_change"
        );
        return { success: true } as const;
      }),
  }),

  invoices: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      const invoices = await db
        .select({
          id: salesInvoices.id,
          invoiceNumber: salesInvoices.invoiceNumber,
          accountId: salesInvoices.accountId,
          accountName: accounts.name,
          dueDate: salesInvoices.dueDate,
          total: salesInvoices.total,
          status: salesInvoices.status,
          createdAt: salesInvoices.createdAt,
          paid: sql<string>`COALESCE((SELECT SUM(p.amount) FROM salesPayments p WHERE p.invoiceId = ${salesInvoices.id}), 0)`,
        })
        .from(salesInvoices)
        .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
        .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
        .where(
          and(eq(salesInvoices.tenantId, scope.tenantId), ownOrders(scope))
        )
        .orderBy(desc(salesInvoices.invoiceNumber))
        .limit(500);
      return invoices.map(invoice => ({
        ...invoice,
        outstanding:
          invoice.status === "voided"
            ? "0.00"
            : fromCents(toCents(invoice.total) - toCents(invoice.paid)),
      }));
    }),
    get: tenantRoleProcedure(readers)
      .input(z.object({ id }))
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
        return db.transaction(async tx => {
          const invoice = await findInvoice(tx, scope, input.id);
          const [company] = await tx
            .select({ legalName: tenants.legalName })
            .from(tenants)
            .where(eq(tenants.id, scope.tenantId));
          const [account] = await tx
            .select({
              name: accounts.name,
              address: accounts.address,
              phone: accounts.phone,
            })
            .from(accounts)
            .where(eq(accounts.id, invoice.accountId));
          const lines = await tx
            .select()
            .from(salesOrderLines)
            .where(eq(salesOrderLines.orderId, invoice.orderId));
          const lots = await tx
            .select({
              productName: inventoryStockLedger.productName,
              lotNumber: inventoryStockLedger.lotNumber,
              expiryDate: inventoryStockLedger.expiryDate,
              quantity: inventoryStockLedger.quantityDelta,
            })
            .from(inventoryStockLedger)
            .where(
              and(
                eq(inventoryStockLedger.tenantId, scope.tenantId),
                eq(inventoryStockLedger.referenceId, invoice.id),
                eq(inventoryStockLedger.transactionType, "issue")
              )
            );
          const payments = await tx
            .select()
            .from(salesPayments)
            .where(eq(salesPayments.invoiceId, invoice.id))
            .orderBy(salesPayments.createdAt);
          return { invoice, company, account, lines, lots, payments };
        });
      }),
    issue: tenantRoleProcedure(managers)
      .input(
        z.object({
          orderId: id,
          siteId: id,
          dueDate: z.string().date(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const invoiceId = randomUUID();
        const issued = await inCompanyLock(scope, async tx => {
          const [order] = await tx
            .select()
            .from(salesOrders)
            .where(
              and(
                eq(salesOrders.tenantId, scope.tenantId),
                eq(salesOrders.id, input.orderId)
              )
            )
            .limit(1);
          if (order?.status !== "submitted")
            throw fail("Only a submitted order can be invoiced");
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
          if (!site) throw fail("Choose an active warehouse");
          const lines = await tx
            .select()
            .from(salesOrderLines)
            .where(eq(salesOrderLines.orderId, order.id));
          // The same product can be on two lines, so stock is taken once per product.
          const needed = new Map<string, number>();
          for (const line of lines)
            needed.set(
              line.productName,
              (needed.get(line.productName) ?? 0) + line.quantity
            );
          const stock = await tx
            .select()
            .from(inventoryStockLedger)
            .where(
              and(
                eq(inventoryStockLedger.tenantId, scope.tenantId),
                eq(inventoryStockLedger.siteId, site.id),
                inArray(
                  inventoryStockLedger.productName,
                  Array.from(needed.keys())
                )
              )
            );
          const now = new Date();
          const entries: (typeof inventoryStockLedger.$inferInsert)[] = [];
          const [last] = await tx
            .select({
              value: sql<number>`COALESCE(MAX(${salesInvoices.invoiceNumber}), 0)`,
            })
            .from(salesInvoices)
            .where(eq(salesInvoices.tenantId, scope.tenantId));
          const invoiceNumber = Number(last.value) + 1;
          for (const [productName, quantity] of Array.from(needed)) {
            const { taken, missing } = allocateStock(
              stock,
              productName,
              quantity,
              now
            );
            if (missing)
              throw fail(
                `Not enough valid stock: ${productName} (missing ${missing})`
              );
            for (const lot of taken)
              entries.push({
                id: randomUUID(),
                tenantId: scope.tenantId,
                siteId: site.id,
                productName,
                lotNumber: lot.lotNumber,
                expiryDate: lot.expiryDate,
                transactionType: "issue",
                quantityDelta: String(-lot.quantity),
                referenceType: "sales_invoice",
                referenceId: invoiceId,
                reason: `Sales invoice ${invoiceNumber}`,
                occurredAt: now,
                createdBy: scope.userId,
              });
          }
          await tx.insert(salesInvoices).values({
            id: invoiceId,
            tenantId: scope.tenantId,
            invoiceNumber,
            orderId: order.id,
            accountId: order.accountId,
            siteId: site.id,
            dueDate: input.dueDate,
            netTotal: order.netTotal,
            taxTotal: order.taxTotal,
            total: order.total,
            createdBy: scope.userId,
          });
          await tx.insert(inventoryStockLedger).values(entries);
          await tx
            .update(salesOrders)
            .set({ status: "invoiced" })
            .where(eq(salesOrders.id, order.id));
          return { id: invoiceId, invoiceNumber, total: order.total };
        });
        await audit(
          scope,
          "sales_invoice",
          invoiceId,
          "sales_invoice.issued",
          { ...issued, ...input },
          "Sales invoice issued and stock deducted"
        );
        return issued;
      }),
    void: tenantRoleProcedure(["admin"])
      .input(z.object({ id, reason: z.string().trim().min(5).max(500) }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope, async tx => {
          const invoice = await findInvoice(tx, scope, input.id);
          if (invoice.status !== "issued")
            throw fail("The invoice is already voided");
          if (await paidCents(tx, scope.tenantId, invoice.id))
            throw fail("Reverse the invoice's payments before voiding it");
          const issued = await tx
            .select()
            .from(inventoryStockLedger)
            .where(
              and(
                eq(inventoryStockLedger.tenantId, scope.tenantId),
                eq(inventoryStockLedger.referenceId, invoice.id),
                eq(inventoryStockLedger.transactionType, "issue")
              )
            );
          const now = new Date();
          await tx.insert(inventoryStockLedger).values(
            issued.map(entry => ({
              ...entry,
              id: randomUUID(),
              transactionType: "return" as const,
              quantityDelta: String(-Number(entry.quantityDelta)),
              reason: `Voided sales invoice ${invoice.invoiceNumber}: ${input.reason}`,
              occurredAt: now,
              createdAt: now,
              createdBy: scope.userId,
            }))
          );
          await tx
            .update(salesInvoices)
            .set({ status: "voided", voidReason: input.reason })
            .where(eq(salesInvoices.id, invoice.id));
        });
        await audit(
          scope,
          "sales_invoice",
          input.id,
          "sales_invoice.voided",
          { status: "voided" },
          input.reason,
          "status_change"
        );
        return { success: true } as const;
      }),
  }),

  payments: router({
    record: tenantRoleProcedure(sellers)
      .input(
        z.object({
          invoiceId: id,
          amount: price.positive(),
          method: z.enum(["cash", "cheque", "bank_transfer", "other"]),
          reference: z.string().trim().max(160).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const paymentId = randomUUID();
        await inCompanyLock(scope, async tx => {
          const invoice = await findInvoice(tx, scope, input.invoiceId);
          if (invoice.status !== "issued") throw fail("The invoice is voided");
          const outstanding =
            toCents(invoice.total) -
            (await paidCents(tx, scope.tenantId, invoice.id));
          if (toCents(input.amount) > outstanding)
            throw fail("The amount is more than what is left on the invoice");
          await tx.insert(salesPayments).values({
            id: paymentId,
            tenantId: scope.tenantId,
            invoiceId: invoice.id,
            amount: input.amount.toFixed(2),
            method: input.method,
            reference: input.reference || null,
            createdBy: scope.userId,
          });
        });
        await audit(
          scope,
          "sales_payment",
          paymentId,
          "sales_payment.recorded",
          input,
          "Customer payment recorded"
        );
        return { id: paymentId };
      }),
    reverse: tenantRoleProcedure(["admin"])
      .input(z.object({ id, reason: z.string().trim().min(5).max(500) }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const reversalId = randomUUID();
        await inCompanyLock(scope, async tx => {
          const related = await tx
            .select()
            .from(salesPayments)
            .where(
              and(
                eq(salesPayments.tenantId, scope.tenantId),
                sql`(${salesPayments.id} = ${input.id} OR ${salesPayments.reversesPaymentId} = ${input.id})`
              )
            );
          const payment = related.find(row => row.id === input.id);
          if (!payment) throw fail("Payment not found", "NOT_FOUND");
          if (payment.reversesPaymentId || related.length > 1)
            throw fail("This payment is already reversed");
          await tx.insert(salesPayments).values({
            id: reversalId,
            tenantId: scope.tenantId,
            invoiceId: payment.invoiceId,
            amount: fromCents(-toCents(payment.amount)),
            method: payment.method,
            reference: payment.reference,
            reversesPaymentId: payment.id,
            createdBy: scope.userId,
          });
        });
        await audit(
          scope,
          "sales_payment",
          reversalId,
          "sales_payment.reversed",
          { reversesPaymentId: input.id },
          input.reason
        );
        return { id: reversalId };
      }),
  }),
});
