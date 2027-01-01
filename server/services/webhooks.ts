import { createHash, createHmac } from "crypto";
import type { LookupAddress } from "dns";
import { lookup } from "dns/promises";
import { request } from "https";
import { isIP } from "net";
import { and, asc, eq, lte } from "drizzle-orm";
import {
  tenants,
  webhookDeliveryLogs,
  webhookEndpoints,
} from "../../drizzle/schema";
import { openFeatures } from "../../shared/features";
import { isWebhookEvent, webhookEvents } from "../../shared/integrations";
import { getDb } from "../db";
import { eventRecord, type Database } from "../publicApi/resources";

const minute = 60_000;
/** Minutes to wait after each failed attempt: eight attempts over about two days. */
const waits = [1, 5, 30, 120, 360, 720, 1440];

export const isUnsafeHost = (hostname: string) => {
  // Addresses keep their brackets in a URL: [::1].
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  )
    return true;
  if (isIP(host) === 4) {
    const [a, b, c] = host.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(host) === 6)
    return (
      host === "::" ||
      host === "::1" ||
      host.startsWith("::ffff:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80:") ||
      host.startsWith("2001:db8:")
    );
  return false;
};

/** Browser tests receive messages on this computer; a production server never does. */
const standIn = (endpointUrl: string) =>
  process.env.NODE_ENV === "development" &&
  new URL(endpointUrl).hostname === "webhooks.test"
    ? process.env.WEBHOOK_TEST_URL
    : undefined;

export async function assertPublicWebhookTarget(
  endpointUrl: string,
  resolveHost: typeof lookup = lookup
) {
  const url = new URL(endpointUrl);
  if (isUnsafeHost(url.hostname)) {
    throw new Error("Webhook target does not resolve to a public address");
  }
  if (standIn(endpointUrl)) return [];
  const answers = await Promise.race([
    resolveHost(url.hostname, { all: true, verbatim: true }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Webhook DNS lookup timed out")), 2000)
    ),
  ]);
  if (!answers.length || answers.some(answer => isUnsafeHost(answer.address))) {
    throw new Error("Webhook target does not resolve to a public address");
  }
  return answers;
}

