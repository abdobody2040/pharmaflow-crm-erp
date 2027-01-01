import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  accountSalesTerms,
  collectionFollowUps,
  priceLists,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  salesPayments,
  salesReturnLines,
  salesReturns,
  users,
} from "../../drizzle/schema";
import { companyCurrencies } from "../../shared/currency";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { companyCurrency } from "../services/currency";
import {
  ageDebt,
  outstanding,
  unsettledInvoices,
  type Unsettled,
} from "../services/receivables";
import {
  businessDay,
  database,
  fail,
  type Database,
} from "../services/records";
import { fromCents, toCents } from "../services/sales";
import { tenantRoleProcedure } from "../_core/trpc";

const readers = ["admin", "manager", "rep", "exec", "accountant"] as const;
/** Representatives see only what they sold themselves. */
const own = (scope: TenantScope) =>
  scope.role === "rep" ? eq(salesOrders.createdBy, scope.userId) : undefined;

const grouped = <T>(rows: T[], keyOf: (row: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
};

const debtOf = (invoices: Unsettled[], today: string) => {
  const { count, buckets, ...amounts } = ageDebt(invoices, today);
  return {
    count,
    owed: fromCents(amounts.owed),
    late: fromCents(amounts.late),
    credit: fromCents(amounts.credit),
    buckets: buckets.map(fromCents),
  };
};

/** The latest follow-up of each customer. */
async function latestFollowUps(
  db: Database,
  scope: TenantScope,
  accountIds: string[]
) {
  if (!accountIds.length) return new Map();
  const rows = await db
    .select({
      accountId: collectionFollowUps.accountId,
      promisedDate: collectionFollowUps.promisedDate,
      nextFollowUpOn: collectionFollowUps.nextFollowUpOn,
      createdAt: collectionFollowUps.createdAt,
    })
    .from(collectionFollowUps)
    .where(
      and(
        eq(collectionFollowUps.tenantId, scope.tenantId),
        inArray(collectionFollowUps.accountId, accountIds)
      )
    )
    .orderBy(collectionFollowUps.createdAt);
  return new Map(rows.map(row => [row.accountId, row] as const));
}

/** Who owes what and since when, one row for each customer and currency. */
export const balances = tenantRoleProcedure(readers).query(async ({ ctx }) => {
  const scope = resolveTenantScope(ctx.user!);
  const db = await database();
  const today = businessDay();
  const invoices = await unsettledInvoices(db, scope.tenantId, own(scope));
  const accountIds = Array.from(new Set(invoices.map(row => row.accountId)));
  if (!accountIds.length) return [];
  const withCredit = ctx.features.includes("creditControl");
  const [customers, terms, followUps] = await Promise.all([
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        phone: accounts.phone,
        email: accounts.email,
      })
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, scope.tenantId),
          inArray(accounts.id, accountIds)
        )
      ),
    // A representative sees part of the debt, so the limit beside it would mislead.
    withCredit && scope.role !== "rep"
      ? db
          .select()
          .from(accountSalesTerms)
          .where(eq(accountSalesTerms.tenantId, scope.tenantId))
      : [],
    withCredit ? latestFollowUps(db, scope, accountIds) : new Map(),
  ]);
  const customerOf = new Map(customers.map(row => [row.id, row]));
  const termsOf = new Map(terms.map(row => [row.accountId, row]));
  return Array.from(
    grouped(invoices, row => `${row.accountId}:${row.currency}`).values()
  )
    .map(rows => {
      const [{ accountId, currency }] = rows;
      const customer = customerOf.get(accountId)!;
      const agreed = termsOf.get(accountId);
      const followUp = followUps.get(accountId);
      const debt = debtOf(rows, today);
      const late = toCents(debt.late) > 0;
      return {
        accountId,
        currency,
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        ...debt,
        lateInvoices: rows
          .filter(row => row.cents > 0 && row.dueDate < today)
          .map(row => row.invoiceNumber),
        creditLimit:
          agreed?.creditCurrency === currency ? agreed.creditLimit : null,
        promisedDate: (followUp?.promisedDate ?? null) as string | null,
        nextFollowUpOn: (followUp?.nextFollowUpOn ?? null) as string | null,
        lastFollowUpAt: (followUp?.createdAt ?? null) as Date | null,
        /** Late, and nobody agreed with the customer to wait until a later day. */
        remindNow:
          withCredit &&
          late &&
          (!followUp?.nextFollowUpOn || followUp.nextFollowUpOn <= today),
      };
    })
    .sort(
      (a, b) =>
        Number(b.remindNow) - Number(a.remindNow) ||
        Number(b.owed) - Number(a.owed)
    );
});

