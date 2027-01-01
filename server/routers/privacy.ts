import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  dataBreaches,
  dataRequests,
  privacySettings,
} from "../../drizzle/schema";
import {
  addWorkingDays,
  ANSWER_WORKING_DAYS,
  AUTHORITY_NOTICE_HOURS,
  dataRequestTypes,
  egyptDay,
  PEOPLE_NOTICE_WORKING_DAYS,
} from "../../shared/privacy";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope } from "../security/access";
import { limitAttempts } from "../security/loginLimit";
import { optOut, optOutTokenPattern, viewOptOut } from "../services/optOut";
import {
  assertPerson,
  erasePerson,
  exportPerson,
  privacySettingsOf,
  searchPeople,
} from "../services/privacy";
import {
  publicProcedure,
  router,
  tenantRoleProcedure,
} from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const person = z.object({
  kind: z.enum(["contact", "account"]),
  id: z.string().uuid(),
});
const text = (max: number) => z.string().trim().min(1).max(max);
const optOutToken = z.string().regex(optOutTokenPattern);

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

const audit = (
  { tenantId, userId }: { tenantId: string; userId: number },
  entityType: string,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string
) =>
  appendAuditEvent({
    tenantId,
    actorUserId: userId,
    entityType,
    entityId,
    eventType,
    operation: eventType.endsWith("exported")
      ? "access"
      : eventType.endsWith("created")
        ? "create"
        : "status_change",
    oldValue: null,
    newValue,
    reason,
  });

const notInFuture = (date: Date) => {
  if (date.getTime() > Date.now() + 60_000)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "The date cannot be in the future.",
    });
};

async function openRequest(tenantId: string, id: string) {
  const [request] = await (await database())
    .select()
    .from(dataRequests)
    .where(and(eq(dataRequests.tenantId, tenantId), eq(dataRequests.id, id)))
    .limit(1);
  if (!request)
    throw new TRPCError({ code: "NOT_FOUND", message: "Request not found." });
  if (request.status !== "open")
    throw new TRPCError({
      code: "CONFLICT",
      message: "This request was already answered.",
    });
  return request;
}

