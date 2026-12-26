import { eq } from "drizzle-orm";
import { z } from "zod";
import { tenants } from "../../drizzle/schema";
import { companyCurrencies } from "../../shared/currency";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope } from "../security/access";
import { companyCurrency } from "../services/currency";
import { router, tenantRoleProcedure } from "../_core/trpc";

const everyone = ["admin", "manager", "rep", "hr", "exec"] as const;

export const companyRouter = router({
  settings: tenantRoleProcedure(everyone).query(async ({ ctx }) => ({
    currency: await companyCurrency(resolveTenantScope(ctx.user!).tenantId),
  })),
  setCurrency: tenantRoleProcedure(["admin"])
    .input(z.object({ currency: z.enum(companyCurrencies) }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      const before = await companyCurrency(scope.tenantId);
      if (before === input.currency) return input;
      await db
        .update(tenants)
        .set({ currency: input.currency })
        .where(eq(tenants.id, scope.tenantId));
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
