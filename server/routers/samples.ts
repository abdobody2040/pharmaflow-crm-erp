import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { z } from "zod";
import {
  accounts,
  inventorySites,
  inventoryStockLedger,
  sampleLimits,
  sampleReceipts,
  sampleTransactions,
  tenants,
  users,
  visitLogs,
} from "../../drizzle/schema";
import { lotKey } from "../../shared/samples";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import { allocateStock } from "../services/sales";
import {
  heldSamples,
  lotInput,
  sampleBag,
  signatureRequired,
} from "../services/samples";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const readers = ["admin", "manager", "exec"] as const;
/** The people who record visits, so the ones who can hold samples. */
const holders = ["admin", "manager", "rep"] as const;
const id = z.string().uuid();
const why = z.string().trim().min(5).max(500);
/** Stock ledger entries of one movement of samples carry its request id. */
const referenceType = "sample_transaction";

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

// Written after the transaction commits, because it uses its own connection.
const audit = (
  scope: TenantScope,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string,
  operation: "create" | "status_change" = "create"
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType: "sample_transaction",
    entityId,
    eventType,
    operation,
    oldValue: null,
    newValue,
    reason,
  });

async function activeSite(tx: Transaction, tenantId: string, siteId: string) {
  const [site] = await tx
    .select({ id: inventorySites.id })
    .from(inventorySites)
    .where(
      and(
        eq(inventorySites.tenantId, tenantId),
        eq(inventorySites.id, siteId),
        eq(inventorySites.status, "active")
      )
    )
    .limit(1);
  if (!site) throw fail("Choose an active warehouse");
}

