import type { CompanyCurrency } from "../../shared/currency";
import { getTenantById } from "../db";

/** The currency the company's administrator chose; new amounts are recorded in it. */
export async function companyCurrency(
  tenantId: string
): Promise<CompanyCurrency> {
  return (await getTenantById(tenantId))?.currency ?? "EGP";
}

/**
 * Adds amounts up separately for each currency, because records keep the currency
 * they were entered in when the company changes its own. The company's currency comes
 * first and is always present.
 */
export function totalsByCurrency(
  items: Array<{ amount: string | number; currency: string }>,
  company: string
): Array<{ currency: string; total: number }> {
  const totals = new Map([[company, 0]]);
  for (const { amount, currency } of items)
    totals.set(currency, (totals.get(currency) ?? 0) + Number(amount));
  return Array.from(totals, ([currency, total]) => ({
    currency,
    total: Number(total.toFixed(2)),
  }));
}
