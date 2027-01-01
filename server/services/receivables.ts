import { and, eq, sql, type SQL } from "drizzle-orm";
import { salesInvoices, salesOrders } from "../../drizzle/schema";
import type { Reader } from "./records";
import { toCents } from "./sales";

const paid = sql<string>`COALESCE((SELECT SUM(p.amount) FROM salesPayments p WHERE p.invoiceId = ${salesInvoices.id}), 0)`;
const returned = sql<string>`COALESCE((SELECT SUM(r.total) FROM salesReturns r WHERE r.invoiceId = ${salesInvoices.id} AND r.status = 'issued'), 0)`;
/** What the customer still owes; negative when the company owes the customer. */
export const outstanding = sql<string>`(${salesInvoices.total} - ${returned} - ${paid})`;

/** Issued invoices that are not settled, narrowed by `where`. */
export async function unsettledInvoices(
  db: Reader,
  tenantId: string,
  where?: SQL
) {
  const rows = await db
    .select({
      id: salesInvoices.id,
      invoiceNumber: salesInvoices.invoiceNumber,
      accountId: salesInvoices.accountId,
      dueDate: salesInvoices.dueDate,
      currency: salesInvoices.currency,
      outstanding,
    })
    .from(salesInvoices)
    .innerJoin(salesOrders, eq(salesInvoices.orderId, salesOrders.id))
    .where(
      and(
        eq(salesInvoices.tenantId, tenantId),
        eq(salesInvoices.status, "issued"),
        sql`${outstanding} <> 0`,
        where
      )
    )
    .orderBy(salesInvoices.dueDate, salesInvoices.invoiceNumber);
  return rows.map(({ outstanding, ...row }) => ({
    ...row,
    cents: toCents(outstanding),
  }));
}
export type Unsettled = Awaited<ReturnType<typeof unsettledInvoices>>[number];

/** How late the debt is, in whole days: not due, 1–30, 31–60, 61–90, and older. */
export function ageDebt(invoices: Unsettled[], today: string) {
  const buckets = [0, 0, 0, 0, 0];
  let credit = 0;
  let count = 0;
  for (const invoice of invoices) {
    if (invoice.cents < 0) {
      credit -= invoice.cents;
      continue;
    }
    count += 1;
    const days = Math.round(
      (Date.parse(today) - Date.parse(invoice.dueDate)) / 86_400_000
    );
    buckets[
      days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4
    ] += invoice.cents;
  }
  const owed = buckets.reduce((sum, value) => sum + value, 0);
  return { owed, late: owed - buckets[0], credit, count, buckets };
}
