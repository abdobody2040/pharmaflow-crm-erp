import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  sampleLimits,
  sampleReceipts,
  sampleTransactions,
  tenants,
} from "../../drizzle/schema";
import {
  limitFor,
  lotKey,
  receiptStatements,
  type SampleBag,
  type SampleLimit,
} from "../../shared/samples";
import { getDb, type appendAuditEvent } from "../db";
import type { TenantScope } from "../security/access";
import { recordHash } from "../security/localJwt";
import type { Transaction } from "./companyLock";

const DAY = 86_400_000;
type Reader = Pick<Transaction, "select" | "execute">;

export const lotInput = z.object({
  productName: z.string().min(1).max(255),
  lotNumber: z.string().min(1).max(128),
  expiryDate: z.string().date(),
  quantity: z.number().int().positive().max(100_000),
});
export const samplesInput = z
  .array(lotInput)
  .min(1)
  .max(40)
  .refine(
    lots => new Set(lots.map(lotKey)).size === lots.length,
    "Each batch can be listed once"
  );
export const receiptInput = z.object({
  signerName: z.string().trim().min(2).max(255),
  language: z.enum(["ar", "en"]),
  strokes: z
    .array(
      z
        .array(z.number().int().min(0).max(1000))
        .min(4)
        .max(4000)
        .refine(points => points.length % 2 === 0)
    )
    .min(1)
    .max(100)
    .refine(strokes => strokes.flat().length <= 12_000),
  signedAt: z.date(),
});

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

/** Leaves out hand-overs that a manager cancelled. */
export const notReversed = sql`NOT EXISTS (
  SELECT 1 FROM sampleTransactions reversal
  WHERE reversal.compensatesId = sampleTransactions.id
)`;

export type HeldLot = z.infer<typeof lotInput> & { userId: number };

/** What representatives hold now: everything that reached them less everything that left them. */
export async function heldSamples(
  db: Reader,
  tenantId: string,
  userId?: number
): Promise<HeldLot[]> {
  const moves = (side: "toUserId" | "fromUserId", sign: "+" | "-") => sql`
    SELECT ${sql.raw(side)} AS userId, productName, lotNumber, expiryDate,
      ${sql.raw(sign)}CAST(quantity AS DECIMAL(14,3)) AS moved
    FROM sampleTransactions
    WHERE tenantId = ${tenantId} AND
      ${userId === undefined ? sql`${sql.raw(side)} IS NOT NULL` : sql`${sql.raw(side)} = ${userId}`}`;
  const [rows] = await db.execute(sql`
    SELECT userId, MIN(productName) AS productName, MIN(lotNumber) AS lotNumber,
      DATE_FORMAT(expiryDate, '%Y-%m-%d') AS expiryDate, SUM(moved) AS quantity
    FROM (${moves("toUserId", "+")} UNION ALL ${moves("fromUserId", "-")}) moves
    GROUP BY userId, moves.productName, moves.lotNumber, moves.expiryDate
    HAVING SUM(moved) > 0
    ORDER BY productName, expiryDate, lotNumber`);
  return (rows as unknown as HeldLot[]).map(row => ({
    ...row,
    quantity: Number(row.quantity),
  }));
}

export const activeLimits = (db: Reader, tenantId: string) =>
  db
    .select({
      productName: sampleLimits.productName,
      maxQuantity: sampleLimits.maxQuantity,
      periodDays: sampleLimits.periodDays,
    })
    .from(sampleLimits)
    .where(
      and(
        eq(sampleLimits.tenantId, tenantId),
        eq(sampleLimits.status, "active")
      )
    );

export async function signatureRequired(db: Reader, tenantId: string) {
  const [tenant] = await db
    .select({ required: tenants.sampleSignatureRequired })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return tenant?.required ?? true;
}

/** Everything the visit form needs to hand over samples, also without a connection. */
export async function sampleBag(scope: TenantScope): Promise<SampleBag> {
  const db = await getDb();
  if (!db) return { held: [], limits: [], given: [], signatureRequired: true };
  const [held, limits, given, required] = await Promise.all([
    heldSamples(db, scope.tenantId, scope.userId),
    activeLimits(db, scope.tenantId),
    // What each customer already received in the period of the limit that applies.
    db.execute(sql`
      SELECT accountId, sampleTransactions.productName,
        SUM(CAST(quantity AS DECIMAL(14,3))) AS quantity
      FROM sampleTransactions
      JOIN sampleLimits rule ON rule.tenantId = sampleTransactions.tenantId
        AND rule.status = 'active'
        AND (rule.productName = sampleTransactions.productName OR (
          rule.productName = '' AND NOT EXISTS (
            SELECT 1 FROM sampleLimits own
            WHERE own.tenantId = rule.tenantId AND own.status = 'active'
              AND own.productName = sampleTransactions.productName)))
      WHERE sampleTransactions.tenantId = ${scope.tenantId}
        AND transactionType = 'handoff' AND accountId IS NOT NULL
        AND occurredAt > NOW() - INTERVAL rule.periodDays DAY
        AND ${notReversed}
      GROUP BY accountId, sampleTransactions.productName`),
    signatureRequired(db, scope.tenantId),
  ]);
  const rows = given[0] as unknown as {
    accountId: string;
    productName: string;
    quantity: string;
  }[];
  return {
    held: held.map(({ userId: _, ...lot }) => lot),
    limits,
    given: rows.map(row => ({ ...row, quantity: Number(row.quantity) })),
    signatureRequired: required,
  };
}

