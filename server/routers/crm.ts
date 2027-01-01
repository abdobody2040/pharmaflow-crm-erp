import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { z } from "zod";
import {
  accountAffiliations,
  accountCommercialSignals,
  accounts,
  contacts,
  cyclePlans,
  opportunities,
  plannedVisits,
  territories,
  users,
  visitLogs,
} from "../../drizzle/schema";
import {
  accountKey,
  accountTiers,
  accountTypes,
  importedAccount,
  maxImportRows,
} from "../../shared/accountImport";
import type { Feature } from "../../shared/features";
import { appendAuditEvent, getDb, getTenantUserById } from "../db";
import { resolveTenantScope } from "../security/access";
import { inCompanyLock } from "../services/companyLock";
import { router, tenantRoleProcedure } from "../_core/trpc";
import { visitProposalsRouter } from "./visitProposals";

const managerRoles = ["admin", "manager"] as const;
const readableRoles = ["admin", "manager", "rep", "exec"] as const;
export function opportunityStatusForStage(
  stage:
    | "qualification"
    | "discovery"
    | "proposal"
    | "negotiation"
    | "won"
    | "lost"
) {
  return stage === "won" ? "won" : stage === "lost" ? "lost" : "open";
}
const accountInput = z.object({
  accountType: z.enum(accountTypes),
  name: z.string().trim().min(2).max(255),
  specialty: z.string().trim().max(160).optional(),
  tier: z.enum(accountTiers).default("unclassified"),
  territoryId: z.string().uuid().optional(),
  email: z.string().email().optional(),
  phone: z.string().max(64).optional(),
  address: z.string().max(3000).optional(),
  /** Only connected systems send it; left out, the saved one stays. */
  externalReference: z.string().trim().min(1).max(128).nullish(),
});

const contactDetails = new Set([
  "email",
  "phone",
  "address",
  "externalReference",
]);

async function accountForTenant(tenantId: string, accountId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [row] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.id, accountId)))
    .limit(1);
  if (!row) throw new Error("CRM account not found in the active tenant");
  return row;
}

async function assertTerritory(tenantId: string, territoryId?: string) {
  if (!territoryId) return;
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [row] = await db
    .select({ id: territories.id })
    .from(territories)
    .where(
      and(eq(territories.tenantId, tenantId), eq(territories.id, territoryId))
    )
    .limit(1);
  if (!row) throw new Error("Choose a territory from your company");
}

const accountValues = (input: z.infer<typeof accountInput>) => ({
  ...input,
  specialty: input.specialty || null,
  territoryId: input.territoryId ?? null,
  email: input.email ?? null,
  phone: input.phone || null,
  address: input.address || null,
});

async function planForTenant(tenantId: string, cyclePlanId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [row] = await db
    .select({ id: cyclePlans.id })
    .from(cyclePlans)
    .where(
      and(eq(cyclePlans.tenantId, tenantId), eq(cyclePlans.id, cyclePlanId))
    )
    .limit(1);
  if (!row) throw new Error("Cycle plan not found in the active tenant");
}

async function assertActiveRep(tenantId: string, userId: number) {
  const employee = await getTenantUserById(tenantId, userId);
  if (employee?.role !== "rep" || employee.status !== "active")
    throw new Error("Choose an active representative from your company");
}

