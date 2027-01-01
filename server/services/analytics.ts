import { and, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import {
  accounts,
  expenseReports,
  inventoryStockLedger,
  plannedVisits,
  products,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  salesPayments,
  salesReturnLines,
  salesReturns,
  sampleTransactions,
  territories,
  users,
  visitLogs,
} from "../../drizzle/schema";
import { matchPlain, namePattern } from "../../shared/arabicText";
import { addDays, cairoDay, cairoDayStart } from "../../shared/cairoTime";
import type { CompanyCurrency } from "../../shared/currency";
import {
  metricInfo,
  type Group,
  type QuestionMetric,
  type QuestionPlan,
} from "../../shared/dataQuestions";
import type { Feature } from "../../shared/features";
import { notReversed } from "./samples";
import { getDb } from "../db";
import { fromCents, toCents } from "./sales";

/** The people and products a question is about. */
export type QuestionNames = {
  reps: Array<{ id: number; name: string }>;
  products: string[];
};
export type AnswerRow = {
  /** Null for records without a rep, specialty or territory. */
  label: string | null;
  value: number;
  /** Money only. Amounts in different currencies are never added up. */
  currency?: string;
  /** Visits done and planned, behind a percentage. */
  done?: number;
  planned?: number;
};
export type Answer = {
  rows: AnswerRow[];
  /** How many rows there were before the list was cut. */
  found: number;
  totals: Array<{ value: number; currency?: string }>;
};
const SHOWN = 50;

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

/**
 * Finds registered people and products in a question. A first name is enough; where several
 * people share it, all of them are counted and named in the answer.
 */
export async function namesIn(
  tenantId: string,
  question: string,
  open: readonly Feature[]
): Promise<{ names: QuestionNames; words: string[] }> {
  const db = await database();
  const [people, items] = await Promise.all([
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.role, "rep"))),
    open.includes("sales")
      ? db
          .select({ name: products.name })
          .from(products)
          .where(eq(products.tenantId, tenantId))
      : [],
  ]);
  const words: string[] = [];
  const choose = <T extends { name: string | null }>(rows: T[]) => {
    const whole: T[] = [];
    const first: T[] = [];
    for (const row of rows) {
      const name = row.name?.trim();
      if (!name) continue;
      const full = matchPlain(question, namePattern(name));
      if (full) {
        whole.push(row);
        words.push(full.written);
        continue;
      }
      const start = name.split(/\s+/)[0];
      const part =
        start.length > 2 ? matchPlain(question, namePattern(start)) : null;
      if (part) {
        first.push(row);
        words.push(part.written);
      }
    }
    // "Ahmed Samir" means him alone, and not every Ahmed.
    return whole.length ? whole : first;
  };
  return {
    names: {
      reps: choose(people).map(row => ({ id: row.id, name: row.name! })),
      products: choose(items).map(row => row.name),
    },
    words: words.sort((a, b) => b.length - a.length),
  };
}

type Fact = {
  label: string | null;
  cents: number;
  currency?: string;
};

/** Adds up whole hundredths, because decimals lose precision as floats. */
function addUp(facts: Fact[]): AnswerRow[] {
  const sums = new Map<string, Fact>();
  for (const fact of facts) {
    const key = JSON.stringify([fact.label, fact.currency]);
    const sum = sums.get(key);
    if (sum) sum.cents += fact.cents;
    else sums.set(key, { ...fact });
  }
  return Array.from(sums.values())
    .filter(sum => sum.cents !== 0)
    .map(({ label, cents, currency }) => ({
      label,
      value: Number(fromCents(cents)),
      currency,
    }));
}

const month = (date: Date) => cairoDay(date).slice(0, 7);
const range = (period: NonNullable<QuestionPlan["period"]>) => ({
  from: cairoDayStart(period.from),
  to: cairoDayStart(addDays(period.to, 1)),
});
/** A period before these columns were asked for cannot reach here: fitPlan always sets one. */
const need = (plan: QuestionPlan) => {
  if (!plan.period) throw new Error("This question needs a period");
  return range(plan.period);
};