export const privacyRouter = router({
  settings: router({
    get: tenantRoleProcedure(managers).query(({ ctx }) =>
      privacySettingsOf(resolveTenantScope(ctx.user!).tenantId)
    ),
    save: tenantRoleProcedure(["admin"])
      .input(
        z.object({
          senderName: text(160),
          contactAddress: text(320),
          officerName: z.string().trim().max(160),
          licenceNumber: z.string().trim().max(120),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const values = {
          ...input,
          officerName: input.officerName || null,
          licenceNumber: input.licenceNumber || null,
          updatedBy: scope.userId,
        };
        await (await database())
          .insert(privacySettings)
          .values({ tenantId: scope.tenantId, ...values })
          .onDuplicateKeyUpdate({ set: values });
        await audit(
          scope,
          "privacy_settings",
          scope.tenantId,
          "privacy.settings_changed",
          { senderName: input.senderName, licenceNumber: input.licenceNumber },
          "Data protection details saved"
        );
        return { success: true } as const;
      }),
  }),
  people: router({
    search: tenantRoleProcedure(managers)
      .input(z.object({ text: z.string().trim().min(2).max(100) }))
      .query(({ ctx, input }) =>
        searchPeople(resolveTenantScope(ctx.user!).tenantId, input.text)
      ),
    /** A mutation, because every copy taken of a person's data is recorded. */
    export: tenantRoleProcedure(["admin"])
      .input(person.extend({ language: z.enum(["ar", "en"]) }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const content = await exportPerson(
          scope.tenantId,
          input,
          input.language
        );
        await audit(
          scope,
          input.kind,
          input.id,
          "privacy.person_exported",
          null,
          "A copy of one person's data was exported"
        );
        return {
          content,
          filename: `personal-data-${egyptDay(new Date())}.xlsx`,
          mimeType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        };
      }),
  }),
  requests: router({
    list: tenantRoleProcedure(managers).query(async ({ ctx }) =>
      (await database())
        .select()
        .from(dataRequests)
        .where(
          eq(dataRequests.tenantId, resolveTenantScope(ctx.user!).tenantId)
        )
        .orderBy(
          sql`${dataRequests.status} <> 'open'`,
          asc(dataRequests.dueOn),
          desc(dataRequests.createdAt)
        )
        .limit(200)
    ),
    create: tenantRoleProcedure(managers)
      .input(
        z.object({
          requestType: z.enum(dataRequestTypes),
          personName: text(255),
          person: person.optional(),
          details: z.string().trim().max(3000).optional(),
          receivedOn: z.string().date(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.receivedOn > egyptDay(new Date()))
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "The date cannot be in the future.",
          });
        if (input.person) await assertPerson(scope.tenantId, input.person);
        const id = randomUUID();
        const dueOn = addWorkingDays(input.receivedOn, ANSWER_WORKING_DAYS);
        await (await database()).insert(dataRequests).values({
          id,
          tenantId: scope.tenantId,
          requestType: input.requestType,
          personName: input.personName,
          contactId: input.person?.kind === "contact" ? input.person.id : null,
          accountId: input.person?.kind === "account" ? input.person.id : null,
          details: input.details || null,
          receivedOn: input.receivedOn,
          dueOn,
          createdBy: scope.userId,
        });
        // The audit trail can never be changed, so it holds no names.
        await audit(
          scope,
          "data_request",
          id,
          "privacy.request_created",
          { requestType: input.requestType, dueOn },
          "A person's request about their data was registered"
        );
        return { id, dueOn };
      }),
    answer: tenantRoleProcedure(["admin"])
      .input(
        z.object({
          id: z.string().uuid(),
          status: z.enum(["completed", "refused"]),
          answer: text(3000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await openRequest(scope.tenantId, input.id);
        await (await database())
          .update(dataRequests)
          .set({
            status: input.status,
            answer: input.answer,
            answeredAt: new Date(),
            answeredBy: scope.userId,
          })
          .where(
            and(
              eq(dataRequests.id, input.id),
              eq(dataRequests.tenantId, scope.tenantId)
            )
          );
        await audit(
          scope,
          "data_request",
          input.id,
          "privacy.request_answered",
          { status: input.status },
          "A person's request about their data was answered"
        );
        return { success: true } as const;
      }),
    /** Erasing always starts from a registered request, so there is a reason on file. */
    erase: tenantRoleProcedure(["admin"])
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const request = await openRequest(scope.tenantId, input.id);
        const target = request.contactId
          ? { kind: "contact" as const, id: request.contactId }
          : request.accountId
            ? { kind: "account" as const, id: request.accountId }
            : null;
        if (request.requestType !== "erasure" || !target)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This request is not linked to a person to erase.",
          });
        const { nameKept } = await erasePerson(
          scope.tenantId,
          scope.userId,
          target
        );
        await (await database())
          .update(dataRequests)
          .set({
            status: "completed",
            answer: nameKept
              ? "Contact details erased. The name stays on sales records, as the tax law requires."
              : "Name and contact details erased.",
            answeredAt: new Date(),
            answeredBy: scope.userId,
          })
          .where(
            and(
              eq(dataRequests.id, input.id),
              eq(dataRequests.tenantId, scope.tenantId)
            )
          );
        await audit(
          scope,
          target.kind,
          target.id,
          "privacy.person_erased",
          { requestId: input.id, nameKept },
          "Personal data erased at the person's request"
        );
        return { nameKept };
      }),
  }),
  breaches: router({
    list: tenantRoleProcedure(["admin"]).query(async ({ ctx }) => {
      const rows = await (await database())
        .select()
        .from(dataBreaches)
        .where(
          eq(dataBreaches.tenantId, resolveTenantScope(ctx.user!).tenantId)
        )
        .orderBy(desc(dataBreaches.discoveredAt))
        .limit(200);
      return rows.map(row => ({
        ...row,
        authorityDueAt: new Date(
          row.discoveredAt.getTime() + AUTHORITY_NOTICE_HOURS * 3_600_000
        ),
        peopleDueOn: row.authorityNotifiedAt
          ? addWorkingDays(
              egyptDay(row.authorityNotifiedAt),
              PEOPLE_NOTICE_WORKING_DAYS
            )
          : null,
      }));
    }),
    create: tenantRoleProcedure(["admin"])
      .input(
        z.object({
          description: text(3000),
          impact: text(3000),
          measures: z.string().trim().max(3000).optional(),
          peopleAffected: z.number().int().min(0).optional(),
          discoveredAt: z.date(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        notInFuture(input.discoveredAt);
        const id = randomUUID();
        await (await database()).insert(dataBreaches).values({
          id,
          tenantId: scope.tenantId,
          ...input,
          measures: input.measures || null,
          peopleAffected: input.peopleAffected ?? null,
          createdBy: scope.userId,
        });
        await audit(
          scope,
          "data_breach",
          id,
          "privacy.breach_created",
          {
            peopleAffected: input.peopleAffected,
            discoveredAt: input.discoveredAt,
          },
          "A personal data breach was registered"
        );
        return { id };
      }),
    update: tenantRoleProcedure(["admin"])
      .input(
        z.object({
          id: z.string().uuid(),
          measures: z.string().trim().max(3000).optional(),
          authorityNotifiedAt: z.date().optional(),
          peopleNotifiedAt: z.date().optional(),
        })
      )
      .mutation(async ({ ctx, input: { id, ...changes } }) => {
        const scope = resolveTenantScope(ctx.user!);
        for (const date of [
          changes.authorityNotifiedAt,
          changes.peopleNotifiedAt,
        ])
          if (date) notInFuture(date);
        if (!Object.values(changes).some(value => value !== undefined))
          return { success: true } as const;
        const [result] = await (await database())
          .update(dataBreaches)
          .set(changes)
          .where(
            and(
              eq(dataBreaches.id, id),
              eq(dataBreaches.tenantId, scope.tenantId)
            )
          );
        if (!result.affectedRows)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "This record was not found.",
          });
        await audit(
          scope,
          "data_breach",
          id,
          "privacy.breach_updated",
          {
            authorityNotifiedAt: changes.authorityNotifiedAt,
            peopleNotifiedAt: changes.peopleNotifiedAt,
          },
          "A personal data breach record was updated"
        );
        return { success: true } as const;
      }),
  }),
  /** Opened from the link in a message, by people who have no account here. */
  optOut: router({
    view: publicProcedure
      .input(z.object({ token: optOutToken }))
      .query(({ input }) => viewOptOut(input.token)),
    save: publicProcedure
      .input(z.object({ token: optOutToken, scope: z.enum(["channel", "all"]) }))
      .mutation(async ({ ctx, input }) => {
        limitAttempts({ [`opt-out-ip:${ctx.req.ip}`]: 60 });
        await optOut(input.token, input.scope);
        return { success: true } as const;
      }),
  }),
});
