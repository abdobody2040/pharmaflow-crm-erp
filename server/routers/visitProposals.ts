import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  cyclePlans,
  plannedVisits,
  users,
  visitProposalLines,
  visitProposals,
} from "../../drizzle/schema";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import { router, tenantRoleProcedure } from "../_core/trpc";

const DAY = 86_400_000;
const MAX_VISITS = 300;
const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });
const canChange = (status: string) =>
  status === "draft" || status === "returned";

const activeLines = (tenantId: string, proposalIds: string[]) =>
  and(
    eq(visitProposalLines.tenantId, tenantId),
    inArray(visitProposalLines.proposalId, proposalIds),
    isNull(visitProposalLines.removedAt)
  );

async function findProposal(tx: Transaction, scope: TenantScope, id: string) {
  const [proposal] = await tx
    .select()
    .from(visitProposals)
    .where(
      and(
        eq(visitProposals.tenantId, scope.tenantId),
        eq(visitProposals.id, id),
        scope.role === "rep"
          ? eq(visitProposals.repUserId, scope.userId)
          : undefined
      )
    )
    .limit(1);
  if (!proposal) throw fail("Visit plan not found");
  return proposal;
}

/** Cycle dates have no time zone, so a visit may fall up to 14 hours outside them in UTC. */
async function assertInsideCycle(
  tx: Transaction,
  scope: TenantScope,
  cyclePlanId: string,
  visitAt: Date
) {
  const [cycle] = await tx
    .select()
    .from(cyclePlans)
    .where(
      and(
        eq(cyclePlans.tenantId, scope.tenantId),
        eq(cyclePlans.id, cyclePlanId)
      )
    )
    .limit(1);
  if (!cycle) throw fail("Cycle plan not found in the active tenant");
  if (cycle.status === "closed" || cycle.status === "archived")
    throw fail("This cycle plan is closed");
  const slack = (14 / 24) * DAY;
  if (
    visitAt.getTime() < cycle.startDate.getTime() - slack ||
    visitAt.getTime() >= cycle.endDate.getTime() + DAY + slack
  )
    throw fail("Choose a date inside the cycle plan");
}

const audit = (
  scope: TenantScope,
  proposalId: string,
  eventType: string,
  from: string,
  to: string,
  reason: string
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType: "visit_proposal",
    entityId: proposalId,
    eventType,
    operation: "status_change",
    oldValue: { status: from },
    newValue: { status: to },
    reason,
  });

