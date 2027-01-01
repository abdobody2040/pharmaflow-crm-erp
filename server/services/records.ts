import { TRPCError } from "@trpc/server";
import { appendAuditEvent, getDb } from "../db";
import type { TenantScope } from "../security/access";
import type { Transaction } from "./companyLock";

export type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** For reads that run on their own or inside a change. */
export type Reader = Database | Transaction;

export const fail = (
  message: string,
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" = "BAD_REQUEST"
) => new TRPCError({ code, message });

export async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

/** Call after the transaction commits, because it uses its own connection. */
export const audit = (
  scope: TenantScope,
  entityType: string,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string,
  operation: "create" | "status_change" = "create"
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType,
    entityId,
    eventType,
    operation,
    oldValue: null,
    newValue,
    reason,
  });

const cairo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });
/** The calendar day in Egypt, `days` from now, as YYYY-MM-DD. */
export const businessDay = (days = 0) =>
  cairo.format(new Date(Date.now() + days * 86_400_000));
