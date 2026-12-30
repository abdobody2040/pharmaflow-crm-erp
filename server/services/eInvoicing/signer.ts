import { createHash } from "crypto";
import { and, asc, eq } from "drizzle-orm";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { z } from "zod";
import {
  eInvoiceDocuments,
  eInvoiceSettings,
  tenants,
} from "../../../drizzle/schema";
import { openFeatures } from "../../../shared/features";
import { appendAuditEvent, getDb } from "../../db";
import { createRateLimit } from "../../security/httpHardening";
import { canonicalText } from "./document";
import { dueNow, processDocument } from "./process";
import { checkSignature } from "./signature";

export const signerKeyHash = (key: string) =>
  createHash("sha256").update(key).digest("hex");

const signedInput = z.object({
  id: z.string().uuid(),
  signature: z.string().min(1).max(100_000).base64(),
});

/** The company whose signing program sent this request, or null. */
async function signerSettings(req: Request) {
  const key = /^Bearer (pfsign_[\w-]{43})$/.exec(
    req.headers.authorization ?? ""
  )?.[1];
  const db = key && (await getDb());
  if (!db) return null;
  const [found] = await db
    .select({ settings: eInvoiceSettings, features: tenants.features })
    .from(eInvoiceSettings)
    .innerJoin(tenants, eq(tenants.id, eInvoiceSettings.tenantId))
    .where(
      and(
        eq(eInvoiceSettings.signerKeyHash, signerKeyHash(key)),
        eq(tenants.status, "active")
      )
    );
  return found && openFeatures(found.features).includes("eInvoicing")
    ? { db, settings: found.settings }
    : null;
}

const guarded =
  (work: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    work(req, res).catch(error => {
      console.error("[E-invoicing signer]", error);
      if (res.headersSent) return next(error);
      res.status(500).json({ error: "Something went wrong. Try again." });
    });

/**
 * The company's seal is on a USB token in its office, so a small program there asks for
 * the waiting documents, signs them and sends the signatures back.
 */
export function registerSignerRoutes(app: Express) {
  const router = express.Router();
  router.use(
    createRateLimit({ windowMs: 60_000, max: 120, namespace: "signer" })
  );
  router.get(
    "/pending",
    guarded(async (req, res) => {
      const signer = await signerSettings(req);
      if (!signer) return res.status(401).json({ error: "Unknown key" });
      const { db, settings } = signer;
      await db
        .update(eInvoiceSettings)
        .set({ signerSeenAt: new Date(), updatedAt: settings.updatedAt })
        .where(eq(eInvoiceSettings.tenantId, settings.tenantId));
      const rows = await db
        .select()
        .from(eInvoiceDocuments)
        .where(
          and(
            eq(eInvoiceDocuments.tenantId, settings.tenantId),
            eq(eInvoiceDocuments.environment, settings.environment),
            eq(eInvoiceDocuments.status, "awaiting_signature")
          )
        )
        .orderBy(asc(eInvoiceDocuments.createdAt))
        .limit(20);
      return res.json({
        registrationNumber: settings.registrationNumber,
        documents: rows.map(row => ({
          id: row.id,
          number: row.internalId,
          text: canonicalText(JSON.parse(row.document)),
        })),
      });
    })
  );
  router.post(
    "/signatures",
    guarded(async (req, res) => {
      const signer = await signerSettings(req);
      if (!signer) return res.status(401).json({ error: "Unknown key" });
      const input = signedInput.safeParse(req.body);
      if (!input.success)
        return res
          .status(400)
          .json({ error: "The signature could not be read" });
      const { db, settings } = signer;
      const { id, signature } = input.data;
      const waiting = and(
        eq(eInvoiceDocuments.tenantId, settings.tenantId),
        eq(eInvoiceDocuments.id, id),
        eq(eInvoiceDocuments.status, "awaiting_signature")
      );
      const [row] = await db.select().from(eInvoiceDocuments).where(waiting);
      if (!row)
        return res
          .status(409)
          .json({ error: "This document is not waiting for a signature" });
      try {
        checkSignature(
          signature,
          canonicalText(JSON.parse(row.document)),
          settings.registrationNumber
        );
      } catch (error) {
        const problem = (error as Error).message;
        await db.update(eInvoiceDocuments).set({ problem }).where(waiting);
        return res.status(422).json({ error: problem });
      }
      const [saved] = await db
        .update(eInvoiceDocuments)
        .set({
          signature,
          status: "signed",
          problem: null,
          nextCheckAt: dueNow(),
        })
        .where(waiting);
      if (saved.affectedRows) {
        await appendAuditEvent({
          tenantId: settings.tenantId,
          actorUserId: null,
          entityType: "e_invoice",
          entityId: id,
          eventType: "e_invoice.signed",
          operation: "status_change",
          oldValue: null,
          newValue: { internalId: row.internalId },
          reason: "Signed by the company's signing program",
        });
        processDocument(id).catch(error =>
          console.error("[E-invoicing]", error)
        );
      }
      return res.json({ ok: true });
    })
  );
  app.use("/api/e-invoicing/signer", router);
}