export const crmRouter = router({
  accounts: router({
    list: tenantRoleProcedure(readableRoles).query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db
        .select()
        .from(accounts)
        .where(eq(accounts.tenantId, resolveTenantScope(ctx.user!).tenantId))
        .orderBy(desc(accounts.updatedAt))
        .limit(10_000);
    }),
    create: tenantRoleProcedure(managerRoles)
      .input(accountInput)
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        await assertTerritory(scope.tenantId, input.territoryId);
        const id = randomUUID();
        await db.insert(accounts).values({
          id,
          tenantId: scope.tenantId,
          ...accountValues(input),
          createdBy: scope.userId,
        });
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "account",
          entityId: id,
          eventType: "account.created",
          operation: "create",
          oldValue: null,
          newValue: { name: input.name, accountType: input.accountType },
          reason: "CRM account created",
        });
        return { id };
      }),
    update: tenantRoleProcedure(managerRoles)
      .input(
        accountInput.extend({
          id: z.string().uuid(),
          status: z.enum(["active", "inactive", "archived"]),
        })
      )
      .mutation(async ({ ctx, input: { id, status, ...input } }) => {
        const scope = resolveTenantScope(ctx.user!);
        const before = await accountForTenant(scope.tenantId, id);
        await assertTerritory(scope.tenantId, input.territoryId);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const values = { ...accountValues(input), status };
        await db
          .update(accounts)
          .set(values)
          .where(
            and(eq(accounts.tenantId, scope.tenantId), eq(accounts.id, id))
          );
        const fields = Object.keys(values) as (keyof typeof values)[];
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "account",
          entityId: id,
          eventType: "account.updated",
          operation: "status_change",
          // This trail can never be erased, so contact details appear as "changed" only.
          oldValue: Object.fromEntries(
            fields
              .filter(key => !contactDetails.has(key))
              .map(key => [key, before[key]])
          ),
          newValue: Object.fromEntries(
            fields.flatMap(key =>
              !contactDetails.has(key)
                ? [[key, values[key]]]
                : before[key] === values[key]
                  ? []
                  : [[key, "changed"]]
            )
          ),
          reason: "CRM account updated",
        });
        return { success: true } as const;
      }),
    /** Saves the whole file or nothing; customers already registered are skipped. */
    import: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          accounts: z.array(importedAccount).min(1).max(maxImportRows),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const codes = Array.from(
          new Set(
            input.accounts.flatMap(row =>
              row.territoryCode ? [row.territoryCode.toLowerCase()] : []
            )
          )
        );
        const found = codes.length
          ? await db
              .select({ id: territories.id, code: territories.code })
              .from(territories)
              .where(
                and(
                  eq(territories.tenantId, scope.tenantId),
                  inArray(territories.code, codes)
                )
              )
          : [];
        const territoryIds = new Map(
          found.map(row => [row.code.toLowerCase(), row.id])
        );
        const unknownTerritoryRows = input.accounts
          .filter(
            row =>
              row.territoryCode &&
              !territoryIds.has(row.territoryCode.toLowerCase())
          )
          .map(row => row.row);
        if (unknownTerritoryRows.length)
          return { created: 0, skipped: 0, unknownTerritoryRows };

        const created = await inCompanyLock(scope.tenantId, async tx => {
          const existing = await tx
            .select({ name: accounts.name, accountType: accounts.accountType })
            .from(accounts)
            .where(eq(accounts.tenantId, scope.tenantId));
          const known = new Set(existing.map(accountKey));
          const rows = input.accounts.flatMap(
            ({ row: _row, territoryCode, ...account }) => {
              const key = accountKey(account);
              if (known.has(key)) return [];
              known.add(key);
              return [
                {
                  id: randomUUID(),
                  tenantId: scope.tenantId,
                  ...accountValues({
                    ...account,
                    territoryId: territoryIds.get(
                      territoryCode?.toLowerCase() ?? ""
                    ),
                  }),
                  createdBy: scope.userId,
                },
              ];
            }
          );
          for (let start = 0; start < rows.length; start += 500)
            await tx.insert(accounts).values(rows.slice(start, start + 500));
          return rows;
        });
        if (created.length)
          await appendAuditEvent({
            tenantId: scope.tenantId,
            actorUserId: scope.userId,
            entityType: "account_import",
            entityId: randomUUID(),
            eventType: "account.imported",
            operation: "create",
            oldValue: null,
            newValue: {
              count: created.length,
              accountIds: created.map(row => row.id),
            },
            reason: "CRM accounts imported from a spreadsheet",
          });
        return {
          created: created.length,
          skipped: input.accounts.length - created.length,
          unknownTerritoryRows,
        };
      }),
  }),
  contacts: router({
    list: tenantRoleProcedure(readableRoles)
      .input(z.object({ accountId: z.string().uuid().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) return [];
        const scope = resolveTenantScope(ctx.user!);
        return db
          .select()
          .from(contacts)
          .where(
            and(
              eq(contacts.tenantId, scope.tenantId),
              // Archived contacts are the ones erased at the person's request.
              ne(contacts.status, "archived"),
              input?.accountId
                ? eq(contacts.accountId, input.accountId)
                : undefined
            )
          )
          .orderBy(desc(contacts.updatedAt))
          .limit(200);
      }),
    /** A person may ask to have their details corrected. The audit trail names the fields only. */
    update: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          id: z.string().uuid(),
          firstName: z.string().trim().min(1).max(128),
          lastName: z.string().trim().min(1).max(128),
          title: z.string().trim().max(160).nullable(),
          email: z.string().trim().email().nullable(),
          phone: z.string().trim().max(64).nullable(),
          status: z.enum(["active", "inactive"]),
        })
      )
      .mutation(async ({ ctx, input: { id, ...values } }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const mine = and(
          eq(contacts.tenantId, scope.tenantId),
          eq(contacts.id, id),
          ne(contacts.status, "archived")
        );
        const [before] = await db.select().from(contacts).where(mine).limit(1);
        if (!before)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Contact not found.",
          });
        await db.update(contacts).set(values).where(mine);
        const fields = Object.keys(values) as (keyof typeof values)[];
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "contact",
          entityId: id,
          eventType: "contact.updated",
          operation: "status_change",
          oldValue: null,
          newValue: {
            changed: fields.filter(key => before[key] !== values[key]),
          },
          reason: "Contact details corrected",
        });
        return { success: true } as const;
      }),
    create: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          accountId: z.string().uuid(),
          firstName: z.string().trim().min(1).max(128),
          lastName: z.string().trim().min(1).max(128),
          title: z.string().max(160).optional(),
          email: z.string().email().optional(),
          phone: z.string().max(64).optional(),
          preferredChannel: z
            .enum(["email", "phone", "in_person", "whatsapp", "other"])
            .default("email"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await accountForTenant(scope.tenantId, input.accountId);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        await db.insert(contacts).values({
          id,
          tenantId: scope.tenantId,
          ...input,
          title: input.title ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          createdBy: scope.userId,
        });
        return { id };
      }),
  }),
  affiliations: router({
    list: tenantRoleProcedure(readableRoles)
      .input(z.object({ accountId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await accountForTenant(scope.tenantId, input.accountId);
        const db = await getDb();
        if (!db) return [];
        return db
          .select()
          .from(accountAffiliations)
          .where(
            and(
              eq(accountAffiliations.tenantId, scope.tenantId),
              or(
                eq(accountAffiliations.sourceAccountId, input.accountId),
                eq(accountAffiliations.targetAccountId, input.accountId)
              ),
              eq(accountAffiliations.status, "active")
            )
          )
          .orderBy(desc(accountAffiliations.updatedAt))
          .limit(100);
      }),
    create: tenantRoleProcedure(managerRoles)
      .input(
        z
          .object({
            sourceAccountId: z.string().uuid(),
            targetAccountId: z.string().uuid(),
            relationshipType: z.enum([
              "employs",
              "affiliated_with",
              "member_of",
              "refers_to",
              "influences",
              "parent_of",
              "other",
            ]),
            startDate: z.date().optional(),
            endDate: z.date().optional(),
            notes: z.string().trim().max(3000).optional(),
          })
          .refine(value => value.sourceAccountId !== value.targetAccountId, {
            message: "An account cannot be affiliated with itself",
          })
          .refine(
            value =>
              !value.startDate ||
              !value.endDate ||
              value.endDate >= value.startDate,
            { message: "Affiliation end date must follow its start date" }
          )
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await accountForTenant(scope.tenantId, input.sourceAccountId);
        await accountForTenant(scope.tenantId, input.targetAccountId);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        await db.insert(accountAffiliations).values({
          id,
          tenantId: scope.tenantId,
          ...input,
          startDate: input.startDate ?? null,
          endDate: input.endDate ?? null,
          notes: input.notes ?? null,
          createdBy: scope.userId,
        });
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "account_affiliation",
          entityId: id,
          eventType: "account.affiliation_created",
          operation: "create",
          oldValue: null,
          newValue: input,
          reason: "Customer 360 affiliation created",
        });
        return { id };
      }),
    end: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          id: z.string().uuid(),
          endDate: z.date(),
          reason: z.string().trim().min(3).max(1000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const [row] = await db
          .select()
          .from(accountAffiliations)
          .where(
            and(
              eq(accountAffiliations.tenantId, scope.tenantId),
              eq(accountAffiliations.id, input.id)
            )
          )
          .limit(1);
        if (!row || row.status !== "active")
          throw new Error("Active affiliation not found in the tenant");
        await db
          .update(accountAffiliations)
          .set({ status: "ended", endDate: input.endDate })
          .where(
            and(
              eq(accountAffiliations.id, input.id),
              eq(accountAffiliations.tenantId, scope.tenantId)
            )
          );
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "account_affiliation",
          entityId: input.id,
          eventType: "account.affiliation_ended",
          operation: "status_change",
          oldValue: { status: row.status, endDate: row.endDate },
          newValue: { status: "ended", endDate: input.endDate },
          reason: input.reason,
        });
        return { success: true };
      }),
  }),
  account360: tenantRoleProcedure(readableRoles)
    .input(z.object({ accountId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const has = (feature: Feature) => ctx.features.includes(feature);
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      const account = await accountForTenant(scope.tenantId, input.accountId);
      const [
        accountContacts,
        affiliations,
        recentVisits,
        plannedActivity,
        accountOpportunities,
        commercialSignals,
      ] = await Promise.all([
        db
          .select()
          .from(contacts)
          .where(
            and(
              eq(contacts.tenantId, scope.tenantId),
              eq(contacts.accountId, input.accountId),
              eq(contacts.status, "active")
            )
          )
          .orderBy(desc(contacts.updatedAt))
          .limit(100),
        db
          .select()
          .from(accountAffiliations)
          .where(
            and(
              eq(accountAffiliations.tenantId, scope.tenantId),
              or(
                eq(accountAffiliations.sourceAccountId, input.accountId),
                eq(accountAffiliations.targetAccountId, input.accountId)
              ),
              eq(accountAffiliations.status, "active")
            )
          )
          .orderBy(desc(accountAffiliations.updatedAt))
          .limit(100),
        db
          .select()
          .from(visitLogs)
          .where(
            and(
              eq(visitLogs.tenantId, scope.tenantId),
              eq(visitLogs.accountId, input.accountId)
            )
          )
          .orderBy(desc(visitLogs.occurredAt))
          .limit(20),
        db
          .select()
          .from(plannedVisits)
          .where(
            and(
              eq(plannedVisits.tenantId, scope.tenantId),
              eq(plannedVisits.accountId, input.accountId)
            )
          )
          .orderBy(desc(plannedVisits.plannedStartAt))
          .limit(20),
        db
          .select()
          .from(opportunities)
          .where(
            and(
              eq(opportunities.tenantId, scope.tenantId),
              eq(opportunities.accountId, input.accountId)
            )
          )
          .orderBy(desc(opportunities.updatedAt))
          .limit(50),
        db
          .select()
          .from(accountCommercialSignals)
          .where(
            and(
              eq(accountCommercialSignals.tenantId, scope.tenantId),
              eq(accountCommercialSignals.accountId, input.accountId),
              eq(accountCommercialSignals.status, "active")
            )
          )
          .orderBy(desc(accountCommercialSignals.observedAt))
          .limit(24),
      ]);
      const relatedIds = Array.from(
        new Set(
          affiliations.map(item =>
            item.sourceAccountId === input.accountId
              ? item.targetAccountId
              : item.sourceAccountId
          )
        )
      );
      const relatedAccounts = relatedIds.length
        ? await db
            .select()
            .from(accounts)
            .where(
              and(
                eq(accounts.tenantId, scope.tenantId),
                or(...relatedIds.map(id => eq(accounts.id, id)))
              )
            )
        : [];
      return {
        account,
        contacts: accountContacts,
        affiliations: affiliations.map(item => ({
          ...item,
          relatedAccount:
            relatedAccounts.find(
              related =>
                related.id ===
                (item.sourceAccountId === input.accountId
                  ? item.targetAccountId
                  : item.sourceAccountId)
            ) ?? null,
        })),
        recentVisits: has("visits") ? recentVisits : [],
        plannedActivity: has("visits") ? plannedActivity : [],
        opportunities: has("opportunities") ? accountOpportunities : [],
        commercialSignals: has("ai") ? commercialSignals : [],
      };
    }),
  territories: router({
    list: tenantRoleProcedure(readableRoles).query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db
        .select()
        .from(territories)
        .where(eq(territories.tenantId, resolveTenantScope(ctx.user!).tenantId))
        .orderBy(desc(territories.updatedAt))
        .limit(200);
    }),
    create: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          name: z.string().trim().min(2).max(180),
          code: z.string().trim().toUpperCase().min(2).max(64),
          region: z.string().max(120).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        await db.insert(territories).values({
          id,
          tenantId: scope.tenantId,
          ...input,
          region: input.region ?? null,
          createdBy: scope.userId,
        });
        return { id };
      }),
  }),
  plans: router({
    proposals: visitProposalsRouter,
    list: tenantRoleProcedure(readableRoles).query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db
        .select()
        .from(cyclePlans)
        .where(eq(cyclePlans.tenantId, resolveTenantScope(ctx.user!).tenantId))
        .orderBy(desc(cyclePlans.startDate))
        .limit(200);
    }),
    create: tenantRoleProcedure(managerRoles)
      .input(
        z
          .object({
            name: z.string().trim().min(2).max(255),
            description: z.string().max(3000).optional(),
            startDate: z.date(),
            endDate: z.date(),
          })
          .refine(v => v.endDate >= v.startDate, {
            message: "End date must be after start date.",
          })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        await db.insert(cyclePlans).values({
          id,
          tenantId: scope.tenantId,
          ...input,
          description: input.description ?? null,
          createdBy: scope.userId,
        });
        return { id };
      }),
    schedule: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          cyclePlanId: z.string().uuid(),
          accountId: z.string().uuid(),
          repUserId: z.number().int().positive(),
          plannedStartAt: z.date(),
          priority: z
            .enum(["critical", "high", "normal", "low"])
            .default("normal"),
          objective: z.string().max(3000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await accountForTenant(scope.tenantId, input.accountId);
        await planForTenant(scope.tenantId, input.cyclePlanId);
        await assertActiveRep(scope.tenantId, input.repUserId);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        await db.insert(plannedVisits).values({
          id,
          tenantId: scope.tenantId,
          ...input,
          objective: input.objective ?? null,
          createdBy: scope.userId,
        });
        return { id };
      }),
    visits: tenantRoleProcedure(managerRoles)
      .input(z.object({ cyclePlanId: z.string().uuid() }))
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) return [];
        return db
          .select({
            id: plannedVisits.id,
            accountName: accounts.name,
            repName: users.name,
            repEmail: users.email,
            plannedStartAt: plannedVisits.plannedStartAt,
            priority: plannedVisits.priority,
            objective: plannedVisits.objective,
            status: plannedVisits.status,
          })
          .from(plannedVisits)
          .innerJoin(accounts, eq(plannedVisits.accountId, accounts.id))
          .innerJoin(users, eq(plannedVisits.repUserId, users.id))
          .where(
            and(
              eq(plannedVisits.tenantId, scope.tenantId),
              eq(plannedVisits.cyclePlanId, input.cyclePlanId)
            )
          )
          .orderBy(plannedVisits.plannedStartAt)
          .limit(500);
      }),
    cancelVisit: tenantRoleProcedure(managerRoles)
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const mine = and(
          eq(plannedVisits.tenantId, scope.tenantId),
          eq(plannedVisits.id, input.id),
          eq(plannedVisits.status, "planned")
        );
        const [visit] = await db
          .select({ id: plannedVisits.id })
          .from(plannedVisits)
          .where(mine)
          .limit(1);
        if (!visit)
          throw new Error(
            "Only a visit that is still planned can be cancelled"
          );
        await db.update(plannedVisits).set({ status: "skipped" }).where(mine);
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "planned_visit",
          entityId: input.id,
          eventType: "planned_visit.cancelled",
          operation: "status_change",
          oldValue: { status: "planned" },
          newValue: { status: "skipped" },
          reason: "Planned visit cancelled by a manager",
        });
        return { success: true } as const;
      }),
  }),
  opportunities: router({
    list: tenantRoleProcedure(readableRoles).query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db
        .select()
        .from(opportunities)
        .where(
          eq(opportunities.tenantId, resolveTenantScope(ctx.user!).tenantId)
        )
        .orderBy(desc(opportunities.updatedAt))
        .limit(200);
    }),
    create: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          name: z.string().trim().min(2).max(255),
          accountId: z.string().uuid().optional(),
          value: z
            .string()
            .regex(/^\d+(\.\d{1,2})?$/)
            .default("0.00"),
          probability: z.number().int().min(0).max(100).default(10),
          expectedCloseDate: z.date().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.accountId)
          await accountForTenant(scope.tenantId, input.accountId);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        await db.insert(opportunities).values({
          id,
          tenantId: scope.tenantId,
          ...input,
          accountId: input.accountId ?? null,
          expectedCloseDate: input.expectedCloseDate ?? null,
          ownerUserId: scope.userId,
          createdBy: scope.userId,
        });
        return { id };
      }),
    moveStage: tenantRoleProcedure(managerRoles)
      .input(
        z.object({
          id: z.string().uuid(),
          stage: z.enum([
            "qualification",
            "discovery",
            "proposal",
            "negotiation",
            "won",
            "lost",
          ]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const [opportunity] = await db
          .select()
          .from(opportunities)
          .where(
            and(
              eq(opportunities.tenantId, scope.tenantId),
              eq(opportunities.id, input.id)
            )
          )
          .limit(1);
        if (!opportunity)
          throw new Error("Opportunity not found in the active tenant");
        const status = opportunityStatusForStage(input.stage);
        await db
          .update(opportunities)
          .set({ stage: input.stage, status })
          .where(
            and(
              eq(opportunities.id, input.id),
              eq(opportunities.tenantId, scope.tenantId)
            )
          );
        await appendAuditEvent({
          tenantId: scope.tenantId,
          actorUserId: scope.userId,
          entityType: "opportunity",
          entityId: input.id,
          eventType: "opportunity.stage_changed",
          operation: "status_change",
          oldValue: { stage: opportunity.stage },
          newValue: { stage: input.stage, status },
          reason: "Opportunity Kanban stage transition",
        });
        return { id: input.id };
      }),
  }),
});
