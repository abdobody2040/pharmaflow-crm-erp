import { eq } from "drizzle-orm";
import { tenants } from "../../drizzle/schema";
import { getDb } from "../db";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Locking the tenant row makes these changes in one company run one at a time. That keeps
 * document numbers in sequence, stops two invoices from taking the same stock, and stops a
 * repeated click from saving the same step twice.
 */
export async function inCompanyLock<T>(
  tenantId: string,
  work: (tx: Transaction) => Promise<T>
) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db.transaction(async tx => {
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for("update");
    return work(tx);
  });
}