export const visitProposalsRouter = router({
  /** Representatives see their own; managers see every plan that was sent to them. */
  list: tenantRoleProcedure(["admin", "manager", "rep"]).query(
    async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await getDb();
      if (!db) return [];
      const proposals = await db
        .select({
          id: visitProposals.id,
          cyclePlanId: visitProposals.cyclePlanId,
          cycleName: cyclePlans.name,
          repName: users.name,
          repEmail: users.email,
          status: visitProposals.status,
          submittedAt: visitProposals.submittedAt,
          decisionNote: visitProposals.decisionNote,
        })
        .from(visitProposals)
        .innerJoin(users, eq(visitProposals.repUserId, users.id))
        .innerJoin(cyclePlans, eq(visitProposals.cyclePlanId, cyclePlans.id))
        .where(
          and(
            eq(visitProposals.tenantId, scope.tenantId),
            scope.role === "rep"
              ? eq(visitProposals.repUserId, scope.userId)
              : eq(visitProposals.status, "submitted")
          )
        )
        .orderBy(desc(visitProposals.createdAt))
        .limit(100);
      if (!proposals.length) return [];
      const lines = await db
        .select({
          id: visitProposalLines.id,
          proposalId: visitProposalLines.proposalId,
          accountName: accounts.name,
          plannedStartAt: visitProposalLines.plannedStartAt,
          priority: visitProposalLines.priority,
          objective: visitProposalLines.objective,
        })
        .from(visitProposalLines)
        .innerJoin(accounts, eq(visitProposalLines.accountId, accounts.id))
        .where(
          activeLines(
            scope.tenantId,
            proposals.map(proposal => proposal.id)
          )
        )
        .orderBy(visitProposalLines.plannedStartAt);
      return proposals.map(proposal => ({
        ...proposal,
        visits: lines.filter(line => line.proposalId === proposal.id),
      }));
    }
  ),
  addVisit: tenantRoleProcedure(["rep"])
    .input(
      z.object({
        cyclePlanId: z.string().uuid(),
        accountId: z.string().uuid(),
        plannedStartAt: z.date(),
        priority: z
          .enum(["critical", "high", "normal", "low"])
          .default("normal"),
        objective: z.string().trim().max(3000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const { cyclePlanId, ...visit } = input;
      return inCompanyLock(scope.tenantId, async tx => {
        await assertInsideCycle(tx, scope, cyclePlanId, input.plannedStartAt);
        const [account] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(
              eq(accounts.tenantId, scope.tenantId),
              eq(accounts.id, input.accountId),
              eq(accounts.status, "active")
            )
          )
          .limit(1);
        if (!account) throw fail("Account not found in the active tenant");
        // After an approval, more visits start a new plan for the same cycle.
        const [open] = await tx
          .select({ id: visitProposals.id, status: visitProposals.status })
          .from(visitProposals)
          .where(
            and(
              eq(visitProposals.tenantId, scope.tenantId),
              eq(visitProposals.repUserId, scope.userId),
              eq(visitProposals.cyclePlanId, cyclePlanId),
              ne(visitProposals.status, "approved")
            )
          )
          .limit(1);
        if (open && !canChange(open.status))
          throw fail("This plan is waiting for your manager's approval");
        const proposalId = open?.id ?? randomUUID();
        if (!open)
          await tx.insert(visitProposals).values({
            id: proposalId,
            tenantId: scope.tenantId,
            cyclePlanId,
            repUserId: scope.userId,
          });
        const existing = await tx
          .select({ id: visitProposalLines.id })
          .from(visitProposalLines)
          .where(activeLines(scope.tenantId, [proposalId]));
        if (existing.length >= MAX_VISITS)
          throw fail("One plan can hold 300 visits");
        const id = randomUUID();
        await tx.insert(visitProposalLines).values({
          id,
          tenantId: scope.tenantId,
          proposalId,
          ...visit,
          objective: visit.objective || null,
        });
        return { id, proposalId };
      });
    }),
  dropVisit: tenantRoleProcedure(["rep"])
    .input(z.object({ proposalId: z.string().uuid(), id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await inCompanyLock(scope.tenantId, async tx => {
        const proposal = await findProposal(tx, scope, input.proposalId);
        if (!canChange(proposal.status))
          throw fail("This plan can no longer be changed");
        await tx
          .update(visitProposalLines)
          .set({ removedAt: new Date() })
          .where(
            and(
              activeLines(scope.tenantId, [proposal.id]),
              eq(visitProposalLines.id, input.id)
            )
          );
      });
      return { success: true } as const;
    }),
  submit: tenantRoleProcedure(["rep"])
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const before = await inCompanyLock(scope.tenantId, async tx => {
        const proposal = await findProposal(tx, scope, input.id);
        if (!canChange(proposal.status))
          throw fail("This plan was already sent");
        const [line] = await tx
          .select({ id: visitProposalLines.id })
          .from(visitProposalLines)
          .where(activeLines(scope.tenantId, [proposal.id]))
          .limit(1);
        if (!line) throw fail("Add at least one visit first");
        await tx
          .update(visitProposals)
          .set({
            status: "submitted",
            submittedAt: new Date(),
            decisionNote: null,
          })
          .where(eq(visitProposals.id, proposal.id));
        return proposal.status;
      });
      await audit(
        scope,
        input.id,
        "visit_proposal.submitted",
        before,
        "submitted",
        "Representative sent a visit plan for approval"
      );
      return { success: true } as const;
    }),
  decide: tenantRoleProcedure(["admin", "manager"])
    .input(
      z
        .object({
          id: z.string().uuid(),
          approve: z.boolean(),
          note: z.string().trim().max(1000).optional(),
        })
        .refine(value => value.approve || value.note, {
          message: "Write what should change",
        })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const status = input.approve ? "approved" : "returned";
      await inCompanyLock(scope.tenantId, async tx => {
        const proposal = await findProposal(tx, scope, input.id);
        if (proposal.status !== "submitted")
          throw fail("This plan is not waiting for approval");
        if (input.approve) {
          const lines = await tx
            .select()
            .from(visitProposalLines)
            .where(activeLines(scope.tenantId, [proposal.id]));
          await tx.insert(plannedVisits).values(
            lines.map(line => ({
              id: randomUUID(),
              tenantId: scope.tenantId,
              cyclePlanId: proposal.cyclePlanId,
              accountId: line.accountId,
              repUserId: proposal.repUserId,
              plannedStartAt: line.plannedStartAt,
              priority: line.priority,
              objective: line.objective,
              createdBy: proposal.repUserId,
            }))
          );
        }
        await tx
          .update(visitProposals)
          .set({
            status,
            decidedAt: new Date(),
            decidedBy: scope.userId,
            decisionNote: input.note || null,
          })
          .where(eq(visitProposals.id, proposal.id));
      });
      await audit(
        scope,
        input.id,
        `visit_proposal.${status}`,
        "submitted",
        status,
        input.note || "Visit plan approved by a manager"
      );
      return { success: true } as const;
    }),
});
