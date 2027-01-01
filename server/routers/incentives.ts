import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  incentivePlans,
  incentiveResults,
  products,
  repTargets,
  users,
} from "../../drizzle/schema";
import type { Feature } from "../../shared/features";
import {
  isPeriodStart,
  measures,
  nextPeriod,
  periodAt,
  periodRange,
  planPeriodList,
  planPeriods,
  planTermsSchema,
  type PlanTerms,
} from "../../shared/incentives";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import { companyCurrency } from "../services/currency";
import {
  approvedResults,
  liveResults,
  periodResults,
  type Plan,
} from "../services/incentives";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const readers = ["admin", "manager", "exec"] as const;
const id = z.string().uuid();
const day = z.string().date();
const planAndPeriod = z.object({ planId: id, period: day });

const fail = (
  message: string,
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" = "BAD_REQUEST"
) => new TRPCError({ code, message });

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
  oldValue: unknown,
  newValue: unknown,
  reason: string
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType: "incentive_plan",
    entityId,
    eventType,
    operation: oldValue === null ? "create" : "status_change",
    oldValue,
    newValue,
    reason,
  });

async function findPlan(tx: Transaction, scope: TenantScope, planId: string) {
  const [plan] = await tx
    .select()
    .from(incentivePlans)
    .where(
      and(
        eq(incentivePlans.tenantId, scope.tenantId),
        eq(incentivePlans.id, planId)
      )
    )
    .limit(1);
  if (!plan) throw fail("Plan not found", "NOT_FOUND");
  return plan;
}

const assertPeriod = (plan: Plan, period: string) => {
  if (!planPeriodList(plan, new Date()).includes(period))
    throw fail("Choose one of the plan's periods");
};

/** Refuses goals from closed features and names that belong to another company. */
async function assertTerms(
  tx: Transaction,
  scope: TenantScope,
  terms: PlanTerms,
  open: readonly Feature[]
) {
  const used = terms.goals.map(goal => goal.measure);
  if (terms.rule.method === "commission") used.push(terms.rule.base);
  if (used.some(name => !open.includes(measures[name].feature)))
    throw fail("A goal needs a feature that is not open for your company");
  const productIds = Array.from(
    new Set(terms.goals.flatMap(goal => goal.productId ?? []))
  );
  if (productIds.length) {
    const found = await tx
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.tenantId, scope.tenantId),
          inArray(products.id, productIds)
        )
      );
    if (found.length !== productIds.length)
      throw fail("Choose a product from the list");
  }
  const people = Array.from(new Set(terms.repUserIds ?? []));
  if (people.length) {
    const found = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.tenantId, scope.tenantId),
          eq(users.role, "rep"),
          inArray(users.id, people)
        )
      );
    if (found.length !== people.length)
      throw fail("Choose representatives from the list");
  }
}