const customerLabel = (
  group: Group,
  row: {
    customer: string;
    tier: string;
    specialty: string | null;
    type: string;
    territory: string | null;
  }
) =>
  group === "customer"
    ? row.customer
    : group === "tier"
      ? row.tier
      : group === "specialty"
        ? row.specialty || null
        : group === "type"
          ? row.type
          : row.territory;
const customerColumns = {
  customer: accounts.name,
  tier: accounts.tier,
  specialty: accounts.specialty,
  type: accounts.accountType,
  territory: territories.name,
};

type Ask = {
  tenantId: string;
  plan: QuestionPlan;
  names: QuestionNames;
};
const repIds = ({ names }: Ask) => names.reps.map(rep => rep.id);
const ofKind = ({ plan }: Ask) =>
  plan.accountType ? eq(accounts.accountType, plan.accountType) : undefined;
const one = 100;

/**
 * A corrected visit is a new record that points at the old one. Counting first records only
 * counts each visit once, for the person who made it.
 */
async function visitFacts(ask: Ask): Promise<Fact[]> {
  const db = await database();
  const { from, to } = need(ask.plan);
  const { groupBy } = ask.plan;
  const rows = await db
    .select({
      ...customerColumns,
      at: visitLogs.occurredAt,
      visited: visitLogs.accountName,
      rep: users.name,
      discussed: visitLogs.productsDiscussed,
    })
    .from(visitLogs)
    .innerJoin(users, eq(visitLogs.repUserId, users.id))
    .leftJoin(accounts, eq(visitLogs.accountId, accounts.id))
    .leftJoin(territories, eq(accounts.territoryId, territories.id))
    .where(
      and(
        eq(visitLogs.tenantId, ask.tenantId),
        isNull(visitLogs.supersedesId),
        ne(visitLogs.status, "voided"),
        gte(visitLogs.occurredAt, from),
        lt(visitLogs.occurredAt, to),
        ask.names.reps.length
          ? inArray(visitLogs.repUserId, repIds(ask))
          : undefined,
        ofKind(ask)
      )
    );
  const wanted = ask.names.products;
  return rows.flatMap(row => {
    const discussed = (
      Array.isArray(row.discussed) ? row.discussed.map(String) : []
    ).filter(
      name =>
        !wanted.length ||
        wanted.some(product => matchPlain(name, namePattern(product)))
    );
    if (wanted.length && !discussed.length) return [];
    if (groupBy === "product")
      return Array.from(new Set(discussed), label => ({ label, cents: one }));
    const label =
      groupBy === "month"
        ? month(row.at)
        : groupBy === "rep"
          ? row.rep
          : groupBy === "customer"
            ? (row.customer ?? row.visited)
            : row.customer === null
              ? null
              : customerLabel(groupBy, {
                  customer: row.customer,
                  tier: row.tier!,
                  specialty: row.specialty,
                  type: row.type!,
                  territory: row.territory,
                });
    return [{ label, cents: one }];
  });
}

async function coverage(ask: Ask): Promise<AnswerRow[]> {
  const db = await database();
  const { from, to } = need(ask.plan);
  const rows = await db
    .select({
      at: plannedVisits.plannedStartAt,
      status: plannedVisits.status,
      rep: users.name,
    })
    .from(plannedVisits)
    .innerJoin(users, eq(plannedVisits.repUserId, users.id))
    .innerJoin(accounts, eq(plannedVisits.accountId, accounts.id))
    .where(
      and(
        eq(plannedVisits.tenantId, ask.tenantId),
        // A moved visit is planned again as a record of its own.
        ne(plannedVisits.status, "rescheduled"),
        gte(plannedVisits.plannedStartAt, from),
        // What is still to come today or later is not late.
        lt(plannedVisits.plannedStartAt, new Date(Math.min(+to, Date.now()))),
        ask.names.reps.length
          ? inArray(plannedVisits.repUserId, repIds(ask))
          : undefined,
        ofKind(ask)
      )
    );
  const sums = new Map<string | null, { done: number; planned: number }>();
  for (const row of rows) {
    const label = ask.plan.groupBy === "month" ? month(row.at) : row.rep;
    const sum = sums.get(label) ?? { done: 0, planned: 0 };
    sum.planned += 1;
    if (row.status === "completed") sum.done += 1;
    sums.set(label, sum);
  }
  return Array.from(sums, ([label, sum]) => ({
    label,
    value: Math.round((sum.done / sum.planned) * 100),
    ...sum,
  }));
}