/** Net sales in cents without tax: issued invoices minus returned goods. */
async function salesMoves(
  db: Database,
  scope: TenantScope,
  currency: (typeof companyCurrencies)[number],
  from: Date
) {
  const invoiced = and(
    eq(salesInvoices.tenantId, scope.tenantId),
    eq(salesInvoices.currency, currency),
    eq(salesInvoices.status, "issued"),
    own(scope)
  );
  const [sold, returned, collected] = await Promise.all([
    db
      .select({
        month: sql<string>`DATE_FORMAT(${salesInvoices.createdAt}, '%Y-%m')`.as(
          "month"
        ),
        accountId: salesInvoices.accountId,
        sellerId: salesOrders.createdBy,
        net: sql<string>`SUM(${salesInvoices.netTotal})`,
      })
      .from(salesInvoices)
      .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
      .where(and(invoiced, gte(salesInvoices.createdAt, from)))
      .groupBy(sql`month`, salesInvoices.accountId, salesOrders.createdBy),
    db
      .select({
        month: sql<string>`DATE_FORMAT(${salesReturns.createdAt}, '%Y-%m')`.as(
          "month"
        ),
        accountId: salesInvoices.accountId,
        sellerId: salesOrders.createdBy,
        net: sql<string>`-SUM(${salesReturns.netTotal})`,
      })
      .from(salesReturns)
      .innerJoin(salesInvoices, eq(salesReturns.invoiceId, salesInvoices.id))
      .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
      .where(
        and(
          invoiced,
          eq(salesReturns.status, "issued"),
          gte(salesReturns.createdAt, from)
        )
      )
      .groupBy(sql`month`, salesInvoices.accountId, salesOrders.createdBy),
    db
      .select({
        month: sql<string>`DATE_FORMAT(${salesPayments.createdAt}, '%Y-%m')`.as(
          "month"
        ),
        amount: sql<string>`SUM(${salesPayments.amount})`,
      })
      .from(salesPayments)
      .innerJoin(salesInvoices, eq(salesPayments.invoiceId, salesInvoices.id))
      .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
      .where(
        and(
          eq(salesPayments.tenantId, scope.tenantId),
          eq(salesInvoices.currency, currency),
          gte(salesPayments.createdAt, from),
          own(scope)
        )
      )
      .groupBy(sql`month`),
  ]);
  return {
    sales: [...sold, ...returned].map(row => ({
      ...row,
      cents: toCents(row.net),
    })),
    collected: collected.map(row => ({
      month: row.month,
      cents: toCents(row.amount),
    })),
  };
}

/** Net sales of each product, optionally for one customer. */
async function productSales(
  db: Database,
  scope: TenantScope,
  currency: (typeof companyCurrencies)[number],
  from: Date,
  accountId?: string
) {
  const where = and(
    eq(salesInvoices.tenantId, scope.tenantId),
    eq(salesInvoices.currency, currency),
    eq(salesInvoices.status, "issued"),
    accountId ? eq(salesInvoices.accountId, accountId) : undefined,
    own(scope)
  );
  const [sold, returned] = await Promise.all([
    db
      .select({
        name: salesOrderLines.productName,
        quantity: sql<string>`SUM(${salesOrderLines.quantity})`,
        net: sql<string>`SUM(${salesOrderLines.netAmount})`,
      })
      .from(salesOrderLines)
      .innerJoin(salesOrders, eq(salesOrderLines.orderId, salesOrders.id))
      .innerJoin(salesInvoices, eq(salesInvoices.orderId, salesOrders.id))
      .where(and(where, gte(salesInvoices.createdAt, from)))
      .groupBy(salesOrderLines.productName),
    db
      .select({
        name: salesReturnLines.productName,
        quantity: sql<string>`-SUM(${salesReturnLines.quantity})`,
        net: sql<string>`-SUM(${salesReturnLines.netAmount})`,
      })
      .from(salesReturnLines)
      .innerJoin(salesReturns, eq(salesReturnLines.returnId, salesReturns.id))
      .innerJoin(salesInvoices, eq(salesReturns.invoiceId, salesInvoices.id))
      .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
      .where(
        and(
          where,
          eq(salesReturns.status, "issued"),
          gte(salesReturns.createdAt, from)
        )
      )
      .groupBy(salesReturnLines.productName),
  ]);
  return Array.from(
    grouped([...sold, ...returned], row => row.name),
    ([name, rows]) => ({
      name,
      quantity: rows.reduce((sum, row) => sum + Number(row.quantity), 0),
      cents: rows.reduce((sum, row) => sum + toCents(row.net), 0),
    })
  )
    .sort((a, b) => b.cents - a.cents)
    .slice(0, 5)
    .map(({ cents, ...row }) => ({ ...row, net: fromCents(cents) }));
}

