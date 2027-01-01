import { createHash } from "crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  messageConsents,
  type contacts,
  type privacySettings,
} from "../../drizzle/schema";
import type { ConsentDecision, MessageChannel } from "../../shared/privacy";
import { getDb } from "../db";

type Contact = Pick<
  typeof contacts.$inferSelect,
  "id" | "email" | "phone" | "status"
>;
type Database = Pick<
  NonNullable<Awaited<ReturnType<typeof getDb>>>,
  "select" | "insert"
>;
export type ConsentState = {
  decision: ConsentDecision;
  source: (typeof messageConsents.$inferSelect)["source"];
  occurredAt: Date;
};

export const addressOf = (
  contact: Pick<Contact, "email" | "phone">,
  channel: MessageChannel
) => (channel === "email" ? contact.email : contact.phone)?.trim() || null;

/** The same number is written as 0100…, 0020100… and +20 100…; all of them are one person. */
function normalize(channel: MessageChannel, address: string) {
  if (channel === "email") return address.trim().toLowerCase();
  const digits = address
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\D/g, "")
    .replace(/^00/, "");
  return digits.startsWith("0") ? `20${digits.slice(1)}` : digits;
}

export const hashAddress = (
  tenantId: string,
  channel: MessageChannel,
  address: string
) =>
  createHash("sha256")
    .update(
      `${tenantId}|${channel === "email" ? "email" : "phone"}|${normalize(channel, address)}`
    )
    .digest("hex");

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

/**
 * The latest decision for each address, by when it was made and not when it was typed in, so
 * an old paper form recorded today does not undo a later refusal.
 */
export async function consentByAddress(
  tenantId: string,
  channel: MessageChannel,
  hashes: string[]
): Promise<Map<string, ConsentState>> {
  const latest = new Map<string, ConsentState>();
  if (!hashes.length) return latest;
  const db = await database();
  const unique = Array.from(new Set(hashes));
  for (let start = 0; start < unique.length; start += 1000) {
    const rows = await db
      .select()
      .from(messageConsents)
      .where(
        and(
          eq(messageConsents.tenantId, tenantId),
          eq(messageConsents.channel, channel),
          inArray(messageConsents.addressHash, unique.slice(start, start + 1000))
        )
      )
      .orderBy(asc(messageConsents.occurredAt), asc(messageConsents.id));
    for (const { addressHash, decision, source, occurredAt } of rows)
      latest.set(addressHash, { decision, source, occurredAt });
  }
  return latest;
}

/** Nobody is messaged by default: only a recorded agreement for this very address counts. */
export async function mayMessage(
  tenantId: string,
  channel: MessageChannel,
  address: string
) {
  const hash = hashAddress(tenantId, channel, address);
  return (
    (await consentByAddress(tenantId, channel, [hash])).get(hash)?.decision ===
    "granted"
  );
}

export async function splitByConsent<T extends { address: string }>(
  tenantId: string,
  channel: MessageChannel,
  people: T[]
) {
  const states = await consentByAddress(
    tenantId,
    channel,
    people.map(person => hashAddress(tenantId, channel, person.address))
  );
  const agreed = people.filter(
    person =>
      states.get(hashAddress(tenantId, channel, person.address))?.decision ===
      "granted"
  );
  return { agreed, withoutConsent: people.length - agreed.length };
}

export async function recordDecision(
  input: {
    tenantId: string;
    contactId: string | null;
    addresses: Array<{ channel: MessageChannel; address: string }>;
    decision: ConsentDecision;
    source: ConsentState["source"];
    note?: string | null;
    occurredAt: Date;
    createdBy: number | null;
  },
  db?: Database
) {
  const { addresses, ...rest } = input;
  if (!addresses.length) return;
  await (db ?? (await database())).insert(messageConsents).values(
    addresses.map(({ channel, address }) => ({
      ...rest,
      channel,
      note: rest.note || null,
      addressHash: hashAddress(input.tenantId, channel, address),
    }))
  );
}

export const optOutLink = (token: string) =>
  new URL(`/unsubscribe/${token}`, process.env.APP_URL).toString();

/** The law asks each marketing message for its sender, an address, its purpose and a way out. */
export function withLegalFooter(
  channel: MessageChannel,
  body: string,
  sender: Pick<
    typeof privacySettings.$inferSelect,
    "senderName" | "contactAddress"
  >,
  link: string
) {
  // WhatsApp sends an approved template: its text is fixed, and its button carries the link.
  if (channel === "whatsapp") return body;
  if (channel === "sms")
    return `${body}\n${sender.senderName} (رسالة تسويقية) ${sender.contactAddress}\nلإيقاف الرسائل: ${link}`;
  return [
    body,
    "--",
    `رسالة تسويقية من ${sender.senderName}، ${sender.contactAddress}\nلإيقاف هذه الرسائل: ${link}`,
    `Marketing message from ${sender.senderName}, ${sender.contactAddress}\nTo stop these messages: ${link}`,
  ].join("\n\n");
}
