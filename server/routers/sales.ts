import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  accountSalesTerms,
  inventorySites,
  inventoryStockLedger,
  products,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  salesPayments,
  salesReturnLines,
  salesReturns,
  tenants,
  users,
} from "../../drizzle/schema";
import { resolveTenantScope, type TenantScope } from "../security/access";
import {
  allocateStock,
  fromCents,
  lineAmounts,
  returnCredit,
  toCents,
} from "../services/sales";
import { hasLiveDocument } from "../services/eInvoicing/process";
import { companyCurrency } from "../services/currency";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import {
  batchKey,
  hasShippedPacks,
  recalledBatches,
} from "../services/traceability";
import {
  addCheque,
  chequeDetails,
  reverseSalesPayment,
} from "../services/cheques";
import { requireMoneyAccount } from "../services/ledger";
import { audit, database, fail } from "../services/records";
import { creditProblem, ordersOverLimit } from "../services/credit";
import { bonusUnits, customerPricing } from "../services/pricing";
import { creditRouter } from "./salesCredit";
import { pricingRouter } from "./salesPricing";
import { balances, customerSales, salesDashboard } from "./salesReports";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const sellers = ["admin", "manager", "rep"] as const;
const collectors = [...sellers, "accountant"] as const;
const refunders = [...managers, "accountant"] as const;
const readers = [...collectors, "exec"] as const;
const id = z.string().uuid();
const price = z.number().min(0).max(9_999_999).multipleOf(0.01);
const paymentInput = z.object({
  requestId: id,
  invoiceId: id,
  amount: price.positive(),
  method: z.enum(["cash", "cheque", "bank_transfer", "other"]),
  reference: z.string().trim().max(160).optional(),
  cheque: chequeDetails,
  moneyAccountId: id.optional(),
});
const why = z.string().trim().min(5).max(500);
const atTaxAuthority =
  "Cancel or withdraw this document on the E-invoicing screen first";
/** Business decision: the largest discount a representative may give without a manager. */
const maxRepDiscount = 10;
const percent = z.number().min(0).max(100).multipleOf(0.01);

/** The payment that an earlier copy of the same request already saved, if there is one. */
async function savedPayment(
  tx: Transaction,
  scope: TenantScope,
  requestId: string,
  invoiceId: string,
  amount: string
) {
  const [saved] = await tx
    .select()
    .from(salesPayments)
    .where(
      and(
        eq(salesPayments.tenantId, scope.tenantId),
        eq(salesPayments.requestId, requestId)
      )
    )
    .limit(1);
  if (saved && (saved.invoiceId !== invoiceId || saved.amount !== amount))
    throw fail("This request was already used for another payment", "CONFLICT");
  return saved;
}

/** Saves money that came in, or went back to the customer when the amount is negative. */
async function savePayment(
  tx: Transaction,
  scope: TenantScope,
  paymentId: string,
  invoice: typeof salesInvoices.$inferSelect,
  amount: string,
  input: z.infer<typeof paymentInput>
) {
  const isCheque = input.method === "cheque";
  if (input.moneyAccountId && !isCheque)
    await requireMoneyAccount(tx, scope.tenantId, input.moneyAccountId);
  await tx.insert(salesPayments).values({
    id: paymentId,
    tenantId: scope.tenantId,
    invoiceId: invoice.id,
    amount,
    method: input.method,
    // A cheque reaches an account only when it clears.
    moneyAccountId: isCheque ? null : (input.moneyAccountId ?? null),
    reference: input.reference || null,
    createdBy: scope.userId,
    requestId: input.requestId,
  });
  if (isCheque)
    await addCheque(
      tx,
      scope,
      {
        direction: toCents(amount) > 0 ? "received" : "issued",
        number: input.reference || null,
        amount: fromCents(Math.abs(toCents(amount))),
        currency: invoice.currency,
        salesPaymentId: paymentId,
      },
      input.cheque
    );
}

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

const returnedCents = async (
  tx: Transaction,
  tenantId: string,
  invoiceId: string
) => {
  const [row] = await tx
    .select({ total: sql<string>`COALESCE(SUM(${salesReturns.total}), 0)` })
    .from(salesReturns)
    .where(
      and(
        eq(salesReturns.tenantId, tenantId),
        eq(salesReturns.invoiceId, invoiceId),
        eq(salesReturns.status, "issued")
      )
    );
  return toCents(row.total);
};

