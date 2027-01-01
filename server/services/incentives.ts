import { and, eq, gte, inArray, isNotNull, lt, ne, or, sql } from "drizzle-orm";
import {
  accounts,
  incentivePlans,
  incentiveResults,
  plannedVisits,
  products,
  repTargets,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  salesPayments,
  salesReturnLines,
  salesReturns,
  territories,
  users,
  visitLogs,
} from "../../drizzle/schema";
import {
  calculateIncentive,
  periodRange,
  type IncentiveDetails,
} from "../../shared/incentives";
import type { Transaction } from "./companyLock";

export type Plan = typeof incentivePlans.$inferSelect;
type Rep = Pick<
  typeof users.$inferSelect,
  "id" | "name" | "email" | "territory" | "status"
>;
export type IncentiveRow = {
  repUserId: number;
  repName: string;
  /** Sales are credited by territory, and this person's is not one of the company's. */
  territoryMissing: boolean;
  details: IncentiveDetails;
};
type Range = { from: Date; to: Date };
type Sale = {
  owner: string | number | null;
  productId: string;
  net: number;
  units: number;
};

export const same = (a: string | null, b: string | null) =>
  Boolean(a && b) && a!.trim().toLowerCase() === b!.trim().toLowerCase();

/** Who a sale belongs to: the person who entered the order, or the customer's territory. */
const ownerColumn = (plan: Plan) =>
  plan.terms.credit === "seller" ? salesOrders.createdBy : accounts.territoryId;

/**
 * Invoices and returns count in the period they were made. Voiding one takes it back in the
 * period of the voiding, so a period that was already approved never changes afterwards.
 */
async function salesIn(tx: Transaction, plan: Plan, { from, to }: Range) {
  const owner = ownerColumn(plan);
  const found: Sale[] = [];
  for (const source of [salesInvoices, salesReturns] as const)
    for (const at of ["createdAt", "voidedAt"] as const) {
      const lines =
        source === salesInvoices ? salesOrderLines : salesReturnLines;
      const sign =
        (source === salesInvoices ? 1 : -1) * (at === "createdAt" ? 1 : -1);
      const query = tx
        .select({
          owner,
          productId: salesOrderLines.productId,
          net: sql<string>`SUM(${lines.netAmount})`,
          units: sql<string>`SUM(${lines.quantity})`,
        })
        .from(salesInvoices)
        .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
        .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
        .innerJoin(salesOrderLines, eq(salesOrderLines.orderId, salesOrders.id))
        .$dynamic();
      if (source === salesReturns)
        query
          .innerJoin(
            salesReturnLines,
            eq(salesReturnLines.orderLineId, salesOrderLines.id)
          )
          .innerJoin(
            salesReturns,
            eq(salesReturnLines.returnId, salesReturns.id)
          );
      const rows = await query
        .where(
          and(
            eq(salesInvoices.tenantId, plan.tenantId),
            eq(salesInvoices.currency, plan.currency),
            gte(source[at], from),
            lt(source[at], to),
            or(ne(source.status, "voided"), isNotNull(source.voidedAt))
          )
        )
        .groupBy(owner, salesOrderLines.productId);
      for (const row of rows)
        found.push({
          owner: row.owner,
          productId: row.productId,
          net: sign * Number(row.net),
          units: sign * Number(row.units),
        });
    }
  return found;
}

async function collectionsIn(tx: Transaction, plan: Plan, { from, to }: Range) {
  const owner = ownerColumn(plan);
  return tx
    .select({ owner, total: sql<string>`SUM(${salesPayments.amount})` })
    .from(salesPayments)
    .innerJoin(salesInvoices, eq(salesPayments.invoiceId, salesInvoices.id))
    .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
    .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
    .where(
      and(
        eq(salesPayments.tenantId, plan.tenantId),
        eq(salesInvoices.currency, plan.currency),
        gte(salesPayments.createdAt, from),
        lt(salesPayments.createdAt, to)
      )
    )
    .groupBy(owner);
}

/**
 * The newest version of each visit. A correction can be written by a manager, so the visit
 * stays credited to whoever recorded the first version.
 */
