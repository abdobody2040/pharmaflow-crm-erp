import { randomUUID } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  accountSalesTerms,
  collectionFollowUps,
  salesOrders,
  users,
} from "../../drizzle/schema";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { companyCurrency } from "../services/currency";
import { audit, businessDay, database, fail } from "../services/records";
import { router, tenantRoleProcedure } from "../_core/trpc";

const id = z.string().uuid();

/** Representatives follow up only the customers they sold to. */
async function assertCustomer(scope: TenantScope, accountId: string) {
  const db = await database();
  const own =
    scope.role === "rep"
      ? await db
          .select({ id: salesOrders.id })
          .from(salesOrders)
          .where(
            and(
              eq(salesOrders.tenantId, scope.tenantId),
              eq(salesOrders.accountId, accountId),
              eq(salesOrders.createdBy, scope.userId)
            )
          )
          .limit(1)
      : await db
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(
              eq(accounts.tenantId, scope.tenantId),
              eq(accounts.id, accountId)
            )
          )
          .limit(1);
  if (!own.length) throw fail("Customer not found", "NOT_FOUND");
  return db;
}

export const creditRouter = router({
  setTerms: tenantRoleProcedure(["admin", "manager"])
    .input(
      z.object({
        accountId: id,
        creditLimit: z
          .number()
          .min(0)
          .max(999_999_999)
          .multipleOf(0.01)
          .nullable(),
        paymentDays: z.number().int().min(0).max(365).nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await assertCustomer(scope, input.accountId);
      const values = {
        creditLimit: input.creditLimit?.toFixed(2) ?? null,
        creditCurrency:
          input.creditLimit === null
            ? null
            : await companyCurrency(scope.tenantId),
        paymentDays: input.paymentDays,
        updatedBy: scope.userId,
      };
      await db
        .insert(accountSalesTerms)
        .values({
          accountId: input.accountId,
          tenantId: scope.tenantId,
          ...values,
        })
        .onDuplicateKeyUpdate({ set: values });
      await audit(
        scope,
        "account",
        input.accountId,
        "account.credit_changed",
        values,
        "Customer's credit limit or payment days changed",
        "status_change"
      );
      return { success: true } as const;
    }),
  followUp: tenantRoleProcedure(["admin", "manager", "rep", "accountant"])
    .input(
      z.object({
        accountId: id,
        channel: z.enum(["call", "visit", "whatsapp", "email", "other"]),
        note: z.string().trim().min(2).max(2000),
        promisedDate: z.string().date().nullable(),
        nextFollowUpOn: z.string().date(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await assertCustomer(scope, input.accountId);
      if (input.nextFollowUpOn <= businessDay())
        throw fail("Choose a later day for the next reminder");
      const followUpId = randomUUID();
      await db.insert(collectionFollowUps).values({
        id: followUpId,
        tenantId: scope.tenantId,
        ...input,
        createdAt: new Date(),
        createdBy: scope.userId,
      });
      await audit(
        scope,
        "account",
        input.accountId,
        "account.collection_follow_up",
        // The note may hold personal details, and this trail can never be erased.
        { followUpId, ...input, note: undefined },
        "Customer asked to pay"
      );
      return { id: followUpId };
    }),
  history: tenantRoleProcedure(["admin", "manager", "rep", "exec", "accountant"])
    .input(z.object({ accountId: id }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      return (await database())
        .select({
          id: collectionFollowUps.id,
          channel: collectionFollowUps.channel,
          note: collectionFollowUps.note,
          promisedDate: collectionFollowUps.promisedDate,
          nextFollowUpOn: collectionFollowUps.nextFollowUpOn,
          createdAt: collectionFollowUps.createdAt,
          byName: users.name,
        })
        .from(collectionFollowUps)
        .innerJoin(users, eq(users.id, collectionFollowUps.createdBy))
        .where(
          and(
            eq(collectionFollowUps.tenantId, scope.tenantId),
            eq(collectionFollowUps.accountId, input.accountId),
            // As with sales, representatives see only what they did themselves.
            scope.role === "rep"
              ? eq(collectionFollowUps.createdBy, scope.userId)
              : undefined
          )
        )
        .orderBy(desc(collectionFollowUps.createdAt))
        .limit(50);
    }),
});
