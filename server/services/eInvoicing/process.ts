import { and, asc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import {
  eInvoiceDocuments,
  eInvoiceSettings,
  tenants,
} from "../../../drizzle/schema";
import { getDb } from "../../db";
import { decryptSecret } from "../../security/secrets";
import type { Transaction } from "../companyLock";
import {
  documentDetails,
  EtaError,
  findDelivered,
  submissionStatus,
  submitDocument,
  type EtaAccount,
} from "./client";

type Row = typeof eInvoiceDocuments.$inferSelect;
type Changes = Partial<typeof eInvoiceDocuments.$inferInsert>;

/** Documents on their way to the tax authority, or accepted by it. */
export const liveStatuses = [
  "awaiting_signature",
  "signed",
  "submitted",
  "valid",
] as const;
const minute = 60_000;
/** A second back, because the database rounds times to whole seconds. */
export const dueNow = () => new Date(Date.now() - 1000);
/** How long the buyer's refusal or a cancellation is still looked for after sending. */
const watchDays = 10;

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

export const etaAccount = (
  settings: typeof eInvoiceSettings.$inferSelect
): EtaAccount => ({
  environment: settings.environment,
  clientId: settings.clientId,
  clientSecret: decryptSecret(
    settings.clientSecretEncrypted,
    settings.tenantId
  ),
});

/** Whether this invoice, or this return's credit note, is at the tax authority or going there. */
export async function hasLiveDocument(
  tx: Transaction,
  tenantId: string,
  source: { invoiceId: string } | { returnId: string }
) {
  const [row] = await tx
    .select({ id: eInvoiceDocuments.id })
    .from(eInvoiceDocuments)
    // Documents sent for testing do not count once the company works for real.
    .innerJoin(
      eInvoiceSettings,
      and(
        eq(eInvoiceSettings.tenantId, eInvoiceDocuments.tenantId),
        eq(eInvoiceSettings.environment, eInvoiceDocuments.environment)
      )
    )
    .where(
      and(
        eq(eInvoiceDocuments.tenantId, tenantId),
        "returnId" in source
          ? eq(eInvoiceDocuments.returnId, source.returnId)
          : and(
              eq(eInvoiceDocuments.invoiceId, source.invoiceId),
              sql`${eInvoiceDocuments.returnId} IS NULL`
            ),
        inArray(eInvoiceDocuments.status, liveStatuses)
      )
    )
    .limit(1);
  return Boolean(row);
}

const later = (attempts: number, atLeastSeconds = 0) =>
  new Date(
    Date.now() +
      Math.max(
        Math.min(2 ** Math.min(attempts, 6), 60) * minute,
        atLeastSeconds * 1000
      )
  );

async function send(account: EtaAccount, row: Row): Promise<Changes> {
  const db = await database();
  const [earlier] = await db
    .select({ id: eInvoiceDocuments.id })
    .from(eInvoiceDocuments)
    .where(
      and(
        eq(eInvoiceDocuments.tenantId, row.tenantId),
        eq(eInvoiceDocuments.environment, row.environment),
        eq(eInvoiceDocuments.internalId, row.internalId),
        ne(eInvoiceDocuments.id, row.id)
      )
    )
    .limit(1);
  const delivered =
    row.attempts || earlier ? await findDelivered(account, row.document) : null;
  const sent =
    delivered ?? (await submitDocument(account, row.document, row.signature!));
  if ("problem" in sent)
    return { status: "invalid", problem: sent.problem, nextCheckAt: null };
  return {
    status: "submitted",
    uuid: sent.uuid,
    longId: sent.longId || null,
    submissionId: sent.submissionId,
    submittedAt: new Date(),
    problem: null,
    attempts: 0,
    nextCheckAt: new Date(Date.now() + minute / 2),
  };
}

async function check(account: EtaAccount, row: Row): Promise<Changes> {
  let status: Row["status"] = row.status;
  const changes: Changes = {};
  if (row.status === "submitted") {
    const found = await submissionStatus(account, row.submissionId!, row.uuid!);
    status = found.status;
    if (found.longId) changes.longId = found.longId;
    if (status === "submitted")
      return { ...changes, problem: null, nextCheckAt: later(row.attempts) };
  }
  if (status !== "valid" || row.status === "valid") {
    const details = await documentDetails(account, row.uuid!);
    status = details.status;
    changes.problem = details.problem || null;
  }
  const watched =
    row.submittedAt!.getTime() + watchDays * 24 * 60 * minute > Date.now();
  return {
    ...changes,
    ...(status === "valid" ? { problem: null } : {}),
    status,
    attempts: 0,
    nextCheckAt:
      status === "submitted"
        ? later(1)
        : status === "valid" && watched
          ? new Date(Date.now() + 12 * 60 * minute)
          : null,
  };
}

/** Does the next step of one document, unless another process is already doing it. */
export async function processDocument(id: string) {
  const db = await database();
  const [found] = await db
    .select({ row: eInvoiceDocuments, settings: eInvoiceSettings })
    .from(eInvoiceDocuments)
    .innerJoin(
      eInvoiceSettings,
      and(
        eq(eInvoiceSettings.tenantId, eInvoiceDocuments.tenantId),
        eq(eInvoiceSettings.environment, eInvoiceDocuments.environment)
      )
    )
    .where(eq(eInvoiceDocuments.id, id));
  if (!found) return;
  const { row, settings } = found;
  // Moving the time forward claims the document. If this process stops, it becomes due again.
  // An empty problem shows that a try is under way, so "try now" cannot start a second one.
  const [claim] = await db
    .update(eInvoiceDocuments)
    .set({
      nextCheckAt: new Date(Date.now() + 5 * minute),
      attempts: row.attempts + 1,
      problem: null,
    })
    .where(
      and(
        eq(eInvoiceDocuments.id, id),
        eq(eInvoiceDocuments.status, row.status),
        eq(eInvoiceDocuments.attempts, row.attempts),
        inArray(eInvoiceDocuments.status, ["signed", "submitted", "valid"]),
        lte(eInvoiceDocuments.nextCheckAt, new Date())
      )
    );
  if (!claim.affectedRows) return;
  let changes: Changes;
  try {
    const account = etaAccount(settings);
    changes = await (row.status === "signed" ? send : check)(account, row);
  } catch (error) {
    const known = error instanceof EtaError ? error : null;
    if (!known) console.error("[E-invoicing]", error);
    const givenUp = known && !known.temporary && row.status === "signed";
    changes = {
      ...(givenUp ? { status: "failed" as const } : {}),
      problem: known?.message ?? "Something went wrong. Try again.",
      nextCheckAt: givenUp
        ? null
        : later(row.attempts + 1, known?.retryAfterSeconds),
    };
  }
  await db
    .update(eInvoiceDocuments)
    .set(changes)
    .where(
      and(
        eq(eInvoiceDocuments.id, id),
        eq(eInvoiceDocuments.status, row.status)
      )
    );
}

/** Sends and checks everything that is due, for all active companies. */
export async function processDueDocuments() {
  const db = await getDb();
  if (!db) return;
  const due = await db
    .select({ id: eInvoiceDocuments.id })
    .from(eInvoiceDocuments)
    .innerJoin(tenants, eq(tenants.id, eInvoiceDocuments.tenantId))
    .where(
      and(
        eq(tenants.status, "active"),
        inArray(eInvoiceDocuments.status, ["signed", "submitted", "valid"]),
        lte(eInvoiceDocuments.nextCheckAt, new Date())
      )
    )
    .orderBy(asc(eInvoiceDocuments.nextCheckAt))
    .limit(50);
  for (const { id } of due) await processDocument(id);
}

export function startEInvoicing() {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await processDueDocuments();
    } catch (error) {
      console.error("[E-invoicing]", error);
    } finally {
      running = false;
    }
  }, minute).unref();
}