export async function visitsIn(
  tx: Transaction,
  tenantId: string,
  { from, to }: Range
) {
  const columns = {
    id: visitLogs.id,
    repUserId: visitLogs.repUserId,
    supersedesId: visitLogs.supersedesId,
    accountId: visitLogs.accountId,
    accountName: visitLogs.accountName,
    productsDiscussed: visitLogs.productsDiscussed,
  };
  const recorded = await tx
    .select(columns)
    .from(visitLogs)
    .where(
      and(
        eq(visitLogs.tenantId, tenantId),
        eq(visitLogs.status, "recorded"),
        gte(visitLogs.occurredAt, from),
        lt(visitLogs.occurredAt, to)
      )
    );
  const lookUp = async (
    column: typeof visitLogs.id | typeof visitLogs.supersedesId,
    ids: string[]
  ) =>
    ids.length
      ? tx
          .select(columns)
          .from(visitLogs)
          .where(and(eq(visitLogs.tenantId, tenantId), inArray(column, ids)))
      : [];
  const corrected = new Set(
    (
      await lookUp(
        visitLogs.supersedesId,
        recorded.map(visit => visit.id)
      )
    ).map(visit => visit.supersedesId)
  );
  const visits = recorded
    .filter(visit => !corrected.has(visit.id))
    .map(visit => ({ ...visit, earlierId: visit.supersedesId }));
  for (;;) {
    const open = visits.filter(visit => visit.earlierId);
    if (!open.length) return visits;
    const earlier = new Map(
      (
        await lookUp(
          visitLogs.id,
          open.map(visit => visit.earlierId!)
        )
      ).map(visit => [visit.id, visit])
    );
    for (const visit of open) {
      const before = earlier.get(visit.earlierId!);
      visit.repUserId = before?.repUserId ?? visit.repUserId;
      visit.earlierId = before?.supersedesId ?? null;
    }
  }
}

async function plannedIn(
  tx: Transaction,
  tenantId: string,
  { from, to }: Range
) {
  return tx
    .select({
      repUserId: plannedVisits.repUserId,
      total: sql<number>`COUNT(*)`,
      done: sql<string>`SUM(${plannedVisits.status} = 'completed')`,
    })
    .from(plannedVisits)
    .where(
      and(
        eq(plannedVisits.tenantId, tenantId),
        ne(plannedVisits.status, "rescheduled"),
        gte(plannedVisits.plannedStartAt, from),
        lt(plannedVisits.plannedStartAt, to)
      )
    )
    .groupBy(plannedVisits.repUserId);
}

const round = (value: number) => Math.round(value * 100) / 100;

