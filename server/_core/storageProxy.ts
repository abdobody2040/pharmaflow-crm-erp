import type { Express } from "express";
import { createContext } from "./context";
import { ENV } from "./env";
import type { User } from "../../drizzle/schema";
import { expenseReports } from "../../drizzle/schema";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db";
import { reviewerRoles as expenseReviewers } from "../routers/hr";
import { readers as documentReaders } from "../routers/documents";
import { storageDirectory, usesStorageService } from "../storage";

const includes = (roles: readonly string[], role: string) => roles.includes(role);

/** The same people who see the record on screen. An area nobody has listed stays closed. */
async function mayOpen(user: User, key: string) {
  const [tenantId, area] = key.split("/");
  if (!user.tenantId || tenantId !== user.tenantId) return false;
  if (area === "clm") return true;
  if (area === "documents") return includes(documentReaders, user.role);
  if (area !== "expenses") return false;
  if (includes(expenseReviewers, user.role)) return true;
  const [own] = await (await getDb())!
    .select({ id: expenseReports.id })
    .from(expenseReports)
    .where(
      and(
        eq(expenseReports.tenantId, tenantId),
        eq(expenseReports.employeeUserId, user.id),
        eq(expenseReports.receiptKey, key)
      )
    )
    .limit(1);
  return Boolean(own);
}

export function registerStorageProxy(app: Express) {
  app.get("/manus-storage/*", async (req, res) => {
    const key = (req.params as Record<string, string>)[0];
    if (!key) {
      res.status(400).send("Missing storage key");
      return;
    }

    const { user } = await createContext({ req, res } as Parameters<typeof createContext>[0]);
    if (!user || user.status !== "active") {
      res.status(401).send("Sign in first");
      return;
    }
    if (key.includes("..") || !(await mayOpen(user, key).catch(() => false))) {
      res.status(403).send("Not allowed");
      return;
    }

    if (!usesStorageService()) {
      res.set("Cache-Control", "private, no-store");
      // Browsers show pictures, PDF files and videos themselves. Office files are downloaded.
      if (/\.(docx|xlsx)$/.test(key)) res.attachment();
      res.sendFile(key, { root: storageDirectory(), cacheControl: false }, error => {
        if (error && !res.headersSent) res.status(404).send("File not found");
      });
      return;
    }

    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/",
      );
      forgeUrl.searchParams.set("path", key);

      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` },
      });

      if (!forgeResp.ok) {
        const body = await forgeResp.text().catch(() => "");
        console.error(`[StorageProxy] forge error: ${forgeResp.status} ${body}`);
        res.status(502).send("Storage backend error");
        return;
      }

      const { url } = (await forgeResp.json()) as { url: string };
      if (!url) {
        res.status(502).send("Empty signed URL from backend");
        return;
      }

      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch (err) {
      console.error("[StorageProxy] failed:", err);
      res.status(502).send("Storage proxy error");
    }
  });
}
