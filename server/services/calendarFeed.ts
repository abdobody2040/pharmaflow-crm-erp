import { createHash, randomBytes } from "crypto";
import type { Request, Response } from "express";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import {
  accounts,
  calendarFeeds,
  plannedVisits,
  users,
} from "../../drizzle/schema";
import { openFeatures } from "../../shared/features";
import { getDb, getTenantById } from "../db";
import type { TenantScope } from "../security/access";

const DAY = 86_400_000;
const DEFAULT_LENGTH = 30 * 60_000;
const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

async function saveToken(scope: TenantScope, tokenHash: string | null) {
  const db = await database();
  await db
    .insert(calendarFeeds)
    .values({ userId: scope.userId, tenantId: scope.tenantId, tokenHash })
    .onDuplicateKeyUpdate({ set: { tokenHash } });
}

export async function calendarFeedIsActive(scope: TenantScope) {
  const db = await getDb();
  if (!db) return false;
  const [feed] = await db
    .select({ tokenHash: calendarFeeds.tokenHash })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.userId, scope.userId))
    .limit(1);
  return Boolean(feed?.tokenHash);
}

/** The address is shown once. Making a new one ends the old one. */
export async function createCalendarFeed(scope: TenantScope) {
  const token = randomBytes(32).toString("base64url");
  await saveToken(scope, hashToken(token));
  return `/api/calendar/${token}.ics`;
}

export const turnOffCalendarFeed = (scope: TenantScope) =>
  saveToken(scope, null);

type CalendarVisit = {
  id: string;
  accountName: string;
  address: string | null;
  objective: string | null;
  plannedStartAt: Date;
  plannedEndAt: Date | null;
  updatedAt: Date;
};

const stamp = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");
const escape = (text: string) =>
  text.replace(/[\\;,]/g, "\\$&").replace(/\r\n|\r|\n/g, "\\n");

/** RFC 5545 limits a line to 75 bytes, and a character must not be cut in half. */
function fold(line: string) {
  const parts = [""];
  let bytes = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character);
    if (bytes + size > 74) {
      parts.push("");
      bytes = 0;
    }
    parts[parts.length - 1] += character;
    bytes += size;
  }
  return parts.join("\r\n ");
}

export function visitCalendar(visits: CalendarVisit[]) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PharmaFlow//Planned visits//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:PharmaFlow",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
    ...visits.flatMap(visit => [
      "BEGIN:VEVENT",
      `UID:${visit.id}@pharmaflow`,
      `DTSTAMP:${stamp(visit.updatedAt)}`,
      `DTSTART:${stamp(visit.plannedStartAt)}`,
      `DTEND:${stamp(
        visit.plannedEndAt ??
          new Date(visit.plannedStartAt.getTime() + DEFAULT_LENGTH)
      )}`,
      `SUMMARY:${escape(visit.accountName)}`,
      ...(visit.objective ? [`DESCRIPTION:${escape(visit.objective)}`] : []),
      ...(visit.address ? [`LOCATION:${escape(visit.address)}`] : []),
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return lines.map(line => `${fold(line)}\r\n`).join("");
}

/** Calendar services cannot sign in, so the unguessable address is the only key. */
export async function serveCalendarFeed(req: Request, res: Response) {
  const refuse = () => void res.status(404).type("text").send("Not found");
  const token = /^([A-Za-z0-9_-]{43})\.ics$/.exec(req.params.file)?.[1];
  if (!token) return refuse();
  try {
    const db = await database();
    const [owner] = await db
      .select({ id: users.id, tenantId: calendarFeeds.tenantId })
      .from(calendarFeeds)
      .innerJoin(users, eq(calendarFeeds.userId, users.id))
      .where(
        and(
          eq(calendarFeeds.tokenHash, hashToken(token)),
          eq(users.tenantId, calendarFeeds.tenantId),
          eq(users.status, "active"),
          inArray(users.role, ["admin", "manager", "rep"])
        )
      )
      .limit(1);
    const tenant = owner && (await getTenantById(owner.tenantId));
    if (
      tenant?.status !== "active" ||
      !openFeatures(tenant.features).includes("visits")
    )
      return refuse();
    const visits = await db
      .select({
        id: plannedVisits.id,
        accountName: accounts.name,
        address: accounts.address,
        objective: plannedVisits.objective,
        plannedStartAt: plannedVisits.plannedStartAt,
        plannedEndAt: plannedVisits.plannedEndAt,
        updatedAt: plannedVisits.updatedAt,
      })
      .from(plannedVisits)
      .innerJoin(accounts, eq(plannedVisits.accountId, accounts.id))
      .where(
        and(
          eq(plannedVisits.tenantId, owner.tenantId),
          eq(plannedVisits.repUserId, owner.id),
          inArray(plannedVisits.status, ["planned", "completed"]),
          gte(plannedVisits.plannedStartAt, new Date(Date.now() - 30 * DAY)),
          lte(plannedVisits.plannedStartAt, new Date(Date.now() + 180 * DAY))
        )
      )
      .orderBy(plannedVisits.plannedStartAt)
      .limit(2000);
    res.type("text/calendar; charset=utf-8").send(visitCalendar(visits));
  } catch (error) {
    console.error("[Calendar] Feed failed", error);
    res.status(503).type("text").send("Try again later");
  }
}
