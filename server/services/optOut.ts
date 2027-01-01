import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import type { Express } from "express";
import {
  campaignDeliveries,
  contacts,
  privacySettings,
  tenants,
} from "../../drizzle/schema";
import { messageChannels, type MessageChannel } from "../../shared/privacy";
import { appendAuditEvent, getDb } from "../db";
import { addressOf, mayMessage, recordDecision } from "./messageConsent";

export const hashOptOutToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export const optOutTokenPattern = /^[A-Za-z0-9_-]{32}$/;

async function deliveryOf(token: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [row] = await db
    .select({
      delivery: campaignDeliveries,
      email: contacts.email,
      phone: contacts.phone,
      company: tenants.displayName,
      senderName: privacySettings.senderName,
      contactAddress: privacySettings.contactAddress,
    })
    .from(campaignDeliveries)
    .innerJoin(tenants, eq(campaignDeliveries.tenantId, tenants.id))
    .leftJoin(contacts, eq(campaignDeliveries.contactId, contacts.id))
    .leftJoin(
      privacySettings,
      eq(campaignDeliveries.tenantId, privacySettings.tenantId)
    )
    .where(eq(campaignDeliveries.optOutTokenHash, hashOptOutToken(token)))
    .limit(1);
  if (!row)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "This link is not valid.",
    });
  return row;
}

export async function viewOptOut(token: string) {
  const { delivery, company, senderName, contactAddress } =
    await deliveryOf(token);
  return {
    sender: senderName ?? company,
    contactAddress,
    channel: delivery.channel,
    stopped:
      delivery.recipient === ""
        ? true
        : !(await mayMessage(
            delivery.tenantId,
            delivery.channel,
            delivery.recipient
          )),
  };
}

/** Works without signing in and whatever features the company has open: a refusal always counts. */
export async function optOut(token: string, scope: "channel" | "all") {
  const { delivery, email, phone } = await deliveryOf(token);
  const channels: readonly MessageChannel[] =
    scope === "all" ? messageChannels : [delivery.channel];
  const addresses = channels.flatMap(channel => {
    // The address that got the message counts even when the contact has a new one since.
    const received =
      (channel === "email") === (delivery.channel === "email") &&
      delivery.recipient;
    const current = addressOf({ email, phone }, channel);
    return Array.from(new Set([received, current])).flatMap(address =>
      address ? [{ channel, address }] : []
    );
  });
  await recordDecision({
    tenantId: delivery.tenantId,
    contactId: delivery.contactId,
    addresses,
    decision: "withdrawn",
    source: "message_link",
    occurredAt: new Date(),
    createdBy: null,
  });
  await appendAuditEvent({
    tenantId: delivery.tenantId,
    actorUserId: null,
    entityType: "contact",
    entityId: delivery.contactId ?? delivery.accountId,
    eventType: "consent.withdrawn",
    operation: "create",
    oldValue: null,
    newValue: { channels, source: "message_link", deliveryId: delivery.id },
    reason: "The customer stopped messages from the link in a message",
  });
}

/** Mail programs post here from their own unsubscribe button, without opening a page. */
export function registerOptOutRoute(app: Express) {
  app.post("/api/unsubscribe/:token", async (req, res) => {
    const { token } = req.params;
    if (!optOutTokenPattern.test(token)) return res.sendStatus(404);
    try {
      await optOut(token, "channel");
      return res.sendStatus(200);
    } catch (error) {
      if (error instanceof TRPCError) return res.sendStatus(404);
      console.error("[Opt-out]", error);
      return res.sendStatus(500);
    }
  });
}