/** The first of the month, `back` months before this one, as YYYY-MM. */
const monthBack = (back: number) => {
  const [year, month] = businessDay().split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - back, 1))
    .toISOString()
    .slice(0, 7);
};
const sumCents = (rows: { cents: number }[]) =>
  rows.reduce((sum, row) => sum + row.cents, 0);

/** This month's sales and all open debt, for the company's performance dashboards. */
export async function salesKpis(
  scope: TenantScope,
  currency: (typeof companyCurrencies)[number]
) {
  const db = await database();
  const [moves, debts] = await Promise.all([
    salesMoves(db, scope, currency, new Date(`${monthBack(0)}-01`)),
    unsettledInvoices(db, scope.tenantId, own(scope)),
  ]);
  const { owed, late } = ageDebt(
    debts.filter(row => row.currency === currency),
    businessDay()
  );
  return {
    netSales: sumCents(moves.sales) / 100,
    collected: sumCents(moves.collected) / 100,
    owed: owed / 100,
    late: late / 100,
  };
}

export const salesDashboard = tenantRoleProcedure(readers)
  .input(
    z.object({
      months: z.union([z.literal(1), z.literal(3), z.literal(12)]),
      currency: z.enum(companyCurrencies).optional(),
    })
  )
  .query(async ({ ctx, input }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await database();
    const currency = input.currency ?? (await companyCurrency(scope.tenantId));
    const months = Array.from({ length: 12 }, (_, index) =>
      monthBack(11 - index)
    );
    const since = monthBack(input.months - 1);
    const [moves, products, debts, used] = await Promise.all([
      salesMoves(db, scope, currency, new Date(`${months[0]}-01`)),
      productSales(db, scope, currency, new Date(`${since}-01`)),
      unsettledInvoices(db, scope.tenantId, own(scope)),
      db
        .selectDistinct({ currency: salesInvoices.currency })
        .from(salesInvoices)
        .where(eq(salesInvoices.tenantId, scope.tenantId)),
    ]);
    const period = moves.sales.filter(row => row.month >= since);
    const top = (keyOf: (row: (typeof period)[number]) => string) =>
      Array.from(grouped(period, keyOf), ([key, rows]) => ({
        key,
        net: sumCents(rows),
      }))
        .sort((a, b) => b.net - a.net)
        .slice(0, 5);
    const topCustomers = top(row => row.accountId);
    const topSellers = top(row => String(row.sellerId));
    const [customerNames, sellerNames] = await Promise.all([
      topCustomers.length
        ? db
            .select({ id: accounts.id, name: accounts.name })
            .from(accounts)
            .where(
              inArray(
                accounts.id,
                topCustomers.map(row => row.key)
              )
            )
        : [],
      topSellers.length
        ? db
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(
              inArray(
                users.id,
                topSellers.map(row => Number(row.key))
              )
            )
        : [],
    ]);
    const named = (
      rows: typeof topCustomers,
      names: { id: string | number; name: string | null }[]
    ) =>
      rows.map(row => ({
        id: row.key,
        name: names.find(item => String(item.id) === row.key)?.name ?? "—",
        net: fromCents(row.net),
      }));
    return {
      currency,
      currencies: Array.from(
        new Set([currency, ...used.map(row => row.currency)])
      ),
      netSales: fromCents(sumCents(period)),
      collected: fromCents(
        sumCents(moves.collected.filter(row => row.month >= since))
      ),
      debt: debtOf(
        debts.filter(row => row.currency === currency),
        businessDay()
      ),
      months: months.map(month => ({
        month,
        sales: sumCents(moves.sales.filter(row => row.month === month)) / 100,
        collected:
          sumCents(moves.collected.filter(row => row.month === month)) / 100,
      })),
      customers: named(topCustomers, customerNames),
      sellers: named(topSellers, sellerNames),
      products,
    };
  });

