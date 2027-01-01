import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, like, lte } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  plannedVisits,
  products,
  repLocationConsents,
  repLocationEvents,
  repShifts,
  repSyncOperations,
  sampleTransactions,
} from "../../drizzle/schema";
import { appendAuditEvent, createVisit, getDb } from "../db";
import { resolveTenantScope } from "../security/access";
import {
  calendarFeedIsActive,
  createCalendarFeed,
  turnOffCalendarFeed,
} from "../services/calendarFeed";
import { evaluateLocationGeofences } from "../services/geofence";
import { autoMarkAttendance } from "../services/attendance";
import { router, tenantRoleProcedure } from "../_core/trpc";

const repRoles = ["admin", "manager", "rep"] as const;
const DAY = 86_400_000;
/** MySQL stores whole seconds, so a point taken as a shift starts or ends may look just outside it. */
const CLOCK_TOLERANCE = 2_000;
type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Connection = Pick<Database, "select" | "insert" | "update">;

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });
const isDuplicate = (error: any) =>
  (error?.cause ?? error)?.code === "ER_DUP_ENTRY";
export const cadenceFor = (nearPlannedStop: boolean) =>
  nearPlannedStop ? 15 : 60;

async function appliedSync(
  scope: ReturnType<typeof resolveTenantScope>,
  clientMutationId: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return (
    await db
      .select()
      .from(repSyncOperations)
      .where(
        and(
          eq(repSyncOperations.tenantId, scope.tenantId),
          eq(repSyncOperations.repUserId, scope.userId),
          eq(repSyncOperations.clientMutationId, clientMutationId)
        )
      )
      .limit(1)
  )[0];
}

async function recordSync(
  scope: ReturnType<typeof resolveTenantScope>,
  clientMutationId: string,
  operationType: "visit" | "sample" | "location",
  operationPayload: unknown,
  connection?: Connection
) {
  const db = connection ?? (await getDb());
  if (!db) throw new Error("Database unavailable");
  await db.insert(repSyncOperations).values({
    id: randomUUID(),
    tenantId: scope.tenantId,
    repUserId: scope.userId,
    clientMutationId,
    operationType,
    operationPayload,
    status: "applied",
    createdBy: scope.userId,
  });
}

async function ownPlannedVisit(
  scope: ReturnType<typeof resolveTenantScope>,
  id: string,
  db: Connection
) {
  const [plan] = await db
    .select({ id: plannedVisits.id, cyclePlanId: plannedVisits.cyclePlanId })
    .from(plannedVisits)
    .where(
      and(
        eq(plannedVisits.tenantId, scope.tenantId),
        eq(plannedVisits.repUserId, scope.userId),
        eq(plannedVisits.id, id)
      )
    )
    .limit(1);
  return plan;
}

async function completePlannedVisit(
  scope: ReturnType<typeof resolveTenantScope>,
  id: string,
  db: Connection
) {
  await db
    .update(plannedVisits)
    .set({ status: "completed" })
    .where(
      and(eq(plannedVisits.tenantId, scope.tenantId), eq(plannedVisits.id, id))
    );
}

/** Records and customers are never deleted, so an unknown id is another company's or a mistake. */
async function ownAccountId(
  scope: ReturnType<typeof resolveTenantScope>,
  id: string,
  db: Connection
) {
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.tenantId, scope.tenantId), eq(accounts.id, id)))
    .limit(1);
  return account?.id;
}

