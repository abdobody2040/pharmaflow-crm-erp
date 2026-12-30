import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { accountSalesTerms, salesInvoices } from "../../drizzle/schema";
import { unsettledInvoices, type Unsettled } from "./receivables";
import type { Reader } from "./records";
import { toCents } from "./sales";

type Order = {
  id: string;
  accountId: string;
  total: string;
  currency: string;
};
type Terms = typeof accountSalesTerms.$inferSelect;

export const overLimit =
  "This invoice takes the customer over the credit limit";
export const limitInOtherCurrency =
  "The customer's credit limit is in another currency. Set it again first.";

/** Why an order may not become a debt, or null. Money owed back to the customer counts. */
export function checkCredit(
  terms: Pick<Terms, "creditLimit" | "creditCurrency">,
  debts: Pick<Unsettled, "cents" | "currency">[],
  order: Pick<Order, "total" | "currency">
) {
  if (terms.creditLimit === null) return null;
  if (terms.creditCurrency !== order.currency) return limitInOtherCurrency;
  const debt = debts
    .filter(row => row.currency === order.currency)
    .reduce((sum, row) => sum + row.cents, 0);
  return debt + toCents(order.total) > toCents(terms.creditLimit)
    ? overLimit
    : null;
}

async function limitsAndDebts(
  db: Reader,
  tenantId: string,
  accountIds: string[]
) {
  const limits = await db
    .select()
    .from(accountSalesTerms)
    .where(
      and(
        eq(accountSalesTerms.tenantId, tenantId),
        inArray(accountSalesTerms.accountId, accountIds),
        isNotNull(accountSalesTerms.creditLimit)
      )
    );
  const debts = limits.length
    ? await unsettledInvoices(
        db,
        tenantId,
        inArray(
          salesInvoices.accountId,
          limits.map(row => row.accountId)
        )
      )
    : [];
  return (order: Order) => {
    const terms = limits.find(row => row.accountId === order.accountId);
    return (
      terms &&
      checkCredit(
        terms,
        debts.filter(row => row.accountId === order.accountId),
        order
      )
    );
  };
}

export const creditProblem = async (
  db: Reader,
  tenantId: string,
  order: Order
) => (await limitsAndDebts(db, tenantId, [order.accountId]))(order) || null;

/** The orders that a manager can only invoice with a written reason. */
export async function ordersOverLimit(
  db: Reader,
  tenantId: string,
  orders: Order[]
) {
  if (!orders.length) return new Set<string>();
  const problem = await limitsAndDebts(
    db,
    tenantId,
    Array.from(new Set(orders.map(order => order.accountId)))
  );
  return new Set(orders.filter(problem).map(order => order.id));
}