export const samplesRouter = router({
  /** What the signed-in representative holds and may hand over. */
  bag: tenantRoleProcedure(holders).query(({ ctx }) =>
    sampleBag(resolveTenantScope(ctx.user!))
  ),

  held: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await getDb();
    if (!db) return [];
    const held = await heldSamples(db, scope.tenantId);
    if (!held.length) return [];
    const people = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(
        inArray(users.id, Array.from(new Set(held.map(lot => lot.userId))))
      );
    return held.map(lot => {
      const person = people.find(row => row.id === lot.userId);
      return { ...lot, repName: person?.name ?? person?.email ?? "" };
    });
  }),

  given: tenantRoleProcedure(readers)
    .input(z.object({ attention: z.boolean() }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await getDb();
      if (!db) return [];
      const reversal = alias(sampleTransactions, "reversed");
      return db
        .select({
          id: sampleTransactions.id,
          visitId: sampleTransactions.visitLogId,
          accountName: accounts.name,
          repName: users.name,
          productName: sampleTransactions.productName,
          lotNumber: sampleTransactions.lotNumber,
          quantity: sampleTransactions.quantity,
          overLimit: sampleTransactions.overLimit,
          occurredAt: sampleTransactions.occurredAt,
          signerName: sampleReceipts.signerName,
          cancelReason: reversal.note,
        })
        .from(sampleTransactions)
        .innerJoin(accounts, eq(sampleTransactions.accountId, accounts.id))
        .innerJoin(users, eq(sampleTransactions.fromUserId, users.id))
        .leftJoin(
          sampleReceipts,
          eq(sampleReceipts.visitLogId, sampleTransactions.visitLogId)
        )
        .leftJoin(reversal, eq(reversal.compensatesId, sampleTransactions.id))
        .where(
          and(
            eq(sampleTransactions.tenantId, scope.tenantId),
            eq(sampleTransactions.transactionType, "handoff"),
            input.attention
              ? and(
                  isNull(reversal.id),
                  or(
                    eq(sampleTransactions.overLimit, true),
                    isNull(sampleReceipts.id)
                  )
                )
              : undefined
          )
        )
        .orderBy(desc(sampleTransactions.occurredAt))
        .limit(500);
    }),

  /** Representatives open only the signatures they collected themselves. */
  receipt: tenantRoleProcedure(["admin", "manager", "exec", "rep"])
    .input(z.object({ visitId: id }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const [receipt] = await (
        await database()
      )
        .select({
          signerName: sampleReceipts.signerName,
          statement: sampleReceipts.statement,
          strokes: sampleReceipts.strokes,
          signedAt: sampleReceipts.signedAt,
        })
        .from(sampleReceipts)
        .innerJoin(visitLogs, eq(sampleReceipts.visitLogId, visitLogs.id))
        .where(
          and(
            eq(sampleReceipts.tenantId, scope.tenantId),
            eq(sampleReceipts.visitLogId, input.visitId),
            scope.role === "rep"
              ? eq(visitLogs.repUserId, scope.userId)
              : undefined
          )
        )
        .limit(1);
      if (!receipt)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Signature not found",
        });
      return receipt;
    }),

  /** Moves samples from a warehouse to a representative, nearest expiry first. */
  allocate: tenantRoleProcedure(managers)
    .input(
      z.object({
        requestId: id,
        repUserId: z.number().int().positive(),
        siteId: id,
        productName: z.string().min(1).max(255),
        quantity: z.number().int().positive().max(100_000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const lots = await inCompanyLock(scope.tenantId, async tx => {
        const [saved] = await tx
          .select({ id: inventoryStockLedger.id })
          .from(inventoryStockLedger)
          .where(
            and(
              eq(inventoryStockLedger.tenantId, scope.tenantId),
              eq(inventoryStockLedger.referenceType, referenceType),
              eq(inventoryStockLedger.referenceId, input.requestId)
            )
          )
          .limit(1);
        if (saved) return null;
        await activeSite(tx, scope.tenantId, input.siteId);
        const [rep] = await tx
          .select({ name: users.name })
          .from(users)
          .where(
            and(
              eq(users.tenantId, scope.tenantId),
              eq(users.id, input.repUserId),
              eq(users.status, "active"),
              inArray(users.role, [...holders])
            )
          )
          .limit(1);
        if (!rep) throw fail("Choose an active representative");
        const stock = await tx
          .select()
          .from(inventoryStockLedger)
          .where(
            and(
              eq(inventoryStockLedger.tenantId, scope.tenantId),
              eq(inventoryStockLedger.siteId, input.siteId),
              eq(inventoryStockLedger.productName, input.productName)
            )
          );
        const now = new Date();
        const { taken, missing } = allocateStock(
          // Samples are traced by batch, so stock without one cannot be given out.
          stock.filter(row => row.lotNumber && row.expiryDate),
          input.productName,
          input.quantity,
          now
        );
        if (missing)
          throw fail(
            "Not enough valid stock with a batch number and expiry date in this warehouse"
          );
        const shared = {
          tenantId: scope.tenantId,
          siteId: input.siteId,
          productName: input.productName,
          occurredAt: now,
          createdBy: scope.userId,
        };
        await tx.insert(inventoryStockLedger).values(
          taken.map(lot => ({
            ...shared,
            id: randomUUID(),
            lotNumber: lot.lotNumber,
            expiryDate: lot.expiryDate,
            transactionType: "issue" as const,
            quantityDelta: String(-lot.quantity),
            referenceType,
            referenceId: input.requestId,
            reason: `Samples to ${rep.name}`,
          }))
        );
        await tx.insert(sampleTransactions).values(
          taken.map(lot => ({
            ...shared,
            id: randomUUID(),
            transactionType: "allocation" as const,
            lotNumber: lot.lotNumber!,
            expiryDate: lot.expiryDate!,
            quantity: String(lot.quantity),
            toUserId: input.repUserId,
          }))
        );
        return taken;
      });
      if (lots)
        await audit(
          scope,
          input.requestId,
          "sample.allocated",
          { ...input, lots },
          "Samples moved from a warehouse to a representative"
        );
      return { success: true } as const;
    }),

  /** Takes samples from a representative, into a warehouse or, without one, written off. */
  takeBack: tenantRoleProcedure(managers)
    .input(
      lotInput.extend({
        requestId: id,
        repUserId: z.number().int().positive(),
        siteId: id.nullable(),
        reason: why,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const changed = await inCompanyLock(scope.tenantId, async tx => {
        const [saved] = await tx
          .select({ id: sampleTransactions.id })
          .from(sampleTransactions)
          .where(
            and(
              eq(sampleTransactions.tenantId, scope.tenantId),
              eq(sampleTransactions.id, input.requestId)
            )
          )
          .limit(1);
        if (saved) return false;
        if (input.siteId) await activeSite(tx, scope.tenantId, input.siteId);
        const lot = (
          await heldSamples(tx, scope.tenantId, input.repUserId)
        ).find(row => lotKey(row) === lotKey(input));
        if (!lot || lot.quantity < input.quantity)
          throw fail("The representative does not hold this quantity");
        const shared = {
          tenantId: scope.tenantId,
          productName: lot.productName,
          lotNumber: lot.lotNumber,
          expiryDate: new Date(lot.expiryDate),
          occurredAt: new Date(),
          createdBy: scope.userId,
        };
        await tx.insert(sampleTransactions).values({
          ...shared,
          id: input.requestId,
          transactionType: input.siteId ? "return" : "adjustment",
          quantity: String(input.quantity),
          fromUserId: input.repUserId,
          siteId: input.siteId,
          note: input.reason,
        });
        if (input.siteId)
          await tx.insert(inventoryStockLedger).values({
            ...shared,
            id: randomUUID(),
            siteId: input.siteId,
            transactionType: "return",
            quantityDelta: String(input.quantity),
            referenceType,
            referenceId: input.requestId,
            reason: input.reason,
          });
        return true;
      });
      if (changed)
        await audit(
          scope,
          input.requestId,
          input.siteId ? "sample.returned" : "sample.written_off",
          input,
          input.reason
        );
      return { success: true } as const;
    }),

  /** Cancels a hand-over recorded by mistake: the samples go back to the representative. */
  cancelHandover: tenantRoleProcedure(managers)
    .input(z.object({ id, reason: why }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const reversalId = randomUUID();
      await inCompanyLock(scope.tenantId, async tx => {
        const [original] = await tx
          .select()
          .from(sampleTransactions)
          .where(
            and(
              eq(sampleTransactions.tenantId, scope.tenantId),
              eq(sampleTransactions.id, input.id),
              eq(sampleTransactions.transactionType, "handoff")
            )
          )
          .limit(1);
        if (!original?.accountId) throw fail("Hand-over not found");
        const [earlier] = await tx
          .select({ id: sampleTransactions.id })
          .from(sampleTransactions)
          .where(eq(sampleTransactions.compensatesId, original.id))
          .limit(1);
        if (earlier) throw fail("This hand-over is already cancelled");
        const now = new Date();
        await tx.insert(sampleTransactions).values({
          ...original,
          id: reversalId,
          transactionType: "adjustment",
          fromUserId: null,
          toUserId: original.fromUserId,
          overLimit: false,
          note: input.reason,
          compensatesId: original.id,
          occurredAt: now,
          createdAt: now,
          createdBy: scope.userId,
        });
      });
      await audit(
        scope,
        reversalId,
        "sample.handover_cancelled",
        { handoverId: input.id },
        input.reason
      );
      return { success: true } as const;
    }),

  rules: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await getDb();
    if (!db) return { signatureRequired: true, limits: [] };
    const [required, limits] = await Promise.all([
      signatureRequired(db, scope.tenantId),
      db
        .select()
        .from(sampleLimits)
        .where(
          and(
            eq(sampleLimits.tenantId, scope.tenantId),
            eq(sampleLimits.status, "active")
          )
        )
        .orderBy(sampleLimits.productName),
    ]);
    return { signatureRequired: required, limits };
  }),
  /** An empty product name sets the limit for every product without its own. */
  setLimit: tenantRoleProcedure(managers)
    .input(
      z.object({
        productName: z.string().trim().max(255),
        maxQuantity: z.number().int().min(0).max(100_000),
        periodDays: z.union([z.literal(30), z.literal(90), z.literal(365)]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const { productName, ...rule } = input;
      await (
        await database()
      )
        .insert(sampleLimits)
        .values({
          id: randomUUID(),
          tenantId: scope.tenantId,
          ...input,
          createdBy: scope.userId,
        })
        .onDuplicateKeyUpdate({ set: { ...rule, status: "active" } });
      await audit(
        scope,
        scope.tenantId,
        "sample.limit_set",
        { productName, ...rule },
        "Sample limit set",
        "status_change"
      );
      return { success: true } as const;
    }),
  dropLimit: tenantRoleProcedure(managers)
    .input(z.object({ id }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const [result] = await (
        await database()
      )
        .update(sampleLimits)
        .set({ status: "inactive" })
        .where(
          and(
            eq(sampleLimits.tenantId, scope.tenantId),
            eq(sampleLimits.id, input.id)
          )
        );
      if (!result.affectedRows) throw fail("Limit not found");
      await audit(
        scope,
        input.id,
        "sample.limit_removed",
        { status: "inactive" },
        "Sample limit removed",
        "status_change"
      );
      return { success: true } as const;
    }),
  setSignatureRequired: tenantRoleProcedure(["admin"])
    .input(z.object({ required: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await (
        await database()
      )
        .update(tenants)
        .set({ sampleSignatureRequired: input.required })
        .where(eq(tenants.id, scope.tenantId));
      await audit(
        scope,
        scope.tenantId,
        "sample.signature_rule_changed",
        input,
        "Whether the doctor must sign for samples was changed",
        "status_change"
      );
      return { success: true } as const;
    }),
});