/** The live figures of a plan in one period, for one representative or for all of them. */
export async function liveResults(
  tx: Transaction,
  plan: Plan,
  period: string,
  onlyRep?: number
): Promise<IncentiveRow[]> {
  const { goals, rule, credit, repUserIds } = plan.terms;
  const range = periodRange(period, plan.period);
  const reps: Rep[] = await tx
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      territory: users.territory,
      status: users.status,
    })
    .from(users)
    .where(
      and(
        eq(users.tenantId, plan.tenantId),
        repUserIds ? inArray(users.id, repUserIds) : eq(users.role, "rep"),
        onlyRep === undefined ? undefined : eq(users.id, onlyRep)
      )
    )
    .orderBy(users.name, users.id);
  if (!reps.length) return [];

  const measured = new Set<string>(goals.map(goal => goal.measure));
  if (rule.method === "commission") measured.add(rule.base);
  const needs = (...names: string[]) => names.some(name => measured.has(name));
  const byTerritory =
    credit === "territory" && needs("net_sales", "units_sold", "collections");
  const sales = needs("net_sales", "units_sold")
    ? await salesIn(tx, plan, range)
    : [];
  const collections = needs("collections")
    ? await collectionsIn(tx, plan, range)
    : [];
  const visits = needs("visits", "customers_visited")
    ? await visitsIn(tx, plan.tenantId, range)
    : [];
  const planned = needs("plan_completion")
    ? await plannedIn(tx, plan.tenantId, range)
    : [];
  const areas = byTerritory
    ? await tx
        .select({
          id: territories.id,
          name: territories.name,
          code: territories.code,
        })
        .from(territories)
        .where(eq(territories.tenantId, plan.tenantId))
    : [];
  const productIds = goals.flatMap(goal => goal.productId ?? []);
  const productNames = new Map(
    productIds.length
      ? (
          await tx
            .select({ id: products.id, name: products.name })
            .from(products)
            .where(
              and(
                eq(products.tenantId, plan.tenantId),
                inArray(products.id, productIds)
              )
            )
        ).map(product => [product.id, product.name])
      : []
  );
  const targets = await tx
    .select()
    .from(repTargets)
    .where(and(eq(repTargets.planId, plan.id), eq(repTargets.period, period)));

  return reps.flatMap(rep => {
    // The employee record holds the territory as text, so it is matched by name or code.
    const own = byTerritory
      ? areas
          .filter(
            area =>
              same(area.name, rep.territory) || same(area.code, rep.territory)
          )
          .map(area => area.id)
      : [rep.id];
    const owns = (row: { owner: string | number | null }) =>
      row.owner !== null && (own as (string | number)[]).includes(row.owner);
    const measure = (name: string, productId: string | null = null): number => {
      const sold = () =>
        sales.filter(
          sale => owns(sale) && (!productId || sale.productId === productId)
        );
      const visited = () => visits.filter(visit => visit.repUserId === rep.id);
      switch (name) {
        case "net_sales":
          return round(sold().reduce((sum, sale) => sum + sale.net, 0));
        case "units_sold":
          return sold().reduce((sum, sale) => sum + sale.units, 0);
        case "collections":
          return round(
            collections
              .filter(owns)
              .reduce((sum, row) => sum + Number(row.total), 0)
          );
        case "visits":
          return visited().length;
        case "customers_visited":
          return new Set(
            visited().map(visit => visit.accountId ?? visit.accountName)
          ).size;
        default: {
          const row = planned.find(item => item.repUserId === rep.id);
          return row
            ? Math.floor((Number(row.done) * 10_000) / Number(row.total)) / 100
            : 0;
        }
      }
    };
    const personal = goals.map(goal => ({
      ...goal,
      target: Number(
        targets.find(row => row.repUserId === rep.id && row.goalId === goal.id)
          ?.target ?? goal.target
      ),
    }));
    const base = rule.method === "commission" ? measure(rule.base) : null;
    const result = calculateIncentive(
      { ...plan.terms, goals: personal },
      Object.fromEntries(
        goals.map(goal => [goal.id, measure(goal.measure, goal.productId)])
      ),
      base ?? 0
    );
    // Someone who left stays in the list only while there is something to pay them for.
    if (
      rep.status !== "active" &&
      !base &&
      result.goals.every(goal => !goal.actual)
    )
      return [];
    return [
      {
        repUserId: rep.id,
        repName: rep.name ?? rep.email,
        territoryMissing: byTerritory && !own.length,
        details: {
          ...result,
          base,
          goals: result.goals.map(goal => ({
            ...goal,
            productName: goal.productId
              ? (productNames.get(goal.productId) ?? null)
              : null,
          })),
        },
      },
    ];
  });
}

/** The approved figures of a period, or an empty list while it is not approved. */
export async function approvedResults(
  tx: Transaction,
  plan: Plan,
  period: string,
  onlyRep?: number
) {
  return tx
    .select({
      repUserId: incentiveResults.repUserId,
      repName: sql<string>`COALESCE(${users.name}, ${users.email})`,
      details: incentiveResults.details,
      approvedAt: incentiveResults.createdAt,
    })
    .from(incentiveResults)
    .innerJoin(users, eq(incentiveResults.repUserId, users.id))
    .where(
      and(
        eq(incentiveResults.tenantId, plan.tenantId),
        eq(incentiveResults.planId, plan.id),
        eq(incentiveResults.period, period),
        eq(incentiveResults.status, "approved"),
        onlyRep === undefined
          ? undefined
          : eq(incentiveResults.repUserId, onlyRep)
      )
    )
    .orderBy(users.name, users.id);
}

/** Approved figures when there are some, live ones otherwise. */
export async function periodResults(
  tx: Transaction,
  plan: Plan,
  period: string,
  onlyRep?: number
) {
  const approved = await approvedResults(tx, plan, period, onlyRep);
  return {
    approvedAt: approved[0]?.approvedAt ?? null,
    rows: approved.length
      ? approved.map(({ approvedAt: _, ...row }) => ({
          ...row,
          territoryMissing: false,
        }))
      : await liveResults(tx, plan, period, onlyRep),
  };
}