/** Everything about selling to one customer, for the customer's page. */
export const customerSales = tenantRoleProcedure(readers)
  .input(z.object({ accountId: z.string().uuid() }))
  .query(async ({ ctx, input }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await database();
    const [account] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, scope.tenantId),
          eq(accounts.id, input.accountId)
        )
      );
    if (!account) throw fail("Customer not found", "NOT_FOUND");
    const currency = await companyCurrency(scope.tenantId);
    const yearAgo = new Date(`${monthBack(11)}-01`);
    const mine = and(
      eq(salesInvoices.tenantId, scope.tenantId),
      eq(salesInvoices.accountId, input.accountId),
      own(scope)
    );
    const [debts, invoices, payments, orders, products, [terms], moves] =
      await Promise.all([
        unsettledInvoices(
          db,
          scope.tenantId,
          and(eq(salesInvoices.accountId, input.accountId), own(scope))
        ),
        db
          .select({
            id: salesInvoices.id,
            invoiceNumber: salesInvoices.invoiceNumber,
            createdAt: salesInvoices.createdAt,
            dueDate: salesInvoices.dueDate,
            total: salesInvoices.total,
            currency: salesInvoices.currency,
            status: salesInvoices.status,
            outstanding,
          })
          .from(salesInvoices)
          .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
          .where(mine)
          .orderBy(desc(salesInvoices.invoiceNumber))
          .limit(10),
        db
          .select({
            id: salesPayments.id,
            amount: salesPayments.amount,
            method: salesPayments.method,
            createdAt: salesPayments.createdAt,
            invoiceNumber: salesInvoices.invoiceNumber,
            currency: salesInvoices.currency,
          })
          .from(salesPayments)
          .innerJoin(
            salesInvoices,
            eq(salesPayments.invoiceId, salesInvoices.id)
          )
          .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
          .where(mine)
          .orderBy(desc(salesPayments.createdAt))
          .limit(5),
        db
          .select({
            count: sql<number>`COUNT(*)`,
          })
          .from(salesOrders)
          .where(
            and(
              eq(salesOrders.tenantId, scope.tenantId),
              eq(salesOrders.accountId, input.accountId),
              eq(salesOrders.status, "submitted"),
              own(scope)
            )
          ),
        productSales(db, scope, currency, yearAgo, input.accountId),
        db
          .select({
            creditLimit: accountSalesTerms.creditLimit,
            creditCurrency: accountSalesTerms.creditCurrency,
            paymentDays: accountSalesTerms.paymentDays,
            priceListId: accountSalesTerms.priceListId,
            priceListName: priceLists.name,
          })
          .from(accountSalesTerms)
          .leftJoin(
            priceLists,
            eq(priceLists.id, accountSalesTerms.priceListId)
          )
          .where(
            and(
              eq(accountSalesTerms.tenantId, scope.tenantId),
              eq(accountSalesTerms.accountId, input.accountId)
            )
          ),
        salesMoves(db, scope, currency, yearAgo),
      ]);
    const byCurrency = grouped(debts, row => row.currency);
    if (!byCurrency.has(currency)) byCurrency.set(currency, []);
    return {
      currency,
      yearSales: fromCents(
        sumCents(moves.sales.filter(row => row.accountId === input.accountId))
      ),
      debts: Array.from(byCurrency, ([code, rows]) => ({
        currency: code,
        ...debtOf(rows, businessDay()),
      })).sort(
        (a, b) =>
          Number(b.currency === currency) - Number(a.currency === currency)
      ),
      invoices: invoices.map(row => ({
        ...row,
        outstanding:
          row.status === "voided"
            ? "0.00"
            : fromCents(toCents(row.outstanding)),
        late: row.dueDate < businessDay(),
      })),
      payments,
      waitingOrders: Number(orders[0].count),
      products,
      terms: {
        paymentDays: terms?.paymentDays ?? null,
        priceListId: terms?.priceListId ?? null,
        priceListName: terms?.priceListName ?? null,
        creditLimit: scope.role === "rep" ? null : (terms?.creditLimit ?? null),
        creditCurrency: terms?.creditCurrency ?? null,
      },
    };
  });