export const incentivesRouter = router({
  plans: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const plans = await (
        await database()
      )
        .select()
        .from(incentivePlans)
        .where(eq(incentivePlans.tenantId, scope.tenantId))
        .orderBy(desc(incentivePlans.createdAt));
      const now = new Date();
      return plans.map(plan => ({
        ...plan,
        currentPeriod: periodAt(now, plan.period),
        periods: planPeriodList(plan, now),
      }));
    }),
    /** What the plan form offers. */
    choices: tenantRoleProcedure(managers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      return {
        currency: await companyCurrency(scope.tenantId),
        reps: await db
          .select({
            id: users.id,
            name: sql<string>`COALESCE(${users.name}, ${users.email})`,
            status: users.status,
          })
          .from(users)
          .where(and(eq(users.tenantId, scope.tenantId), eq(users.role, "rep")))
          .orderBy(users.name),
        products: ctx.features.includes("sales")
          ? await db
              .select({
                id: products.id,
                name: products.name,
                status: products.status,
              })
              .from(products)
              .where(eq(products.tenantId, scope.tenantId))
              .orderBy(products.name)
          : [],
      };
    }),
    create: tenantRoleProcedure(managers)
      .input(
        z.object({
          /** Made by the browser once per form, so sending it twice adds one plan. */
          id,
          period: z.enum(planPeriods),
          firstPeriod: day,
          terms: planTermsSchema,
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (!isPeriodStart(input.firstPeriod, input.period))
          throw fail("Choose the month or quarter that the plan starts in");
        const currency = await companyCurrency(scope.tenantId);
        const added = await inCompanyLock(scope.tenantId, async tx => {
          const [saved] = await tx
            .select({ tenantId: incentivePlans.tenantId })
            .from(incentivePlans)
            .where(eq(incentivePlans.id, input.id));
          if (saved?.tenantId === scope.tenantId) return false;
          if (saved) throw fail("Plan not found", "NOT_FOUND");
          await assertTerms(tx, scope, input.terms, ctx.features);
          await tx.insert(incentivePlans).values({
            ...input,
            tenantId: scope.tenantId,
            currency,
            createdBy: scope.userId,
          });
          return true;
        });
        if (added)
          await audit(
            scope,
            input.id,
            "incentive_plan.created",
            null,
            { ...input, currency },
            "Incentive plan created"
          );
        return { id: input.id };
      }),
    /** Applies to every period that is not approved yet. */
    update: tenantRoleProcedure(managers)
      .input(z.object({ id, terms: planTermsSchema }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const { before, terms } = await inCompanyLock(
          scope.tenantId,
          async tx => {
            const plan = await findPlan(tx, scope, input.id);
            await assertTerms(tx, scope, input.terms, ctx.features);
            // Personal targets belong to a goal id, so a goal that now measures
            // something else gets a new one.
            const goals = input.terms.goals.map(goal => {
              const old = plan.terms.goals.find(item => item.id === goal.id);
              return old &&
                (old.measure !== goal.measure ||
                  old.productId !== goal.productId)
                ? { ...goal, id: randomUUID() }
                : goal;
            });
            const terms = { ...input.terms, goals };
            await tx
              .update(incentivePlans)
              .set({ terms })
              .where(eq(incentivePlans.id, plan.id));
            return { before: plan.terms, terms };
          }
        );
        await audit(
          scope,
          input.id,
          "incentive_plan.updated",
          before,
          terms,
          "Incentive plan changed"
        );
        return { success: true } as const;
      }),
    /** The last period the plan pays for; null lets it go on. */
    stop: tenantRoleProcedure(managers)
      .input(z.object({ id, lastPeriod: day.nullable() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const before = await inCompanyLock(scope.tenantId, async tx => {
          const plan = await findPlan(tx, scope, input.id);
          if (input.lastPeriod) {
            if (!isPeriodStart(input.lastPeriod, plan.period))
              throw fail("Choose one of the plan's periods");
            const [later] = await tx
              .select({ id: incentiveResults.id })
              .from(incentiveResults)
              .where(
                and(
                  eq(incentiveResults.planId, plan.id),
                  eq(incentiveResults.status, "approved"),
                  gt(incentiveResults.period, input.lastPeriod)
                )
              )
              .limit(1);
            if (later)
              throw fail("Incentives were already approved for a later period");
          }
          await tx
            .update(incentivePlans)
            .set({ lastPeriod: input.lastPeriod })
            .where(eq(incentivePlans.id, plan.id));
          return plan.lastPeriod;
        });
        await audit(
          scope,
          input.id,
          input.lastPeriod
            ? "incentive_plan.stopped"
            : "incentive_plan.resumed",
          { lastPeriod: before },
          { lastPeriod: input.lastPeriod },
          "Incentive plan period changed"
        );
        return { success: true } as const;
      }),
  }),

  results: router({
    period: tenantRoleProcedure(readers)
      .input(planAndPeriod)
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
        return db.transaction(async tx => {
          const plan = await findPlan(tx, scope, input.planId);
          assertPeriod(plan, input.period);
          const results = await periodResults(tx, plan, input.period);
          return {
            ...results,
            currency: plan.currency,
            ended:
              periodRange(input.period, plan.period).to.getTime() <= Date.now(),
          };
        });
      }),
    setTargets: tenantRoleProcedure(managers)
      .input(
        planAndPeriod.extend({
          repUserId: z.number().int().positive(),
          targets: z
            .array(
              z.object({
                goalId: id,
                /** Null goes back to the plan's target. */
                target: z
                  .number()
                  .positive()
                  .max(99_999_999)
                  .multipleOf(0.01)
                  .nullable(),
              })
            )
            .min(1)
            .max(8),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const plan = await findPlan(tx, scope, input.planId);
          assertPeriod(plan, input.period);
          if ((await approvedResults(tx, plan, input.period)).length)
            throw fail("This period is already approved");
          const goalIds = plan.terms.goals.map(goal => goal.id);
          if (input.targets.some(row => !goalIds.includes(row.goalId)))
            throw fail("The plan's goals changed. Open the targets again.");
          const people = await liveResults(
            tx,
            plan,
            input.period,
            input.repUserId
          );
          if (!people.length)
            throw fail("Choose a representative from this plan");
          for (const { goalId, target } of input.targets) {
            const value = {
              target: target === null ? null : target.toFixed(2),
              updatedBy: scope.userId,
            };
            await tx
              .insert(repTargets)
              .values({
                ...value,
                tenantId: scope.tenantId,
                planId: plan.id,
                repUserId: input.repUserId,
                period: input.period,
                goalId,
              })
              .onDuplicateKeyUpdate({ set: value });
          }
        });
        await audit(
          scope,
          input.planId,
          "incentive_targets.changed",
          null,
          input,
          "Personal targets changed"
        );
        return { success: true } as const;
      }),
    approve: tenantRoleProcedure(managers)
      .input(
        planAndPeriod.extend({
          /** The total the person saw; other figures by now are refused, not approved. */
          total: z.number().min(0),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const total = await inCompanyLock(scope.tenantId, async tx => {
          const plan = await findPlan(tx, scope, input.planId);
          assertPeriod(plan, input.period);
          if (periodRange(input.period, plan.period).to.getTime() > Date.now())
            throw fail("Approve a period after it ends");
          if ((await approvedResults(tx, plan, input.period)).length)
            throw fail("This period is already approved");
          const rows = await liveResults(tx, plan, input.period);
          if (!rows.length) throw fail("There is nobody to approve");
          const total = rows
            .reduce((sum, row) => sum + row.details.amount, 0)
            .toFixed(2);
          if (total !== input.total.toFixed(2))
            throw fail(
              "The figures changed since you opened them. Check them and approve again.",
              "CONFLICT"
            );
          await tx.insert(incentiveResults).values(
            rows.map(row => ({
              id: randomUUID(),
              tenantId: scope.tenantId,
              planId: plan.id,
              period: input.period,
              repUserId: row.repUserId,
              amount: row.details.amount.toFixed(2),
              currency: plan.currency,
              details: row.details,
              createdBy: scope.userId,
            }))
          );
          return total;
        });
        await audit(
          scope,
          input.planId,
          "incentives.approved",
          null,
          { period: input.period, total },
          "Incentives approved for a period"
        );
        return { total };
      }),
    cancelApproval: tenantRoleProcedure(["admin"])
      .input(
        planAndPeriod.extend({ reason: z.string().trim().min(5).max(500) })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const plan = await findPlan(tx, scope, input.planId);
          const [paid] = await tx
            .select({ id: incentiveResults.id })
            .from(incentiveResults)
            .where(
              and(
                eq(incentiveResults.planId, plan.id),
                eq(incentiveResults.period, input.period),
                eq(incentiveResults.status, "approved"),
                isNotNull(incentiveResults.payrollRunId)
              )
            )
            .limit(1);
          if (paid)
            throw fail(
              "These incentives are in an approved month of salaries. Cancel that month first."
            );
          const [result] = await tx
            .update(incentiveResults)
            .set({ status: "cancelled", cancelReason: input.reason })
            .where(
              and(
                eq(incentiveResults.planId, plan.id),
                eq(incentiveResults.period, input.period),
                eq(incentiveResults.status, "approved")
              )
            );
          if (!result.affectedRows) throw fail("This period is not approved");
        });
        await audit(
          scope,
          input.planId,
          "incentives.approval_cancelled",
          { period: input.period, status: "approved" },
          { period: input.period, status: "cancelled" },
          input.reason
        );
        return { success: true } as const;
      }),
  }),

  /** A representative's own targets and incentives, never anyone else's. */
  mine: tenantRoleProcedure(["rep"])
    .input(z.object({ month: day }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const now = new Date();
      if (
        !isPeriodStart(input.month, "month") ||
        input.month > nextPeriod(periodAt(now, "month"), "month")
      )
        throw fail("Choose a month from the list");
      const db = await database();
      return db.transaction(async tx => {
        const plans = await tx
          .select()
          .from(incentivePlans)
          .where(eq(incentivePlans.tenantId, scope.tenantId))
          .orderBy(incentivePlans.createdAt);
        const found = [];
        for (const plan of plans) {
          const months =
            plan.period === "month"
              ? 0
              : (Number(input.month.slice(5, 7)) - 1) % 3;
          const period = nextPeriod(input.month, "month", -months);
          if (
            period < plan.firstPeriod ||
            (plan.lastPeriod && period > plan.lastPeriod)
          )
            continue;
          const { rows, approvedAt } = await periodResults(
            tx,
            plan,
            period,
            scope.userId
          );
          if (!rows.length) continue;
          found.push({
            planId: plan.id,
            name: plan.terms.name,
            period,
            periodType: plan.period,
            currency: plan.currency,
            rule: plan.terms.rule,
            details: rows[0].details,
            approvedAt,
          });
        }
        return found;
      });
    }),
});