/**
 * Whether handing over `quantity` at `at` puts any period that contains that moment above the
 * limit. A visit can arrive after later ones, so the periods that end after it count too.
 */
export function exceedsLimit(
  given: { at: Date; quantity: number }[],
  { at, quantity }: { at: Date; quantity: number },
  { maxQuantity, periodDays }: Pick<SampleLimit, "maxQuantity" | "periodDays">
) {
  const period = periodDays * DAY;
  const all = [...given, { at, quantity }];
  return all.some(({ at: end }) => {
    if (end < at || end.getTime() - at.getTime() >= period) return false;
    const total = all
      .filter(row => row.at <= end && end.getTime() - row.at.getTime() < period)
      .reduce((sum, row) => sum + row.quantity, 0);
    return total > maxQuantity;
  });
}

/**
 * Hands samples from the representative to the customer. The visit already happened, so going
 * over the limit or a missing signature is saved and marked for the manager; the visit form
 * stops both beforehand. Samples the representative does not hold are refused.
 */
export async function recordVisitSamples(
  tx: Transaction,
  scope: TenantScope,
  {
    visitId,
    accountId,
    occurredAt,
    samples,
    receipt,
  }: {
    visitId: string;
    accountId: string | undefined;
    occurredAt: Date;
    samples: z.infer<typeof samplesInput>;
    receipt?: z.infer<typeof receiptInput>;
  }
): Promise<Parameters<typeof appendAuditEvent>[0]> {
  if (!accountId) throw fail("Choose the customer who received the samples");
  const held = new Map(
    (await heldSamples(tx, scope.tenantId, scope.userId)).map(lot => [
      lotKey(lot),
      lot.quantity,
    ])
  );
  for (const lot of samples) {
    if (lot.quantity > (held.get(lotKey(lot)) ?? 0))
      throw fail("You do not hold this quantity of the samples");
    if (lot.expiryDate <= occurredAt.toISOString().slice(0, 10))
      throw fail("Expired samples cannot be handed over");
  }
  const limits = await activeLimits(tx, scope.tenantId);
  const names = Array.from(new Set(samples.map(lot => lot.productName)));
  const longest = Math.max(0, ...limits.map(limit => limit.periodDays)) * DAY;
  const given = limits.length
    ? await tx
        .select({
          productName: sampleTransactions.productName,
          at: sampleTransactions.occurredAt,
          quantity: sampleTransactions.quantity,
        })
        .from(sampleTransactions)
        .where(
          and(
            eq(sampleTransactions.tenantId, scope.tenantId),
            eq(sampleTransactions.accountId, accountId),
            eq(sampleTransactions.transactionType, "handoff"),
            inArray(sampleTransactions.productName, names),
            gt(
              sampleTransactions.occurredAt,
              new Date(occurredAt.getTime() - longest)
            ),
            lt(
              sampleTransactions.occurredAt,
              new Date(occurredAt.getTime() + longest)
            ),
            notReversed
          )
        )
    : [];
  const over = names.filter(name => {
    const limit = limitFor(limits, name);
    if (!limit) return false;
    const quantity = samples
      .filter(lot => lot.productName === name)
      .reduce((sum, lot) => sum + lot.quantity, 0);
    return exceedsLimit(
      given
        .filter(row => row.productName === name)
        .map(row => ({ at: row.at, quantity: Number(row.quantity) })),
      { at: occurredAt, quantity },
      limit
    );
  });
  await tx.insert(sampleTransactions).values(
    samples.map(lot => ({
      id: randomUUID(),
      tenantId: scope.tenantId,
      transactionType: "handoff" as const,
      productName: lot.productName,
      lotNumber: lot.lotNumber,
      expiryDate: new Date(lot.expiryDate),
      quantity: String(lot.quantity),
      fromUserId: scope.userId,
      visitLogId: visitId,
      accountId,
      overLimit: over.includes(lot.productName),
      occurredAt,
      createdBy: scope.userId,
    }))
  );
  if (receipt) {
    const { signerName, strokes, signedAt, language } = receipt;
    const statement = receiptStatements[language];
    await tx.insert(sampleReceipts).values({
      id: randomUUID(),
      tenantId: scope.tenantId,
      visitLogId: visitId,
      signerName,
      statement,
      strokes,
      signedAt,
      recordHash: recordHash({
        visitId,
        accountId,
        samples,
        signerName,
        statement,
        strokes,
        signedAt: signedAt.toISOString(),
      }),
      createdBy: scope.userId,
    });
  }
  return {
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType: "sample_transaction",
    entityId: visitId,
    eventType: "sample.handed_over",
    operation: "create",
    oldValue: null,
    newValue: {
      visitId,
      accountId,
      samples,
      overLimit: over,
      signedBy: receipt?.signerName ?? null,
    },
    reason: "Samples handed to a customer during a visit",
  };
}
