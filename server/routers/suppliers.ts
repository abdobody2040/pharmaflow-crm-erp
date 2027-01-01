import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  inventoryStockLedger,
  ledgerAccounts,
  procurementRequests,
  purchaseOrders,
  supplierInvoiceLines,
  supplierInvoices,
  supplierPayments,
  suppliers,
} from "../../drizzle/schema";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { businessDay } from "../services/businessDay";
import {
  addCheque,
  chequeDetails,
  reverseSupplierPayment,
} from "../services/cheques";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import { companyCurrency } from "../services/currency";
import { accountsByKey, requireMoneyAccount } from "../services/ledger";
import { fromCents, lineAmounts, toCents } from "../services/sales";
import { router, tenantRoleProcedure } from "../_core/trpc";

const readers = ["admin", "manager", "accountant", "exec"] as const;
const writers = ["admin", "manager", "accountant"] as const;
/** Recording what is owed and paying it are kept to the people who keep the books. */
const bookkeepers = ["admin", "accountant"] as const;
const stockAccounts = [
  "costOfSales",
  "priceDifference",
  "stockLoss",
  "samples",
];
const id = z.string().uuid();
const day = z.string().date();
const amount = z.number().positive().max(999_999_999).multipleOf(0.01);
const why = z.string().trim().min(5).max(500);
const optional = (length: number) => z.string().trim().max(length).optional();
const supplierFields = z.object({
  name: z.string().trim().min(2).max(255),
  contactName: optional(160),
  phone: optional(64),
  email: z
    .union([z.literal(""), z.string().trim().email().max(320)])
    .optional(),
  address: optional(1000),
  taxNumber: optional(30),
  paymentDays: z.number().int().min(0).max(365).default(30),
});

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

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

async function findSupplier(
  tx: Pick<Transaction, "select">,
  tenantId: string,
  supplierId: string
) {
  const [supplier] = await tx
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.id, supplierId)))
    .limit(1);
  if (!supplier) throw fail("Supplier not found");
  return supplier;
}

async function assertNameFree(
  tx: Transaction,
  tenantId: string,
  name: string,
  exceptId?: string
) {
  const [taken] = await tx
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.name, name)))
    .limit(1);
  if (taken && taken.id !== exceptId)
    throw fail("A supplier with this name already exists");
}

const emptyToNull = (input: z.infer<typeof supplierFields>) => ({
  ...input,
  contactName: input.contactName || null,
  phone: input.phone || null,
  email: input.email || null,
  address: input.address || null,
  taxNumber: input.taxNumber || null,
});

/** Goods that arrived on each order and are not on a supplier invoice yet. */
async function awaitingInvoice(
  tx: Pick<Transaction, "select">,
  tenantId: string,
  supplierId: string
) {
  const orders = await tx
    .select({
      id: purchaseOrders.id,
      productName: procurementRequests.productName,
      unitCost: purchaseOrders.unitCost,
      currency: purchaseOrders.currency,
      createdAt: purchaseOrders.createdAt,
      received: sql<string>`(
        SELECT COALESCE(SUM(${inventoryStockLedger.quantityDelta}), 0)
        FROM ${inventoryStockLedger}
        WHERE ${inventoryStockLedger.tenantId} = ${tenantId}
          AND ${inventoryStockLedger.referenceType} = 'purchase_order'
          AND ${inventoryStockLedger.referenceId} = ${purchaseOrders.id}
      )`.mapWith(Number),
      invoiced: sql<string>`(
        SELECT COALESCE(SUM(${supplierInvoiceLines.quantity}), 0)
        FROM ${supplierInvoiceLines}
        JOIN ${supplierInvoices} ON ${supplierInvoices.id} = ${supplierInvoiceLines.invoiceId}
        WHERE ${supplierInvoiceLines.purchaseOrderId} = ${purchaseOrders.id}
          AND ${supplierInvoices.status} = 'recorded'
      )`.mapWith(Number),
    })
    .from(purchaseOrders)
    .innerJoin(
      procurementRequests,
      eq(purchaseOrders.requestId, procurementRequests.id)
    )
    .where(
      and(
        eq(purchaseOrders.tenantId, tenantId),
        eq(purchaseOrders.supplierId, supplierId)
      )
    )
    .orderBy(desc(purchaseOrders.createdAt));
  return orders
    .map(order => ({ ...order, quantity: order.received - order.invoiced }))
    .filter(order => order.quantity > 0);
}

const paidOn = () =>
  // The table is written out, because drizzle leaves it off when only one is selected from
  // and `id` would then mean the payment's own id.
  sql<string>`COALESCE((SELECT SUM(p.amount) FROM supplierPayments p WHERE p.invoiceId = supplierInvoices.id), 0)`;