/** What the customer still owes; negative when the company owes the customer. */
const outstandingCents = async (
  tx: Transaction,
  invoice: typeof salesInvoices.$inferSelect
) =>
  toCents(invoice.total) -
  (await returnedCents(tx, invoice.tenantId, invoice.id)) -
  (await paidCents(tx, invoice.tenantId, invoice.id));

const stockIssuedFor = (tx: Transaction, tenantId: string, invoiceId: string) =>
  tx
    .select()
    .from(inventoryStockLedger)
    .where(
      and(
        eq(inventoryStockLedger.tenantId, tenantId),
        eq(inventoryStockLedger.referenceId, invoiceId),
        eq(inventoryStockLedger.transactionType, "issue")
      )
    );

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
  credit: creditRouter,
  pricing: pricingRouter,
  balances,
  customer: customerSales,
  dashboard: salesDashboard,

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
        const currency = await companyCurrency(scope.tenantId);
        await inCompanyLock(scope.tenantId, async tx => {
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
            currency,
            taxRate: input.taxRate.toFixed(2),
            createdBy: scope.userId,
          });
        });
        await audit(
          scope,
          "product",
          productId,
          "product.created",
          { ...input, currency },
          "Product created"
        );
        return { id: productId };
      }),
    update: tenantRoleProcedure(managers)
      .input(
        z.object({
          id,
          /** Left out when only the tax or status changes, so the price keeps its currency. */
          unitPrice: price.optional(),
          taxRate: percent,
          status: z.enum(["active", "archived"]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
        const newPrice =
          input.unitPrice === undefined
            ? {}
            : {
                unitPrice: input.unitPrice.toFixed(2),
                currency: await companyCurrency(scope.tenantId),
              };
        const [result] = await db
          .update(products)
          .set({
            ...newPrice,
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
          { ...input, ...newPrice },
          "Product price, tax or status changed",
          "status_change"
        );
        return { success: true } as const;
      }),
  }),

  orders: router({
    /** The prices, bonus offers and payment days that apply to one customer today. */
    pricesFor: tenantRoleProcedure(sellers)
      .input(z.object({ accountId: id }))
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
        const rows = await db
          .select()
          .from(products)
          .where(
            and(
              eq(products.tenantId, scope.tenantId),
              eq(products.status, "active")
            )
          );
        const priceOf = await customerPricing(
          db,
          scope.tenantId,
          input.accountId,
          ctx.features
        );
        return rows.map(product => ({
          productId: product.id,
          ...priceOf(product),
        }));
      }),
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      const orders = await db
        .select({
          id: salesOrders.id,
          orderNumber: salesOrders.orderNumber,
          accountId: salesOrders.accountId,
          accountName: accounts.name,
          sellerName: users.name,
          status: salesOrders.status,
          note: salesOrders.note,
          total: salesOrders.total,
          currency: salesOrders.currency,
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
      const waiting = orders.filter(order => order.status === "submitted");
      const over = ctx.features.includes("creditControl")
        ? await ordersOverLimit(db, scope.tenantId, waiting)
        : new Set<string>();
      const terms = ctx.features.includes("creditControl")
        ? await db
            .select({
              accountId: accountSalesTerms.accountId,
              paymentDays: accountSalesTerms.paymentDays,
            })
            .from(accountSalesTerms)
            .where(eq(accountSalesTerms.tenantId, scope.tenantId))
        : [];
      const days = new Map(
        terms.map(row => [row.accountId, row.paymentDays] as const)
      );
      return orders.map(order => ({
        ...order,
        /** Only yes or no: a representative may not see what others sold. */
        overCredit: over.has(order.id),
        paymentDays: days.get(order.accountId) ?? null,
        lines: lines.filter(line => line.orderId === order.id),
      }));
    }),
    create: tenantRoleProcedure(sellers)
      .input(
        z.object({
          requestId: id,
          accountId: id,
          note: z.string().trim().max(3000).optional(),
          lines: z
            .array(
              z.object({
                productId: id,
                quantity: z.number().int().positive().max(1_000_000),
                discountPercent: percent.default(0),
                /** Left out, the customer gets what the running offer gives. */
                bonusQuantity: z
                  .number()
                  .int()
                  .min(0)
                  .max(1_000_000)
                  .optional(),
              })
            )
            .min(1)
            .max(100),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (
          scope.role === "rep" &&
          input.lines.some(line => line.discountPercent > maxRepDiscount)
        )
          throw fail(`A discount above ${maxRepDiscount}% needs a manager`);
        const orderId = randomUUID();
        const created = await inCompanyLock(scope.tenantId, async tx => {
          const [saved] = await tx
            .select({
              id: salesOrders.id,
              orderNumber: salesOrders.orderNumber,
              total: salesOrders.total,
              currency: salesOrders.currency,
            })
            .from(salesOrders)
            .where(
              and(
                eq(salesOrders.tenantId, scope.tenantId),
                eq(salesOrders.createdBy, scope.userId),
                eq(salesOrders.requestId, input.requestId)
              )
            )
            .limit(1);
          if (saved) return saved;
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
          const [{ currency }] = await tx
            .select({ currency: tenants.currency })
            .from(tenants)
            .where(eq(tenants.id, scope.tenantId));
          const priceOf = await customerPricing(
            tx,
            scope.tenantId,
            input.accountId,
            ctx.features
          );
          if (catalogue.some(product => priceOf(product).currency !== currency))
            throw fail(
              "A product's price is in another currency. A manager must set its price again first."
            );
          let net = 0;
          let tax = 0;
          const lines = input.lines.map(line => {
            const product = catalogue.find(item => item.id === line.productId);
            if (!product) throw fail("Choose an active product");
            const { unitPrice, offer } = priceOf(product);
            const offered = bonusUnits(offer, line.quantity);
            const bonusQuantity = line.bonusQuantity ?? offered;
            if (scope.role === "rep" && bonusQuantity > offered)
              throw fail("Free units above the offer need a manager");
            const amounts = lineAmounts({ ...line, ...product, unitPrice });
            net += amounts.net;
            tax += amounts.tax;
            return {
              id: randomUUID(),
              tenantId: scope.tenantId,
              orderId,
              productId: product.id,
              productName: product.name,
              quantity: line.quantity,
              bonusQuantity,
              unitPrice,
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
            currency,
            netTotal: fromCents(net),
            taxTotal: fromCents(tax),
            total: fromCents(net + tax),
            createdBy: scope.userId,
            requestId: input.requestId,
          });
          await tx.insert(salesOrderLines).values(lines);
          return {
            id: orderId,
            orderNumber,
            total: fromCents(net + tax),
            currency,
          };
        });
        if (created.id !== orderId) return created;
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
        await inCompanyLock(scope.tenantId, async tx => {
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
          currency: salesInvoices.currency,
          status: salesInvoices.status,
          createdAt: salesInvoices.createdAt,
          paid: sql<string>`COALESCE((SELECT SUM(p.amount) FROM salesPayments p WHERE p.invoiceId = ${salesInvoices.id}), 0)`,
          returned: sql<string>`COALESCE((SELECT SUM(r.total) FROM salesReturns r WHERE r.invoiceId = ${salesInvoices.id} AND r.status = 'issued'), 0)`,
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
            : fromCents(
                toCents(invoice.total) -
                  toCents(invoice.returned) -
                  toCents(invoice.paid)
              ),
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
          const returns = await tx
            .select()
            .from(salesReturns)
            .where(eq(salesReturns.invoiceId, invoice.id))
            .orderBy(salesReturns.returnNumber);
          const returnLines = returns.length
            ? await tx
                .select()
                .from(salesReturnLines)
                .where(
                  inArray(
                    salesReturnLines.returnId,
                    returns.map(row => row.id)
                  )
                )
            : [];
          return {
            invoice,
            company,
            account,
            lines,
            lots,
            payments,
            returns: returns.map(row => ({
              ...row,
              lines: returnLines.filter(line => line.returnId === row.id),
            })),
          };
        });
      }),
    issue: tenantRoleProcedure(managers)
      .input(
        z.object({
          orderId: id,
          siteId: id,
          dueDate: z.string().date(),
          /** Why a customer over the credit limit gets this invoice anyway. */
          creditReason: why.optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const invoiceId = randomUUID();
        const issued = await inCompanyLock(scope.tenantId, async tx => {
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
          const problem =
            ctx.features.includes("creditControl") &&
            (await creditProblem(tx, scope.tenantId, order));
          if (problem && !input.creditReason) throw fail(problem);
          const lines = await tx
            .select()
            .from(salesOrderLines)
            .where(eq(salesOrderLines.orderId, order.id));
          // The same product can be on two lines, so stock is taken once per product.
          const needed = new Map<string, number>();
          for (const line of lines)
            needed.set(
              line.productName,
              (needed.get(line.productName) ?? 0) +
                line.quantity +
                line.bonusQuantity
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
          const recalled = ctx.features.includes("traceability")
            ? await recalledBatches(tx, scope.tenantId)
            : new Map();
          const productIds = new Map(
            lines.map(line => [line.productName, line.productId] as const)
          );
          const sellable = stock.filter(
            row =>
              !recalled.has(
                batchKey(
                  productIds.get(row.productName) ?? "",
                  row.lotNumber ?? ""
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
              sellable,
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
            currency: order.currency,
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
          return {
            id: invoiceId,
            invoiceNumber,
            total: order.total,
            currency: order.currency,
            overCreditLimit: !!problem,
          };
        });
        await audit(
          scope,
          "sales_invoice",
          invoiceId,
          "sales_invoice.issued",
          { ...issued, ...input },
          issued.overCreditLimit
            ? `Issued over the credit limit: ${input.creditReason}`
            : "Sales invoice issued and stock deducted"
        );
        return issued;
      }),
    void: tenantRoleProcedure(["admin"])
      .input(z.object({ id, reason: why }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const invoice = await findInvoice(tx, scope, input.id);
          if (invoice.status !== "issued")
            throw fail("The invoice is already voided");
          if (await paidCents(tx, scope.tenantId, invoice.id))
            throw fail("Reverse the invoice's payments before voiding it");
          if (await returnedCents(tx, scope.tenantId, invoice.id))
            throw fail("An invoice with returned goods cannot be voided");
          if (
            await hasLiveDocument(tx, scope.tenantId, { invoiceId: invoice.id })
          )
            throw fail(atTaxAuthority);
          if (
            ctx.features.includes("traceability") &&
            (await hasShippedPacks(tx, scope.tenantId, invoice.id))
          )
            throw fail("Cancel the scanned shipment of this invoice first");
          const issued = await stockIssuedFor(tx, scope.tenantId, invoice.id);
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
            .set({
              status: "voided",
              voidReason: input.reason,
              voidedAt: now,
            })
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

  returns: router({
    create: tenantRoleProcedure(managers)
      .input(
        z.object({
          invoiceId: id,
          reason: why,
          lines: z
            .array(
              z
                .object({
                  orderLineId: id,
                  lotNumber: z.string().max(128).nullable(),
                  quantity: z.number().int().min(0).max(1_000_000),
                  /** Free units sent back: they return to stock without credit. */
                  bonusQuantity: z
                    .number()
                    .int()
                    .min(0)
                    .max(1_000_000)
                    .default(0),
                  condition: z.enum(["sellable", "damaged"]),
                })
                .refine(line => line.quantity + line.bonusQuantity > 0)
            )
            .min(1)
            .max(100),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const returnId = randomUUID();
        const saved = await inCompanyLock(scope.tenantId, async tx => {
          const invoice = await findInvoice(tx, scope, input.invoiceId);
          if (invoice.status !== "issued") throw fail("The invoice is voided");
          const orderLines = await tx
            .select()
            .from(salesOrderLines)
            .where(eq(salesOrderLines.orderId, invoice.orderId));
          const issued = await stockIssuedFor(tx, scope.tenantId, invoice.id);
          const earlier: Pick<
            typeof salesReturnLines.$inferSelect,
            | "orderLineId"
            | "productName"
            | "lotNumber"
            | "quantity"
            | "bonusQuantity"
            | "netAmount"
            | "taxAmount"
          >[] = await tx
            .select({
              orderLineId: salesReturnLines.orderLineId,
              productName: salesReturnLines.productName,
              lotNumber: salesReturnLines.lotNumber,
              quantity: salesReturnLines.quantity,
              bonusQuantity: salesReturnLines.bonusQuantity,
              netAmount: salesReturnLines.netAmount,
              taxAmount: salesReturnLines.taxAmount,
            })
            .from(salesReturnLines)
            .innerJoin(
              salesReturns,
              eq(salesReturnLines.returnId, salesReturns.id)
            )
            .where(
              and(
                eq(salesReturns.invoiceId, invoice.id),
                eq(salesReturns.status, "issued")
              )
            );
          const [last] = await tx
            .select({
              value: sql<number>`COALESCE(MAX(${salesReturns.returnNumber}), 0)`,
            })
            .from(salesReturns)
            .where(eq(salesReturns.tenantId, scope.tenantId));
          const returnNumber = Number(last.value) + 1;
          const now = new Date();
          const lines: (typeof salesReturnLines.$inferInsert)[] = [];
          const stock: (typeof inventoryStockLedger.$inferInsert)[] = [];
          let net = 0;
          let tax = 0;
          for (const {
            orderLineId,
            lotNumber,
            quantity,
            bonusQuantity,
            condition,
          } of input.lines) {
            const line = orderLines.find(row => row.id === orderLineId);
            const lots = issued.filter(
              row =>
                row.productName === line?.productName &&
                row.lotNumber === lotNumber
            );
            if (!line || !lots.length)
              throw fail("Choose a product and batch from this invoice");
            const sum = (rows: typeof earlier) =>
              rows.reduce((total, row) => total + row.quantity, 0);
            const onLine = earlier.filter(row => row.orderLineId === line.id);
            const sumBonus = (rows: typeof earlier) =>
              rows.reduce((total, row) => total + row.bonusQuantity, 0);
            const returnedOnLine = sum(onLine);
            const fromLot = earlier.filter(
              row =>
                row.productName === line.productName &&
                row.lotNumber === lotNumber
            );
            const returnedFromLot = sum(fromLot) + sumBonus(fromLot);
            const soldFromLot = -lots.reduce(
              (total, row) => total + Number(row.quantityDelta),
              0
            );
            if (
              returnedOnLine + quantity > line.quantity ||
              sumBonus(onLine) + bonusQuantity > line.bonusQuantity ||
              returnedFromLot + quantity + bonusQuantity > soldFromLot
            )
              throw fail(
                "The quantity is more than what was sold and not returned"
              );
            const credit = returnCredit(
              line,
              {
                quantity: returnedOnLine,
                net: onLine.reduce(
                  (all, row) => all + toCents(row.netAmount),
                  0
                ),
                tax: onLine.reduce(
                  (all, row) => all + toCents(row.taxAmount),
                  0
                ),
              },
              quantity
            );
            net += credit.net;
            tax += credit.tax;
            earlier.push({
              orderLineId,
              productName: line.productName,
              lotNumber,
              quantity,
              bonusQuantity,
              netAmount: fromCents(credit.net),
              taxAmount: fromCents(credit.tax),
            });
            lines.push({
              id: randomUUID(),
              tenantId: scope.tenantId,
              returnId,
              orderLineId,
              productName: line.productName,
              lotNumber,
              expiryDate: lots[0].expiryDate,
              quantity,
              bonusQuantity,
              condition,
              netAmount: fromCents(credit.net),
              taxAmount: fromCents(credit.tax),
            });
            if (condition === "sellable")
              stock.push({
                id: randomUUID(),
                tenantId: scope.tenantId,
                siteId: invoice.siteId,
                productName: line.productName,
                lotNumber,
                expiryDate: lots[0].expiryDate,
                transactionType: "return",
                quantityDelta: String(quantity + bonusQuantity),
                referenceType: "sales_return",
                referenceId: returnId,
                reason: `Sales return ${returnNumber}: ${input.reason}`,
                occurredAt: now,
                createdBy: scope.userId,
              });
          }
          const total = fromCents(net + tax);
          await tx.insert(salesReturns).values({
            id: returnId,
            tenantId: scope.tenantId,
            returnNumber,
            invoiceId: invoice.id,
            reason: input.reason,
            netTotal: fromCents(net),
            taxTotal: fromCents(tax),
            total,
            createdBy: scope.userId,
          });
          await tx.insert(salesReturnLines).values(lines);
          if (stock.length) await tx.insert(inventoryStockLedger).values(stock);
          return { id: returnId, returnNumber, total };
        });
        await audit(
          scope,
          "sales_return",
          returnId,
          "sales_return.issued",
          { ...input, ...saved },
          input.reason
        );
        return saved;
      }),
    void: tenantRoleProcedure(["admin"])
      .input(z.object({ id, reason: why }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const [row] = await tx
            .select()
            .from(salesReturns)
            .where(
              and(
                eq(salesReturns.tenantId, scope.tenantId),
                eq(salesReturns.id, input.id)
              )
            )
            .limit(1);
          if (row?.status !== "issued")
            throw fail("This return is already cancelled");
          if (await hasLiveDocument(tx, scope.tenantId, { returnId: row.id }))
            throw fail(atTaxAuthority);
          const entries = await tx
            .select()
            .from(inventoryStockLedger)
            .where(
              and(
                eq(inventoryStockLedger.tenantId, scope.tenantId),
                eq(inventoryStockLedger.referenceId, row.id),
                eq(inventoryStockLedger.transactionType, "return")
              )
            );
          const now = new Date();
          for (const entry of entries) {
            const [lot] = await tx
              .select({
                balance: sql<string>`COALESCE(SUM(${inventoryStockLedger.quantityDelta}), 0)`,
              })
              .from(inventoryStockLedger)
              .where(
                and(
                  eq(inventoryStockLedger.tenantId, scope.tenantId),
                  eq(inventoryStockLedger.siteId, entry.siteId),
                  eq(inventoryStockLedger.productName, entry.productName),
                  sql`${inventoryStockLedger.lotNumber} <=> ${entry.lotNumber}`
                )
              );
            if (Number(lot.balance) < Number(entry.quantityDelta))
              throw fail("The returned goods have already left the warehouse");
            await tx.insert(inventoryStockLedger).values({
              ...entry,
              id: randomUUID(),
              transactionType: "adjustment",
              quantityDelta: String(-Number(entry.quantityDelta)),
              reason: `Cancelled sales return ${row.returnNumber}: ${input.reason}`,
              occurredAt: now,
              createdAt: now,
              createdBy: scope.userId,
            });
          }
          await tx
            .update(salesReturns)
            .set({
              status: "voided",
              voidReason: input.reason,
              voidedAt: now,
            })
            .where(eq(salesReturns.id, row.id));
        });
        await audit(
          scope,
          "sales_return",
          input.id,
          "sales_return.voided",
          { status: "voided" },
          input.reason,
          "status_change"
        );
        return { success: true } as const;
      }),
  }),

  payments: router({
    record: tenantRoleProcedure(collectors)
      .input(paymentInput)
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const paymentId = randomUUID();
        const amount = input.amount.toFixed(2);
        const saved = await inCompanyLock(scope.tenantId, async tx => {
          const invoice = await findInvoice(tx, scope, input.invoiceId);
          const earlier = await savedPayment(
            tx,
            scope,
            input.requestId,
            invoice.id,
            amount
          );
          if (earlier) return earlier;
          if (invoice.status !== "issued") throw fail("The invoice is voided");
          if (toCents(input.amount) > (await outstandingCents(tx, invoice)))
            throw fail("The amount is more than what is left on the invoice");
          await savePayment(tx, scope, paymentId, invoice, amount, input);
        });
        if (saved) return { id: saved.id };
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
    refund: tenantRoleProcedure(refunders)
      .input(paymentInput)
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const refundId = randomUUID();
        const amount = fromCents(-toCents(input.amount));
        const saved = await inCompanyLock(scope.tenantId, async tx => {
          const invoice = await findInvoice(tx, scope, input.invoiceId);
          const earlier = await savedPayment(
            tx,
            scope,
            input.requestId,
            invoice.id,
            amount
          );
          if (earlier) return earlier;
          if (toCents(input.amount) > -(await outstandingCents(tx, invoice)))
            throw fail("The amount is more than what the customer is owed");
          await savePayment(tx, scope, refundId, invoice, amount, input);
        });
        if (saved) return { id: saved.id };
        await audit(
          scope,
          "sales_payment",
          refundId,
          "sales_payment.refunded",
          input,
          "Money returned to the customer"
        );
        return { id: refundId };
      }),
    reverse: tenantRoleProcedure(["admin"])
      .input(z.object({ id, reason: why }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const reversalId = await inCompanyLock(scope.tenantId, async tx => {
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
          return reverseSalesPayment(tx, scope, payment, {
            status: "cancelled",
            note: input.reason,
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