async function customerFacts(ask: Ask, unvisited: boolean): Promise<Fact[]> {
  const db = await database();
  const visited = () => {
    const { from, to } = need(ask.plan);
    return sql`NOT EXISTS (SELECT 1 FROM visitLogs v WHERE v.accountId = ${accounts.id}
      AND v.tenantId = ${ask.tenantId} AND v.status <> 'voided'
      AND v.occurredAt >= ${sql.param(from, visitLogs.occurredAt)}
      AND v.occurredAt < ${sql.param(to, visitLogs.occurredAt)})`;
  };
  const rows = await db
    .select(customerColumns)
    .from(accounts)
    .leftJoin(territories, eq(accounts.territoryId, territories.id))
    .where(
      and(
        eq(accounts.tenantId, ask.tenantId),
        eq(accounts.status, "active"),
        ofKind(ask),
        unvisited ? visited() : undefined
      )
    );
  return rows.map(row => ({
    label: customerLabel(ask.plan.groupBy, row),
    cents: one,
  }));
}

async function sampleFacts(ask: Ask): Promise<Fact[]> {
  const db = await database();
  const { from, to } = need(ask.plan);
  const rows = await db
    .select({
      product: sampleTransactions.productName,
      quantity: sampleTransactions.quantity,
      at: sampleTransactions.occurredAt,
      rep: users.name,
    })
    .from(sampleTransactions)
    .leftJoin(users, eq(sampleTransactions.fromUserId, users.id))
    .where(
      and(
        eq(sampleTransactions.tenantId, ask.tenantId),
        eq(sampleTransactions.transactionType, "handoff"),
        // Leaves out hand-overs that were cancelled.
        sql`NOT EXISTS (SELECT 1 FROM sampleTransactions reversal
          WHERE reversal.compensatesId = ${sampleTransactions.id})`,
        gte(sampleTransactions.occurredAt, from),
        lt(sampleTransactions.occurredAt, to),
        ask.names.reps.length
          ? inArray(sampleTransactions.fromUserId, repIds(ask))
          : undefined,
        ask.names.products.length
          ? inArray(sampleTransactions.productName, ask.names.products)
          : undefined
      )
    );
  return rows.map(row => ({
    label:
      ask.plan.groupBy === "month"
        ? month(row.at)
        : ask.plan.groupBy === "rep"
          ? row.rep
          : row.product,
    cents: toCents(row.quantity),
  }));
}