export const repRouter = router({
  /** A private address that shows the person's planned visits in Google Calendar or Outlook. */
  calendar: router({
    status: tenantRoleProcedure(repRoles).query(async ({ ctx }) => ({
      active: await calendarFeedIsActive(resolveTenantScope(ctx.user!)),
    })),
    create: tenantRoleProcedure(repRoles).mutation(async ({ ctx }) => ({
      path: await createCalendarFeed(resolveTenantScope(ctx.user!)),
    })),
    turnOff: tenantRoleProcedure(repRoles).mutation(async ({ ctx }) => {
      await turnOffCalendarFeed(resolveTenantScope(ctx.user!));
      return { success: true } as const;
    }),
  }),
  /** What the mobile app keeps on the phone, so visits can be recorded without a connection. */
  offlineCopy: tenantRoleProcedure(repRoles).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await getDb();
    if (!db) return { plan: [], accounts: [], products: [] };
    const now = Date.now();
    const [plan, customers, productNames] = await Promise.all([
      db
        .select({
          plannedVisitId: plannedVisits.id,
          accountId: accounts.id,
          accountName: accounts.name,
          plannedStartAt: plannedVisits.plannedStartAt,
          priority: plannedVisits.priority,
          objective: plannedVisits.objective,
        })
        .from(plannedVisits)
        .innerJoin(accounts, eq(plannedVisits.accountId, accounts.id))
        .where(
          and(
            eq(plannedVisits.tenantId, scope.tenantId),
            eq(plannedVisits.repUserId, scope.userId),
            eq(plannedVisits.status, "planned"),
            gte(plannedVisits.plannedStartAt, new Date(now - 30 * DAY)),
            lte(plannedVisits.plannedStartAt, new Date(now + 14 * DAY))
          )
        )
        .orderBy(asc(plannedVisits.plannedStartAt))
        .limit(500),
      db
        .select({
          id: accounts.id,
          name: accounts.name,
          accountType: accounts.accountType,
          specialty: accounts.specialty,
        })
        .from(accounts)
        .where(
          and(
            eq(accounts.tenantId, scope.tenantId),
            eq(accounts.status, "active")
          )
        )
        .orderBy(asc(accounts.name))
        .limit(5000),
      ctx.features.includes("sales")
        ? db
            .select({ name: products.name })
            .from(products)
            .where(
              and(
                eq(products.tenantId, scope.tenantId),
                eq(products.status, "active")
              )
            )
            .orderBy(asc(products.name))
            .limit(500)
        : [],
    ]);
    return {
      plan,
      accounts: customers,
      products: productNames.map(product => product.name),
    };
  }),
  dailyPlan: tenantRoleProcedure(repRoles).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await getDb();
    if (!db) return [];
    return db
      .select({ plan: plannedVisits, account: accounts })
      .from(plannedVisits)
      .leftJoin(accounts, eq(plannedVisits.accountId, accounts.id))
      .where(
        and(
          eq(plannedVisits.tenantId, scope.tenantId),
          eq(plannedVisits.repUserId, scope.userId),
          eq(plannedVisits.status, "planned")
        )
      )
      .orderBy(plannedVisits.plannedStartAt)
      .limit(100);
  }),
  hcpLookup: tenantRoleProcedure(repRoles)
    .input(
      z.object({ query: z.string().trim().max(255).optional() }).optional()
    )
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await getDb();
      if (!db) return [];
      return db
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.tenantId, scope.tenantId),
            eq(accounts.status, "active"),
            input?.query ? like(accounts.name, `%${input.query}%`) : undefined
          )
        )
        .orderBy(desc(accounts.updatedAt))
        .limit(100);
    }),
  shift: router({
    current: tenantRoleProcedure(repRoles).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await getDb();
      if (!db) return null;
      return (
        (
          await db
            .select()
            .from(repShifts)
            .where(
              and(
                eq(repShifts.tenantId, scope.tenantId),
                eq(repShifts.repUserId, scope.userId),
                eq(repShifts.status, "active")
              )
            )
            .limit(1)
        )[0] ?? null
      );
    }),
    consent: tenantRoleProcedure(repRoles)
      .input(
        z.object({
          policyVersion: z.string().min(1).max(64),
          retentionDays: z.number().int().min(1).max(3650),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        await db.insert(repLocationConsents).values({
          id,
          tenantId: scope.tenantId,
          repUserId: scope.userId,
          ...input,
          status: "consented",
          consentedAt: new Date(),
          createdBy: scope.userId,
        });
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "rep_location_consent",
          entityId: id,
          eventType: "rep.location_consent_recorded",
          operation: "create",
          oldValue: null,
          newValue: input,
          reason: "Rep explicitly consented to active-shift location tracking",
        });
        return { id };
      }),
    start: tenantRoleProcedure(repRoles)
      .input(z.object({ consentId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const [consent] = await db
          .select()
          .from(repLocationConsents)
          .where(
            and(
              eq(repLocationConsents.id, input.consentId),
              eq(repLocationConsents.tenantId, scope.tenantId),
              eq(repLocationConsents.repUserId, scope.userId),
              eq(repLocationConsents.status, "consented")
            )
          )
          .limit(1);
        if (!consent)
          throw new Error(
            "An active tracking consent is required to start a shift"
          );
        const existing = (
          await db
            .select()
            .from(repShifts)
            .where(
              and(
                eq(repShifts.tenantId, scope.tenantId),
                eq(repShifts.repUserId, scope.userId),
                eq(repShifts.status, "active")
              )
            )
            .limit(1)
        )[0];
        if (existing) return { id: existing.id, alreadyActive: true };
        const id = randomUUID();
        await db.insert(repShifts).values({
          id,
          tenantId: scope.tenantId,
          repUserId: scope.userId,
          consentId: input.consentId,
          startedAt: new Date(),
          status: "active",
          createdBy: scope.userId,
        });
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "rep_shift",
          entityId: id,
          eventType: "rep.shift_started",
          operation: "create",
          oldValue: null,
          newValue: { consentId: input.consentId },
          reason: "Rep explicitly started a tracked shift",
        });
        return { id, alreadyActive: false };
      }),
    /** The app may send the stop later, so it says when tracking really ended. */
    stop: tenantRoleProcedure(repRoles)
      .input(
        z.object({ shiftId: z.string().uuid(), endedAt: z.date() }).optional()
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const [shift] = await db
          .select()
          .from(repShifts)
          .where(
            and(
              eq(repShifts.tenantId, scope.tenantId),
              eq(repShifts.repUserId, scope.userId),
              eq(repShifts.status, "active"),
              input && eq(repShifts.id, input.shiftId)
            )
          )
          .limit(1);
        if (!shift) return { stopped: false };
        const now = new Date();
        const endedAt =
          input && input.endedAt >= shift.startedAt && input.endedAt < now
            ? input.endedAt
            : now;
        await db
          .update(repShifts)
          .set({ status: "ended", endedAt })
          .where(
            and(
              eq(repShifts.id, shift.id),
              eq(repShifts.tenantId, scope.tenantId)
            )
          );
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "rep_shift",
          entityId: shift.id,
          eventType: "rep.shift_stopped",
          operation: "status_change",
          oldValue: { status: "active" },
          newValue: { status: "ended" },
          reason: "Rep explicitly stopped location tracking",
        });
        return { stopped: true };
      }),
  }),
  location: tenantRoleProcedure(repRoles)
    .input(
      z.object({
        clientMutationId: z.string().uuid(),
        shiftId: z.string().uuid(),
        latitude: z.string().regex(/^-?\d{1,2}(\.\d+)?$/),
        longitude: z.string().regex(/^-?\d{1,3}(\.\d+)?$/),
        accuracyMeters: z.number().int().nonnegative().optional(),
        nearPlannedStop: z.boolean(),
        capturedAt: z.date(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const prior = await appliedSync(scope, input.clientMutationId);
      if (prior) return { applied: false, idempotent: true };
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      const [shift] = await db
        .select()
        .from(repShifts)
        .where(
          and(
            eq(repShifts.id, input.shiftId),
            eq(repShifts.tenantId, scope.tenantId),
            eq(repShifts.repUserId, scope.userId)
          )
        )
        .limit(1);
      // A point taken without a connection may arrive after the shift ended.
      const duringShift =
        shift?.tenantId === scope.tenantId &&
        (shift.status === "active" ||
          (shift.endedAt !== null &&
            input.capturedAt.getTime() >=
              shift.startedAt.getTime() - CLOCK_TOLERANCE &&
            input.capturedAt.getTime() <=
              shift.endedAt.getTime() + CLOCK_TOLERANCE));
      if (!duringShift)
        throw fail(
          "Location capture is permitted only during the active shift"
        );
      const cadenceSeconds = cadenceFor(input.nearPlannedStop);
      const id = randomUUID();
      await db.insert(repLocationEvents).values({
        id,
        tenantId: scope.tenantId,
        shiftId: input.shiftId,
        repUserId: scope.userId,
        latitude: input.latitude,
        longitude: input.longitude,
        accuracyMeters: input.accuracyMeters ?? null,
        cadenceSeconds,
        nearPlannedStop: input.nearPlannedStop ? 1 : 0,
        capturedAt: input.capturedAt,
        createdBy: scope.userId,
      });
      const geofenceEventIds = await evaluateLocationGeofences(scope, {
        id,
        shiftId: input.shiftId,
        latitude: Number(input.latitude),
        longitude: Number(input.longitude),
        capturedAt: input.capturedAt,
      });
      const attendance = await autoMarkAttendance(scope, {
        id,
        latitude: Number(input.latitude),
        longitude: Number(input.longitude),
        capturedAt: input.capturedAt,
      });
      await recordSync(scope, input.clientMutationId, "location", {
        eventId: id,
        cadenceSeconds,
        geofenceEventIds,
        attendanceId: attendance?.id ?? null,
      });
      await appendAuditEvent({
        tenantId: scope.tenantId,
        actorUserId: scope.userId,
        entityType: "rep_location_event",
        entityId: id,
        eventType: "rep.location_recorded",
        operation: "create",
        oldValue: null,
        newValue: {
          shiftId: input.shiftId,
          cadenceSeconds,
          nearPlannedStop: input.nearPlannedStop,
          geofenceEventIds,
          attendanceId: attendance?.id ?? null,
        },
        reason: "Active-shift location telemetry",
      });
      return {
        applied: true,
        idempotent: false,
        id,
        cadenceSeconds,
        geofenceEventIds,
        attendance,
      };
    }),
  syncVisit: tenantRoleProcedure(repRoles)
    .input(
      z.object({
        clientMutationId: z.string().uuid(),
        accountName: z.string().trim().min(2).max(255),
        accountId: z.string().uuid().optional(),
        plannedVisitId: z.string().uuid().optional(),
        objective: z.string().trim().min(2).max(5000),
        productsDiscussed: z
          .array(z.string().trim().min(1).max(120))
          .min(1)
          .max(40),
        sampleTransactionIds: z.array(z.string().uuid()).max(100).optional(),
        nextSteps: z.string().trim().max(5000).optional(),
        occurredAt: z.date(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const prior = await appliedSync(scope, input.clientMutationId);
      if (prior) return { applied: false, idempotent: true };
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      const visitId = randomUUID();
      const audits: Parameters<typeof appendAuditEvent>[0][] = [];
      try {
        await db.transaction(async tx => {
          // First, so a repeated send waits here and is refused instead of saving the visit twice.
          await recordSync(
            scope,
            input.clientMutationId,
            "visit",
            { visitId },
            tx
          );
          // An unknown plan or customer must not block a visit that already happened offline.
          const plan = input.plannedVisitId
            ? await ownPlannedVisit(scope, input.plannedVisitId, tx)
            : undefined;
          const accountId = input.accountId
            ? await ownAccountId(scope, input.accountId, tx)
            : undefined;
          await createVisit(
            scope,
            {
              ...input,
              accountId,
              plannedVisitId: plan?.id,
              cyclePlanId: plan?.cyclePlanId,
            },
            {
              id: visitId,
              db: tx,
              // Written below: it uses its own connection.
              appendAudit: async event => {
                audits.push(event);
              },
            }
          );
          if (plan) await completePlannedVisit(scope, plan.id, tx);
        });
      } catch (error) {
        if (isDuplicate(error)) return { applied: false, idempotent: true };
        throw error;
      }
      for (const event of audits) await appendAuditEvent(event);
      return { applied: true, idempotent: false, id: visitId };
    }),
  sampleCheckout: tenantRoleProcedure(repRoles)
    .input(
      z.object({
        clientMutationId: z.string().uuid(),
        productName: z.string().min(1).max(255),
        lotNumber: z.string().min(1).max(128),
        expiryDate: z.date(),
        quantity: z
          .string()
          .regex(/^\d{1,9}(\.\d{1,3})?$/)
          .refine(value => Number(value) > 0),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const prior = await appliedSync(scope, input.clientMutationId);
      if (prior) return { applied: false, idempotent: true };
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      const id = randomUUID();
      await db.insert(sampleTransactions).values({
        id,
        tenantId: scope.tenantId,
        transactionType: "allocation",
        productName: input.productName,
        lotNumber: input.lotNumber,
        expiryDate: input.expiryDate,
        quantity: input.quantity,
        toUserId: scope.userId,
        occurredAt: new Date(),
        status: "recorded",
        createdBy: scope.userId,
      });
      await recordSync(scope, input.clientMutationId, "sample", {
        sampleTransactionId: id,
      });
      await appendAuditEvent({
        tenantId: scope.tenantId,
        actorUserId: scope.userId,
        entityType: "sample_transaction",
        entityId: id,
        eventType: "rep.sample_checked_out",
        operation: "create",
        oldValue: null,
        newValue: {
          productName: input.productName,
          lotNumber: input.lotNumber,
          quantity: input.quantity,
        },
        reason: "Rep sample inventory check-out",
      });
      return { applied: true, idempotent: false, id };
    }),
  sampleInventory: tenantRoleProcedure(repRoles).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await getDb();
    if (!db) return [];
    return db
      .select()
      .from(sampleTransactions)
      .where(
        and(
          eq(sampleTransactions.tenantId, scope.tenantId),
          eq(sampleTransactions.toUserId, scope.userId)
        )
      )
      .orderBy(desc(sampleTransactions.occurredAt))
      .limit(200);
  }),
});
