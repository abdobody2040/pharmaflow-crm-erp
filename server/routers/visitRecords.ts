import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  electronicSignatures,
  sampleReceipts,
  sampleTransactions,
  users,
  visitLogs,
} from "../../drizzle/schema";
import { findNoteProblems } from "../../shared/noteCheck";
import { appendAuditEvent, createSignature, getDb } from "../db";
import { resolveTenantScope } from "../security/access";
import { inCompanyLock } from "../services/companyLock";
import { visitNote } from "../services/noteCheck";
import { notReversed } from "../services/samples";
import { router, tenantRoleProcedure } from "../_core/trpc";

const subjectType = "visit_log";
/** The signed sentence is fixed here, so nobody can sign different words. */
export const signingStatements = {
  authorship: "I made this visit and confirm that this record is correct.",
  review: "I reviewed this visit record.",
} as const;

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

export const visitRecordsRouter = router({
  /** Representatives see only their own visits. */
  list: tenantRoleProcedure(["admin", "manager", "rep", "exec"]).query(
    async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await getDb();
      if (!db) return [];
      const visits = await db
        .select({
          id: visitLogs.id,
          accountName: visitLogs.accountName,
          objective: visitLogs.objective,
          nextSteps: visitLogs.nextSteps,
          occurredAt: visitLogs.occurredAt,
          status: visitLogs.status,
          repUserId: visitLogs.repUserId,
          repName: users.name,
        })
        .from(visitLogs)
        .innerJoin(users, eq(visitLogs.repUserId, users.id))
        .where(
          and(
            eq(visitLogs.tenantId, scope.tenantId),
            scope.role === "rep"
              ? eq(visitLogs.repUserId, scope.userId)
              : undefined
          )
        )
        .orderBy(desc(visitLogs.occurredAt))
        .limit(500);
      if (!visits.length) return [];
      const ids = visits.map(visit => visit.id);
      const signatures = await db
        .select({
          visitId: electronicSignatures.subjectId,
          signerUserId: electronicSignatures.signerUserId,
          signerName: users.name,
          meaning: electronicSignatures.meaning,
          signedAt: electronicSignatures.signedAt,
        })
        .from(electronicSignatures)
        .innerJoin(users, eq(electronicSignatures.signerUserId, users.id))
        .where(
          and(
            eq(electronicSignatures.tenantId, scope.tenantId),
            eq(electronicSignatures.subjectType, subjectType),
            inArray(electronicSignatures.subjectId, ids)
          )
        )
        .orderBy(electronicSignatures.signedAt);
      const corrections = await db
        .select({ visitId: visitLogs.supersedesId })
        .from(visitLogs)
        .where(
          and(
            eq(visitLogs.tenantId, scope.tenantId),
            inArray(visitLogs.supersedesId, ids)
          )
        );
      const withSamples = ctx.features.includes("samples");
      const samples = withSamples
        ? await db
            .select({
              visitId: sampleTransactions.visitLogId,
              productName: sampleTransactions.productName,
              lotNumber: sampleTransactions.lotNumber,
              quantity: sampleTransactions.quantity,
            })
            .from(sampleTransactions)
            .where(
              and(
                eq(sampleTransactions.tenantId, scope.tenantId),
                eq(sampleTransactions.transactionType, "handoff"),
                inArray(sampleTransactions.visitLogId, ids),
                notReversed
              )
            )
        : [];
      const receipts = withSamples
        ? await db
            .select({
              visitId: sampleReceipts.visitLogId,
              signerName: sampleReceipts.signerName,
            })
            .from(sampleReceipts)
            .where(
              and(
                eq(sampleReceipts.tenantId, scope.tenantId),
                inArray(sampleReceipts.visitLogId, ids)
              )
            )
        : [];
      const checked = ctx.features.includes("noteCheck");
      return visits.map(({ nextSteps, ...visit }) => ({
        ...visit,
        remarks: checked
          ? findNoteProblems(
              visitNote({ objective: visit.objective, nextSteps }),
              {
                samplesRecorded:
                  !withSamples || samples.some(row => row.visitId === visit.id),
              }
            )
          : [],
        samples: samples.filter(row => row.visitId === visit.id),
        samplesSignedBy:
          receipts.find(row => row.visitId === visit.id)?.signerName ?? null,
        corrected: corrections.some(row => row.visitId === visit.id),
        signatures: signatures.filter(row => row.visitId === visit.id),
      }));
    }
  ),
  sign: tenantRoleProcedure(["admin", "manager", "rep"])
    .input(
      z.object({
        visitId: z.string().uuid(),
        password: z.string().min(1).max(128),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const audits: Parameters<typeof appendAuditEvent>[0][] = [];
      const signed = await inCompanyLock(scope.tenantId, async tx => {
        const [visit] = await tx
          .select({ id: visitLogs.id, repUserId: visitLogs.repUserId })
          .from(visitLogs)
          .where(
            and(
              eq(visitLogs.tenantId, scope.tenantId),
              eq(visitLogs.id, input.visitId)
            )
          )
          .limit(1);
        const own = visit?.repUserId === scope.userId;
        if (!visit || (scope.role === "rep" && !own))
          throw fail("Visit not found");
        const [correction] = await tx
          .select({ id: visitLogs.id })
          .from(visitLogs)
          .where(
            and(
              eq(visitLogs.tenantId, scope.tenantId),
              eq(visitLogs.supersedesId, visit.id)
            )
          )
          .limit(1);
        if (correction)
          throw fail("This visit was corrected. Sign the newer record");
        const [earlier] = await tx
          .select({ id: electronicSignatures.id })
          .from(electronicSignatures)
          .where(
            and(
              eq(electronicSignatures.tenantId, scope.tenantId),
              eq(electronicSignatures.subjectType, subjectType),
              eq(electronicSignatures.subjectId, visit.id),
              eq(electronicSignatures.signerUserId, scope.userId)
            )
          )
          .limit(1);
        if (earlier) throw fail("You already signed this visit");
        const meaning = own ? "authorship" : "review";
        return createSignature(
          scope,
          {
            subjectType,
            subjectId: visit.id,
            meaning,
            intentStatement: signingStatements[meaning],
            credential: input.password,
            explicitSigningAction: true,
          },
          {
            db: tx,
            // Written below: it uses its own connection, which the lock would block.
            appendAudit: async event => {
              audits.push(event);
            },
          }
        ).catch((error: Error) => {
          throw error.message === "Credential confirmation failed"
            ? fail("The password is not correct")
            : error;
        });
      });
      for (const event of audits) await appendAuditEvent(event);
      return { id: signed.id, signedAt: signed.signedAt };
    }),
});