/** Invoices less returns, each in the period it was made. Voided ones never count. */
async function salesFacts(ask: Ask): Promise<Fact[]> {
  const db = await database();
  const { from, to } = need(ask.plan);
  const { groupBy } = ask.plan;
  const facts: Fact[] = [];
  for (const source of [salesInvoices, salesReturns] as const) {
    const isReturn = source === salesReturns;
    const query = db
      .select({
        ...customerColumns,
        net: isReturn ? salesReturnLines.netAmount : salesOrderLines.netAmount,
        product: salesOrderLines.productName,
        rep: users.name,
        at: source.createdAt,
        currency: salesInvoices.currency,
      })
      .from(salesInvoices)
      .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
      .innerJoin(salesOrderLines, eq(salesOrderLines.orderId, salesOrders.id))
      .innerJoin(users, eq(salesOrders.createdBy, users.id))
      .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
      .leftJoin(territories, eq(accounts.territoryId, territories.id))
      .$dynamic();
    if (isReturn)
      query
        .innerJoin(
          salesReturnLines,
          eq(salesReturnLines.orderLineId, salesOrderLines.id)
        )
        .innerJoin(
          salesReturns,
          eq(salesReturnLines.returnId, salesReturns.id)
        );
    const rows = await query.where(
      and(
        eq(salesInvoices.tenantId, ask.tenantId),
        eq(source.status, "issued"),
        gte(source.createdAt, from),
        lt(source.createdAt, to),
        ask.names.reps.length
          ? inArray(salesOrders.createdBy, repIds(ask))
          : undefined,
        ask.names.products.length
          ? inArray(salesOrderLines.productName, ask.names.products)
          : undefined,
        ofKind(ask)
      )
    );
    for (const row of rows)
      facts.push({
        label:
          groupBy === "month"
            ? month(row.at)
            : groupBy === "product"
              ? row.product
              : groupBy === "rep"
                ? row.rep
                : customerLabel(groupBy, row),
        cents: toCents(row.net) * (isReturn ? -1 : 1),
        currency: row.currency,
      });
  }
  return facts;
}

async function collectionFacts(ask: Ask): Promise<Fact[]> {
  const db = await database();
  const { from, to } = need(ask.plan);
  const { groupBy } = ask.plan;
  const rows = await db
    .select({
      amount: salesPayments.amount,
      method: salesPayments.method,
      at: salesPayments.createdAt,
      currency: salesInvoices.currency,
      customer: accounts.name,
      rep: users.name,
    })
    .from(salesPayments)
    .innerJoin(salesInvoices, eq(salesPayments.invoiceId, salesInvoices.id))
    .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
    .innerJoin(users, eq(salesPayments.createdBy, users.id))
    .where(
      and(
        eq(salesPayments.tenantId, ask.tenantId),
        gte(salesPayments.createdAt, from),
        lt(salesPayments.createdAt, to),
        ask.names.reps.length
          ? inArray(salesPayments.createdBy, repIds(ask))
          : undefined,
        ofKind(ask)
      )
    );
  return rows.map(row => ({
    label:
      groupBy === "month"
        ? month(row.at)
        : groupBy === "method"
          ? row.method
          : groupBy === "rep"
            ? row.rep
            : row.customer,
    cents: toCents(row.amount),
    currency: row.currency,
  }));
}

async function debtFacts(ask: Ask): Promise<Fact[]> {
  const db = await database();
  const rows = await db
    .select({
      ...customerColumns,
      total: salesInvoices.total,
      currency: salesInvoices.currency,
      rep: users.name,
      paid: sql<string>`COALESCE((SELECT SUM(p.amount) FROM salesPayments p WHERE p.invoiceId = ${salesInvoices.id}), 0)`,
      returned: sql<string>`COALESCE((SELECT SUM(r.total) FROM salesReturns r WHERE r.invoiceId = ${salesInvoices.id} AND r.status = 'issued'), 0)`,
    })
    .from(salesInvoices)
    .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
    .innerJoin(users, eq(salesOrders.createdBy, users.id))
    .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
    .leftJoin(territories, eq(accounts.territoryId, territories.id))
    .where(
      and(
        eq(salesInvoices.tenantId, ask.tenantId),
        eq(salesInvoices.status, "issued"),
        ask.names.reps.length
          ? inArray(salesOrders.createdBy, repIds(ask))
          : undefined,
        ofKind(ask)
      )
    );
  return rows.map(row => ({
    label:
      ask.plan.groupBy === "rep"
        ? row.rep
        : customerLabel(ask.plan.groupBy, row),
    cents: toCents(row.total) - toCents(row.returned) - toCents(row.paid),
    currency: row.currency,
  }));
}