async function invoiceLeft(
  tx: Transaction,
  tenantId: string,
  invoiceId: string
) {
  const [row] = await tx
    .select({
      invoice: supplierInvoices,
      paid: paidOn(),
    })
    .from(supplierInvoices)
    .where(
      and(
        eq(supplierInvoices.tenantId, tenantId),
        eq(supplierInvoices.id, invoiceId)
      )
    )
    .limit(1);
  if (!row) throw fail("Invoice not found");
  return {
    invoice: row.invoice,
    paid: toCents(row.paid),
    left: toCents(row.invoice.total) - toCents(row.paid),
  };
}

/** Money paid to the supplier that is not on any invoice. */
async function advanceCents(
  tx: Pick<Transaction, "select">,
  tenantId: string,
  supplierId: string,
  currency: string
) {
  const [row] = await tx
    .select({ sum: sql<string>`COALESCE(SUM(${supplierPayments.amount}), 0)` })
    .from(supplierPayments)
    .where(
      and(
        eq(supplierPayments.tenantId, tenantId),
        eq(supplierPayments.supplierId, supplierId),
        eq(supplierPayments.currency, currency as "EGP"),
        sql`${supplierPayments.invoiceId} IS NULL`
      )
    );
  return toCents(row.sum);
}

/** Puts advance money on an invoice or, when the amount is negative, takes it off again. */
async function moveAdvance(
  tx: Transaction,
  scope: TenantScope,
  invoice: typeof supplierInvoices.$inferSelect,
  cents: number
) {
  const row = {
    tenantId: scope.tenantId,
    supplierId: invoice.supplierId,
    currency: invoice.currency,
    method: "advance" as const,
    paidOn: businessDay(),
    createdBy: scope.userId,
  };
  await tx.insert(supplierPayments).values([
    { ...row, amount: fromCents(-cents) },
    { ...row, amount: fromCents(cents), invoiceId: invoice.id },
  ]);
}

/** The audit trail can never be emptied, so the contact person stays out of it. */
const audited = ({
  name,
  taxNumber,
  paymentDays,
}: z.infer<typeof supplierFields>) => ({ name, taxNumber, paymentDays });

