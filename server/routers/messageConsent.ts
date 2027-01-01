import { TRPCError } from "@trpc/server";
import { and, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { contacts, messageConsents, users } from "../../drizzle/schema";
import {
  consentDecisions,
  messageChannels,
  staffConsentSources,
} from "../../shared/privacy";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope } from "../security/access";
import {
  addressOf,
  consentByAddress,
  hashAddress,
  recordDecision,
} from "../services/messageConsent";
import { router, tenantRoleProcedure } from "../_core/trpc";

const readers = ["admin", "manager", "rep", "exec"] as const;
/** Representatives meet the customers, so they record what the customer decided. */
const writers = ["admin", "manager", "rep"] as const;

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

async function contactOf(tenantId: string, id: string) {
  const [contact] = await (await database())
    .select()
    .from(contacts)
    .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, id)))
    .limit(1);
  if (!contact)
    throw new TRPCError({ code: "NOT_FOUND", message: "Contact not found." });
  return contact;
}

export const messageConsentRouter = router({
  /** The current decision for each channel. A channel without an address is left out. */
  list: tenantRoleProcedure(readers)
    .input(z.object({ accountId: z.string().uuid().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      // The same people, in the same number, as the contact list shows.
      const rows = await (await database())
        .select()
        .from(contacts)
        .where(
          and(
            eq(contacts.tenantId, tenantId),
            ne(contacts.status, "archived"),
            input?.accountId
              ? eq(contacts.accountId, input.accountId)
              : undefined
          )
        )
        .orderBy(desc(contacts.updatedAt))
        .limit(200);
      const perChannel = await Promise.all(
        messageChannels.map(async channel => {
          const people = rows.flatMap(contact => {
            const address = addressOf(contact, channel);
            return address
              ? [{ id: contact.id, hash: hashAddress(tenantId, channel, address) }]
              : [];
          });
          const states = await consentByAddress(
            tenantId,
            channel,
            people.map(person => person.hash)
          );
          return people.map(({ id, hash }) => ({
            contactId: id,
            channel,
            decision: states.get(hash)?.decision ?? null,
          }));
        })
      );
      return perChannel.flat();
    }),
  history: tenantRoleProcedure(readers)
    .input(z.object({ contactId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      await contactOf(tenantId, input.contactId);
      return (await database())
        .select({
          id: messageConsents.id,
          channel: messageConsents.channel,
          decision: messageConsents.decision,
          source: messageConsents.source,
          note: messageConsents.note,
          occurredAt: messageConsents.occurredAt,
          recordedBy: users.name,
        })
        .from(messageConsents)
        .leftJoin(users, eq(messageConsents.createdBy, users.id))
        .where(
          and(
            eq(messageConsents.tenantId, tenantId),
            eq(messageConsents.contactId, input.contactId)
          )
        )
        .orderBy(desc(messageConsents.occurredAt), desc(messageConsents.id))
        .limit(100);
    }),
  record: tenantRoleProcedure(writers)
    .input(
      z.object({
        contactId: z.string().uuid(),
        channels: z.array(z.enum(messageChannels)).min(1).max(3),
        decision: z.enum(consentDecisions),
        source: z.enum(staffConsentSources),
        note: z.string().trim().max(500).optional(),
        /** When the customer said it, which may be before today. */
        occurredAt: z.date(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      if (input.occurredAt.getTime() > Date.now() + 60_000)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "The date cannot be in the future.",
        });
      const contact = await contactOf(scope.tenantId, input.contactId);
      const addresses = Array.from(new Set(input.channels)).map(channel => {
        const address = addressOf(contact, channel);
        if (!address)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Add the contact's email or phone first.",
          });
        return { channel, address };
      });
      const { contactId, decision, source, note, occurredAt } = input;
      await recordDecision({
        contactId,
        decision,
        source,
        note,
        occurredAt,
        addresses,
        tenantId: scope.tenantId,
        createdBy: scope.userId,
      });
      await appendAuditEvent({
        tenantId: scope.tenantId,
        actorUserId: scope.userId,
        entityType: "contact",
        entityId: contact.id,
        eventType: `consent.${input.decision}`,
        operation: "create",
        oldValue: null,
        newValue: {
          channels: input.channels,
          source: input.source,
          occurredAt: input.occurredAt,
        },
        reason: "Message consent recorded for a contact",
      });
      return { success: true } as const;
    }),
});