async function stockFacts(ask: Ask): Promise<Fact[]> {
  const rows = await (
    await database()
  )
    .select({
      product: inventoryStockLedger.productName,
      quantity: sql<string>`SUM(${inventoryStockLedger.quantityDelta})`,
    })
    .from(inventoryStockLedger)
    .where(
      and(
        eq(inventoryStockLedger.tenantId, ask.tenantId),
        ask.names.products.length
          ? inArray(inventoryStockLedger.productName, ask.names.products)
          : undefined
      )
    )
    .groupBy(inventoryStockLedger.productName);
  return rows.map(row => ({
    label: row.product,
    cents: toCents(row.quantity),
  }));
}

async function expenseFacts(ask: Ask): Promise<Fact[]> {
  const db = await database();
  const period = ask.plan.period!;
  const rows = await db
    .select({
      amount: expenseReports.amount,
      currency: expenseReports.currency,
      category: expenseReports.category,
      day: expenseReports.expenseDate,
      rep: users.name,
    })
    .from(expenseReports)
    .innerJoin(users, eq(expenseReports.employeeUserId, users.id))
    .where(
      and(
        eq(expenseReports.tenantId, ask.tenantId),
        inArray(expenseReports.status, ["approved", "reimbursed"]),
        // A calendar day without a time.
        gte(expenseReports.expenseDate, new Date(period.from)),
        lt(expenseReports.expenseDate, new Date(addDays(period.to, 1))),
        ask.names.reps.length
          ? inArray(expenseReports.employeeUserId, repIds(ask))
          : undefined
      )
    );
  return rows.map(row => ({
    label:
      ask.plan.groupBy === "month"
        ? row.day.toISOString().slice(0, 7)
        : ask.plan.groupBy === "rep"
          ? row.rep
          : row.category,
    cents: toCents(row.amount),
    currency: row.currency,
  }));
}

const sources: Record<
  Exclude<QuestionMetric, "coverage">,
  (ask: Ask) => Promise<Fact[]>
> = {
  visits: visitFacts,
  not_visited: ask => customerFacts(ask, true),
  customers: ask => customerFacts(ask, false),
  samples: sampleFacts,
  sales: salesFacts,
  collections: collectionFacts,
  debts: debtFacts,
  stock: stockFacts,
  expenses: expenseFacts,
};

/** Runs one of the fixed reports for one company. */
export async function runQuestion(
  ask: Ask,
  currency: CompanyCurrency
): Promise<Answer> {
  const { plan } = ask;
  const rows =
    plan.metric === "coverage"
      ? await coverage(ask)
      : addUp(await sources[plan.metric](ask));
  const sign = plan.order === "least" ? 1 : -1;
  rows.sort((a, b) =>
    plan.groupBy === "month"
      ? (a.label ?? "").localeCompare(b.label ?? "")
      : // The company's own currency comes first, then the largest amount.
        Number(b.currency === currency) - Number(a.currency === currency) ||
        sign * (a.value - b.value) ||
        (a.label ?? "").localeCompare(b.label ?? "")
  );
  const totals = new Map<string | undefined, number>();
  for (const row of rows)
    totals.set(
      row.currency,
      (totals.get(row.currency) ?? 0) + toCents(row.value)
    );
  const planned = rows.reduce((sum, row) => sum + (row.planned ?? 0), 0);
  const done = rows.reduce((sum, row) => sum + (row.done ?? 0), 0);
  return {
    rows: rows.slice(0, plan.limit ?? SHOWN),
    found: rows.length,
    totals:
      plan.metric === "coverage"
        ? planned
          ? [{ value: Math.round((done / planned) * 100) }]
          : []
        : rows.length
          ? Array.from(totals, ([unit, cents]) => ({
              value: Number(fromCents(cents)),
              currency: unit,
            }))
          : metricInfo[plan.metric].value === "money"
            ? [{ value: 0, currency }]
            : [{ value: 0 }],
  };
}