export const suppliersRouter = router({
  /** Each supplier with what the company owes it, in the company's currency. */
  list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await database();
    const currency = await companyCurrency(tenantId);
    const rows = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.tenantId, tenantId))
      .orderBy(suppliers.name)
      .limit(2000);
    const invoices = await db
      .select({
        supplierId: supplierInvoices.supplierId,
        total: supplierInvoices.total,
        dueDate: supplierInvoices.dueDate,
        paid: paidOn(),
      })
      .from(supplierInvoices)
      .where(
        and(
          eq(supplierInvoices.tenantId, tenantId),
          eq(supplierInvoices.status, "recorded"),
          eq(supplierInvoices.currency, currency)
        )
      );
    const advances = await db
      .select({
        supplierId: supplierPayments.supplierId,
        amount: sql<string>`SUM(${supplierPayments.amount})`,
      })
      .from(supplierPayments)
      .where(
        and(
          eq(supplierPayments.tenantId, tenantId),
          eq(supplierPayments.currency, currency),
          sql`${supplierPayments.invoiceId} IS NULL`
        )
      )
      .groupBy(supplierPayments.supplierId);
    const today = businessDay();
    const totals = new Map<string, { owed: number; late: number }>();
    for (const invoice of invoices) {
      const left = toCents(invoice.total) - toCents(invoice.paid);
      const sum = totals.get(invoice.supplierId) ?? { owed: 0, late: 0 };
      sum.owed += left;
      if (invoice.dueDate < today) sum.late += left;
      totals.set(invoice.supplierId, sum);
    }
    return rows.map(row => ({
      ...row,
      currency,
      owed: fromCents(totals.get(row.id)?.owed ?? 0),
      late: fromCents(totals.get(row.id)?.late ?? 0),
      advance: fromCents(
        toCents(advances.find(item => item.supplierId === row.id)?.amount ?? 0)
      ),
    }));
  }),
  create: tenantRoleProcedure(writers)
    .input(supplierFields)
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const supplierId = randomUUID();
      await inCompanyLock(scope.tenantId, async tx => {
        await assertNameFree(tx, scope.tenantId, input.name);
        await tx.insert(suppliers).values({
          ...emptyToNull(input),
          id: supplierId,
          tenantId: scope.tenantId,
          createdBy: scope.userId,
        });
      });
      await audit(
        scope,
        "supplier",
        supplierId,
        "supplier.created",
        audited(input),
        "Supplier created"
      );
      return { id: supplierId };
    }),
  update: tenantRoleProcedure(writers)
    .input(
      supplierFields.extend({ id, status: z.enum(["active", "archived"]) })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await inCompanyLock(scope.tenantId, async tx => {
        await findSupplier(tx, scope.tenantId, input.id);
        await assertNameFree(tx, scope.tenantId, input.name, input.id);
        await tx
          .update(suppliers)
          .set({ ...emptyToNull(input), status: input.status })
          .where(eq(suppliers.id, input.id));
      });
      await audit(
        scope,
        "supplier",
        input.id,
        "supplier.updated",
        { ...audited(input), status: input.status },
        "Supplier details changed",
        "status_change"
      );
      return { success: true } as const;
    }),

  /** Everything the supplier's page shows, and the account's running balance. */
  get: tenantRoleProcedure(readers)
    .input(z.object({ id }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const db = await database();
      const supplier = await findSupplier(db, tenantId, input.id);
      const currency = await companyCurrency(tenantId);
      const invoices = await db
        .select({
          invoice: supplierInvoices,
          paid: paidOn(),
        })
        .from(supplierInvoices)
        .where(
          and(
            eq(supplierInvoices.tenantId, tenantId),
            eq(supplierInvoices.supplierId, supplier.id)
          )
        )
        .orderBy(desc(supplierInvoices.invoiceDate));
      const lines = invoices.length
        ? await db
            .select()
            .from(supplierInvoiceLines)
            .where(
              inArray(
                supplierInvoiceLines.invoiceId,
                invoices.map(row => row.invoice.id)
              )
            )
        : [];
      const payments = await db
        .select()
        .from(supplierPayments)
        .where(
          and(
            eq(supplierPayments.tenantId, tenantId),
            eq(supplierPayments.supplierId, supplier.id),
            sql`${supplierPayments.method} <> 'advance'`
          )
        )
        .orderBy(desc(supplierPayments.createdAt));
      return {
        supplier,
        currency,
        advance: fromCents(
          await advanceCents(db, tenantId, supplier.id, currency)
        ),
        awaitingInvoice: await awaitingInvoice(db, tenantId, supplier.id),
        invoices: invoices.map(({ invoice, paid }) => ({
          ...invoice,
          left:
            invoice.status === "voided"
              ? "0.00"
              : fromCents(toCents(invoice.total) - toCents(paid)),
          lines: lines.filter(line => line.invoiceId === invoice.id),
        })),
        payments,
      };
    }),

  /** The accounts to choose from when a service is invoiced or money is paid. */
  accounts: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    return inCompanyLock(tenantId, async tx => {
      await accountsByKey(tx, tenantId);
      const rows = await tx
        .select()
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.tenantId, tenantId),
            eq(ledgerAccounts.status, "active")
          )
        )
        .orderBy(ledgerAccounts.code);
      return {
        money: rows.filter(row => row.moneyKind),
        // Stock costs are entered by the system, not chosen on an invoice.
        charge: rows.filter(
          row =>
            (row.type === "expense" &&
              !stockAccounts.includes(row.systemKey ?? "")) ||
            row.systemKey === "fixedAssets"
        ),
      };
    });
  }),

  invoices: router({
    record: tenantRoleProcedure(bookkeepers)
      .input(
        z.object({
          requestId: id,
          supplierId: id,
          reference: z.string().trim().min(1).max(120),
          invoiceDate: day,
          dueDate: day,
          lines: z
            .array(
              z
                .object({
                  purchaseOrderId: id.optional(),
                  expenseAccountId: id.optional(),
                  description: z.string().trim().min(1).max(255),
                  quantity: z.number().int().positive().max(1_000_000),
                  unitCost: z.number().min(0).max(99_999_999).multipleOf(0.01),
                  taxRate: z.number().min(0).max(100).multipleOf(0.01),
                })
                .refine(
                  line => !line.purchaseOrderId !== !line.expenseAccountId,
                  "Each line is for received goods or for an expense"
                )
            )
            .min(1)
            .max(100),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.dueDate < input.invoiceDate)
          throw fail("The due date is before the invoice date");
        const invoiceId = randomUUID();
        const currency = await companyCurrency(scope.tenantId);
        const saved = await inCompanyLock(scope.tenantId, async tx => {
          const [repeated] = await tx
            .select({ id: supplierInvoices.id })
            .from(supplierInvoices)
            .where(
              and(
                eq(supplierInvoices.tenantId, scope.tenantId),
                eq(supplierInvoices.requestId, input.requestId)
              )
            )
            .limit(1);
          if (repeated) return repeated;
          const supplier = await findSupplier(
            tx,
            scope.tenantId,
            input.supplierId
          );
          const [duplicate] = await tx
            .select({ id: supplierInvoices.id })
            .from(supplierInvoices)
            .where(
              and(
                eq(supplierInvoices.supplierId, supplier.id),
                eq(supplierInvoices.reference, input.reference),
                eq(supplierInvoices.status, "recorded")
              )
            )
            .limit(1);
          if (duplicate)
            throw fail("This supplier's invoice number is already recorded");
          const orders = await awaitingInvoice(tx, scope.tenantId, supplier.id);
          const left = new Map(
            orders
              .filter(order => order.currency === currency)
              .map(order => [order.id, order.quantity])
          );
          const chosen = input.lines.flatMap(
            line => line.expenseAccountId ?? []
          );
          const charge = chosen.length
            ? await tx
                .select({ id: ledgerAccounts.id })
                .from(ledgerAccounts)
                .where(
                  and(
                    eq(ledgerAccounts.tenantId, scope.tenantId),
                    eq(ledgerAccounts.status, "active"),
                    sql`(${ledgerAccounts.type} = 'expense' OR ${ledgerAccounts.systemKey} = 'fixedAssets')`,
                    inArray(ledgerAccounts.id, chosen)
                  )
                )
            : [];
          let net = 0;
          let tax = 0;
          const lines = input.lines.map(line => {
            if (line.purchaseOrderId) {
              const available = left.get(line.purchaseOrderId) ?? 0;
              if (line.quantity > available)
                throw fail(
                  "The quantity is more than what arrived and was not invoiced"
                );
              left.set(line.purchaseOrderId, available - line.quantity);
            } else if (!charge.some(row => row.id === line.expenseAccountId))
              throw fail("Choose an active expense account");
            const amounts = lineAmounts({
              quantity: line.quantity,
              unitPrice: line.unitCost,
              discountPercent: 0,
              taxRate: line.taxRate,
            });
            net += amounts.net;
            tax += amounts.tax;
            return {
              ...line,
              tenantId: scope.tenantId,
              invoiceId,
              unitCost: line.unitCost.toFixed(2),
              taxRate: line.taxRate.toFixed(2),
              netAmount: fromCents(amounts.net),
              taxAmount: fromCents(amounts.tax),
            };
          });
          if (!net) throw fail("The invoice total must be more than zero");
          await tx.insert(supplierInvoices).values({
            id: invoiceId,
            tenantId: scope.tenantId,
            supplierId: supplier.id,
            reference: input.reference,
            invoiceDate: input.invoiceDate,
            dueDate: input.dueDate,
            currency,
            netTotal: fromCents(net),
            taxTotal: fromCents(tax),
            total: fromCents(net + tax),
            requestId: input.requestId,
            createdBy: scope.userId,
          });
          await tx.insert(supplierInvoiceLines).values(lines);
          return null;
        });
        if (saved) return saved;
        await audit(
          scope,
          "supplier_invoice",
          invoiceId,
          "supplier_invoice.recorded",
          input,
          "Supplier invoice recorded"
        );
        return { id: invoiceId };
      }),
    void: tenantRoleProcedure(bookkeepers)
      .input(z.object({ id, reason: why }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const { invoice, paid } = await invoiceLeft(
            tx,
            scope.tenantId,
            input.id
          );
          if (invoice.status !== "recorded")
            throw fail("The invoice is already voided");
          const [advance] = await tx
            .select({
              used: sql<string>`COALESCE(SUM(${supplierPayments.amount}), 0)`,
            })
            .from(supplierPayments)
            .where(
              and(
                eq(supplierPayments.invoiceId, invoice.id),
                eq(supplierPayments.method, "advance")
              )
            );
          if (paid !== toCents(advance.used))
            throw fail("Reverse the invoice's payments before voiding it");
          if (paid) await moveAdvance(tx, scope, invoice, -paid);
          await tx
            .update(supplierInvoices)
            .set({
              status: "voided",
              voidReason: input.reason,
              voidedAt: new Date(),
            })
            .where(eq(supplierInvoices.id, invoice.id));
        });
        await audit(
          scope,
          "supplier_invoice",
          input.id,
          "supplier_invoice.voided",
          { status: "voided" },
          input.reason,
          "status_change"
        );
        return { success: true } as const;
      }),
  }),

  payments: router({
    record: tenantRoleProcedure(bookkeepers)
      .input(
        z.object({
          requestId: id,
          supplierId: id,
          /** Left out when the money is paid in advance. */
          invoiceId: id.optional(),
          amount,
          method: z.enum(["cash", "cheque", "bank_transfer", "other"]),
          moneyAccountId: id.optional(),
          reference: optional(160),
          paidOn: day,
          cheque: chequeDetails,
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.paidOn > businessDay())
          throw fail("The payment date is in the future");
        const paymentId = randomUUID();
        const currency = await companyCurrency(scope.tenantId);
        const isCheque = input.method === "cheque";
        const value = input.amount.toFixed(2);
        const saved = await inCompanyLock(scope.tenantId, async tx => {
          const [repeated] = await tx
            .select({ id: supplierPayments.id })
            .from(supplierPayments)
            .where(
              and(
                eq(supplierPayments.tenantId, scope.tenantId),
                eq(supplierPayments.requestId, input.requestId)
              )
            )
            .limit(1);
          if (repeated) return repeated;
          const supplier = await findSupplier(
            tx,
            scope.tenantId,
            input.supplierId
          );
          let paymentCurrency = currency;
          if (input.invoiceId) {
            const { invoice, left } = await invoiceLeft(
              tx,
              scope.tenantId,
              input.invoiceId
            );
            if (
              invoice.supplierId !== supplier.id ||
              invoice.status !== "recorded"
            )
              throw fail("Choose an open invoice of this supplier");
            if (toCents(input.amount) > left)
              throw fail("The amount is more than what is left on the invoice");
            paymentCurrency = invoice.currency;
          }
          if (input.moneyAccountId && !isCheque)
            await requireMoneyAccount(tx, scope.tenantId, input.moneyAccountId);
          await tx.insert(supplierPayments).values({
            id: paymentId,
            tenantId: scope.tenantId,
            supplierId: supplier.id,
            invoiceId: input.invoiceId ?? null,
            amount: value,
            currency: paymentCurrency,
            method: input.method,
            moneyAccountId: isCheque ? null : (input.moneyAccountId ?? null),
            reference: input.reference || null,
            paidOn: input.paidOn,
            requestId: input.requestId,
            createdBy: scope.userId,
          });
          if (isCheque)
            await addCheque(
              tx,
              scope,
              {
                direction: "issued",
                number: input.reference || null,
                amount: value,
                currency: paymentCurrency,
                supplierPaymentId: paymentId,
              },
              input.cheque
            );
          return null;
        });
        if (saved) return saved;
        await audit(
          scope,
          "supplier_payment",
          paymentId,
          "supplier_payment.recorded",
          input,
          "Supplier payment recorded"
        );
        return { id: paymentId };
      }),
    /** Uses money that was paid in advance to settle an invoice. */
    useAdvance: tenantRoleProcedure(bookkeepers)
      .input(z.object({ invoiceId: id }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const used = await inCompanyLock(scope.tenantId, async tx => {
          const { invoice, left } = await invoiceLeft(
            tx,
            scope.tenantId,
            input.invoiceId
          );
          if (invoice.status !== "recorded")
            throw fail("Choose an open invoice of this supplier");
          const advance = await advanceCents(
            tx,
            scope.tenantId,
            invoice.supplierId,
            invoice.currency
          );
          const use = Math.min(left, advance);
          if (use <= 0) throw fail("There is no advance money to use");
          await moveAdvance(tx, scope, invoice, use);
          return fromCents(use);
        });
        await audit(
          scope,
          "supplier_invoice",
          input.invoiceId,
          "supplier_payment.advance_used",
          { amount: used },
          "Advance payment used for an invoice",
          "status_change"
        );
        return { amount: used };
      }),
    reverse: tenantRoleProcedure(bookkeepers)
      .input(z.object({ id, reason: why }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const reversalId = await inCompanyLock(scope.tenantId, async tx => {
          const related = await tx
            .select()
            .from(supplierPayments)
            .where(
              and(
                eq(supplierPayments.tenantId, scope.tenantId),
                sql`(${supplierPayments.id} = ${input.id} OR ${supplierPayments.reversesPaymentId} = ${input.id})`
              )
            );
          const payment = related.find(row => row.id === input.id);
          if (!payment || payment.method === "advance")
            throw fail("Payment not found");
          if (payment.reversesPaymentId || related.length > 1)
            throw fail("This payment is already reversed");
          return reverseSupplierPayment(tx, scope, payment, {
            status: "cancelled",
            note: input.reason,
          });
        });
        await audit(
          scope,
          "supplier_payment",
          reversalId,
          "supplier_payment.reversed",
          { reversesPaymentId: input.id },
          input.reason
        );
        return { id: reversalId };
      }),
  }),
});