/** Connects only to the addresses that were checked, so a second DNS answer cannot redirect it. */
export function postWebhook(
  endpointUrl: string,
  answers: LookupAddress[],
  headers: Record<string, string>,
  body: string
) {
  return new Promise<number>((resolve, reject) => {
    const outgoing = request(
      endpointUrl,
      {
        method: "POST",
        headers: { ...headers, "content-length": Buffer.byteLength(body) },
        signal: AbortSignal.timeout(5000),
        lookup: (_host, options, done) =>
          options.all
            ? done(null, answers)
            : done(null, answers[0].address, answers[0].family),
      },
      response => {
        resolve(response.statusCode ?? 0);
        response.destroy();
      }
    );
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

async function post(
  url: string,
  headers: Record<string, string>,
  body: string
) {
  const answers = await assertPublicWebhookTarget(url);
  const local = standIn(url);
  return local
    ? (await fetch(local, { method: "POST", headers, body })).status
    : postWebhook(url, answers, headers, body);
}

/**
 * Each address has its own secret, made from the server's key. One secret for the whole server
 * would let one customer forge messages to another.
 */
export function webhookSecret(endpointId: string) {
  const key = process.env.WEBHOOK_SIGNING_KEY;
  if (!key) throw new Error("WEBHOOK_SIGNING_KEY is not set on the server");
  return `whsec_${createHmac("sha256", key).update(`webhook:${endpointId}`).digest("base64")}`;
}

/** The signature of standardwebhooks.com, which ready-made libraries can check. */
export function signedHeaders(
  endpointId: string,
  messageId: string,
  body: string,
  now = new Date()
) {
  const seconds = Math.floor(now.getTime() / 1000);
  const secret = Buffer.from(
    webhookSecret(endpointId).slice("whsec_".length),
    "base64"
  );
  const signature = createHmac("sha256", secret)
    .update(`${messageId}.${seconds}.${body}`)
    .digest("base64");
  return {
    "content-type": "application/json",
    "user-agent": "PharmaFlow-Webhooks/1",
    "webhook-id": messageId,
    "webhook-timestamp": String(seconds),
    "webhook-signature": `v1,${signature}`,
  };
}

type Message = typeof webhookDeliveryLogs.$inferSelect;

/** The record as it is now: a later attempt carries the later state, never an old one. */
async function content(db: Database, message: Message) {
  const { id, tenantId, eventType, entityId, apiKeyId, createdAt } = message;
  const data =
    entityId && isWebhookEvent(eventType)
      ? await eventRecord(db, tenantId, eventType, entityId)
      : { message: "Test message from PharmaFlow" };
  return (
    data &&
    JSON.stringify({
      id,
      type: eventType,
      createdAt: createdAt.toISOString(),
      apiKeyId,
      data,
    })
  );
}

/** Tries one waiting message, unless another process already took it. */
export async function deliver(messageId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [found] = await db
    .select({
      message: webhookDeliveryLogs,
      endpointUrl: webhookEndpoints.endpointUrl,
      endpointStatus: webhookEndpoints.status,
      features: tenants.features,
    })
    .from(webhookDeliveryLogs)
    .innerJoin(
      webhookEndpoints,
      eq(webhookEndpoints.id, webhookDeliveryLogs.endpointId)
    )
    .innerJoin(tenants, eq(tenants.id, webhookDeliveryLogs.tenantId))
    .where(
      and(
        eq(webhookDeliveryLogs.id, messageId),
        eq(webhookDeliveryLogs.deliveryStatus, "pending")
      )
    );
  if (!found || found.endpointStatus !== "active") return null;
  const { message, endpointUrl } = found;
  const attempts = message.attempts + 1;
  // Moving the time forward claims the message. If this process stops, it becomes due again.
  const [claim] = await db
    .update(webhookDeliveryLogs)
    .set({ attempts, nextAttemptAt: new Date(Date.now() + 5 * minute) })
    .where(
      and(
        eq(webhookDeliveryLogs.id, messageId),
        eq(webhookDeliveryLogs.deliveryStatus, "pending"),
        eq(webhookDeliveryLogs.attempts, message.attempts)
      )
    );
  if (!claim.affectedRows) return null;

  const started = Date.now();
  let httpStatus: number | null = null;
  let problem: string | null = null;
  let payloadHash: string | null = null;
  let hopeless = !message.entityId;
  const open = openFeatures(found.features);
  const feature = isWebhookEvent(message.eventType)
    ? webhookEvents[message.eventType].feature
    : null;
  try {
    const body =
      open.includes("integrations") && (!feature || open.includes(feature))
        ? await content(db, message)
        : null;
    if (!body) {
      hopeless = true;
      problem = "This feature is not open for your company.";
    } else {
      payloadHash = createHash("sha256").update(body).digest("hex");
      httpStatus = await post(
        endpointUrl,
        signedHeaders(message.endpointId, message.id, body),
        body
      );
      // Redirects are not followed, so they count as failures.
      if (httpStatus < 200 || httpStatus >= 300) problem = `HTTP ${httpStatus}`;
    }
  } catch (error) {
    problem = error instanceof Error ? error.message.slice(0, 500) : "Failed";
  }
  const wait = hopeless ? undefined : waits[attempts - 1];
  const deliveryStatus = !problem ? "delivered" : wait ? "pending" : "failed";
  await db
    .update(webhookDeliveryLogs)
    .set({
      deliveryStatus,
      httpStatus,
      payloadHash,
      responseSummary: problem,
      attemptedAt: new Date(started),
      durationMs: Date.now() - started,
      nextAttemptAt:
        deliveryStatus === "pending"
          ? new Date(Date.now() + wait! * minute)
          : null,
    })
    .where(eq(webhookDeliveryLogs.id, messageId));
  return { deliveryStatus, httpStatus, problem };
}

/** Sends what is due. Each address has its own turn, so a slow one does not hold up the rest. */
export async function deliverDue() {
  const db = await getDb();
  if (!db) return;
  const due = and(
    eq(webhookDeliveryLogs.deliveryStatus, "pending"),
    lte(webhookDeliveryLogs.nextAttemptAt, new Date())
  );
  const endpoints = await db
    .selectDistinct({ id: webhookDeliveryLogs.endpointId })
    .from(webhookDeliveryLogs)
    .innerJoin(
      webhookEndpoints,
      eq(webhookEndpoints.id, webhookDeliveryLogs.endpointId)
    )
    .innerJoin(tenants, eq(tenants.id, webhookDeliveryLogs.tenantId))
    .where(
      and(
        due,
        eq(webhookEndpoints.status, "active"),
        eq(tenants.status, "active")
      )
    );
  const sendTo = async (endpointId: string) => {
    const messages = await db
      .select({ id: webhookDeliveryLogs.id })
      .from(webhookDeliveryLogs)
      .where(and(due, eq(webhookDeliveryLogs.endpointId, endpointId)))
      .orderBy(asc(webhookDeliveryLogs.nextAttemptAt))
      .limit(100);
    for (const { id } of messages) {
      const result = await deliver(id);
      // An address that does not answer would use the whole turn on waiting.
      if (result?.problem && !result.httpStatus) break;
    }
  };
  for (let start = 0; start < endpoints.length; start += 10)
    await Promise.all(
      endpoints.slice(start, start + 10).map(({ id }) => sendTo(id))
    );
}

export function startWebhooks() {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await deliverDue();
    } catch (error) {
      console.error("[Webhooks]", error);
    } finally {
      running = false;
    }
  }, 10_000).unref();
}
