import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { journalEntries, productCosts, tenants } from "../../drizzle/schema";
import { companyCurrencies } from "../../shared/currency";
import { appendAuditEvent } from "../db";
import { resolveTenantScope } from "../security/access";
import { inCompanyLock } from "../services/companyLock";
import { companyCurrency } from "../services/currency";
import { router, tenantRoleProcedure } from "../_core/trpc";

const everyone = ["admin", "manager", "rep", "hr", "exec", "accountant"] as const;

export const companyRouter = router({
  settings: tenantRoleProcedure(everyone).query(async ({ ctx }) => ({
    currency: await companyCurrency(resolveTenantScope(ctx.user!).tenantId),
  })),
  setCurrency: tenantRoleProcedure(["admin"])
    .input(z.object({ currency: z.enum(companyCurrencies) }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const before = await companyCurrency(scope.tenantId);
      if (before === input.currency) return input;
      await inCompanyLock(scope.tenantId, async tx => {
        // Stock is valued and the books are kept in one currency from the first day.
        const [started] = await tx
          .select({ id: productCosts.id })
          .from(productCosts)
          .where(eq(productCosts.tenantId, scope.tenantId))
          .limit(1);
        const [entered] = await tx
          .select({ id: journalEntries.id })
          .from(journalEntries)
          .where(eq(journalEntries.tenantId, scope.tenantId))
          .limit(1);
        if (started || entered)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "The currency cannot change after the accounts or product costs have started.",
          });
        await tx
          .update(tenants)
          .set({ currency: input.currency })
          .where(eq(tenants.id, scope.tenantId));
      });
      await appendAuditEvent({
        tenantId: scope.tenantId,
        actorUserId: scope.userId,
        entityType: "tenant",
        entityId: scope.tenantId,
        eventType: "tenant.currency_changed",
        operation: "status_change",
        oldValue: { currency: before },
        newValue: input,
        reason: "Company currency changed by an administrator",
      });
      return input;
    }),
});
