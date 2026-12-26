import { randomBytes, randomUUID } from "crypto";
import {
  expect,
  test as base,
  type APIRequestContext,
} from "@playwright/test";
import mysql from "mysql2/promise";
import { hashPassword } from "../server/security/localJwt";

type EphemeralIdentity = {
  close: () => Promise<void>;
  email: string;
  password: string;
  tenantSlug: string;
};

function databaseConfig() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required to create the ephemeral authenticated E2E fixture."
    );
  }
  const parsed = new URL(databaseUrl);
  const localHosts = new Set(["localhost", "127.0.0.1", "mysql"]);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
    allowPublicKeyRetrieval:
      parsed.searchParams.get("allowPublicKeyRetrieval") === "true",
    ssl: localHosts.has(parsed.hostname)
      ? undefined
      : { rejectUnauthorized: true },
  };
}

async function createEphemeralIdentity(): Promise<EphemeralIdentity> {
  const connection = await mysql.createConnection(databaseConfig());
  const suffix = randomUUID().replaceAll("-", "");
  const tenantId = randomUUID();
  const tenantSlug = `e2e-${suffix.slice(0, 20)}`;
  const email = `qa-${suffix.slice(0, 16)}@e2e.local`;
  const password = randomBytes(24).toString("base64url");
  const openId = `e2e:${suffix}`;
  const passwordHash = await hashPassword(password);
  let userId: number | null = null;

  try {
    await connection.execute(
      "INSERT INTO tenants (id, slug, legalName, displayName, planTier, billingStatus, status, region, dataRetentionDays) VALUES (?, ?, ?, ?, 'starter', 'trial', 'active', 'test', '30')",
      [tenantId, tenantSlug, "Ephemeral Playwright QA", "Ephemeral E2E"]
    );
    const [result] = await connection.execute<mysql.ResultSetHeader>(
      "INSERT INTO users (openId, tenantId, name, email, passwordHash, loginMethod, role, status) VALUES (?, ?, ?, ?, ?, 'local_jwt', 'admin', 'active')",
      [openId, tenantId, "Ephemeral QA Admin", email, passwordHash]
    );
    userId = result.insertId;
  } catch (error) {
    await connection.execute("DELETE FROM tenants WHERE id = ?", [tenantId]);
    await connection.end();
    throw error;
  }

  return {
    email,
    password,
    tenantSlug,
    close: async () => {
      try {
        if (userId)
          await connection.execute("DELETE FROM users WHERE id = ?", [userId]);
        await connection.execute("DELETE FROM tenants WHERE id = ?", [
          tenantId,
        ]);
      } catch (error) {
        if ((error as { code?: string }).code !== "ER_ROW_IS_REFERENCED_2")
          throw error;
        // Audit evidence is append-only, so a tenant that has some is suspended instead.
        // A request still running may add it at any moment, so this is not checked beforehand.
        await connection.execute(
          "UPDATE tenants SET status = 'suspended' WHERE id = ?",
          [tenantId]
        );
      } finally {
        await connection.end();
      }
    },
  };
}

type Credentials = Pick<EphemeralIdentity, "email" | "password" | "tenantSlug">;

async function signIn(
  request: APIRequestContext,
  baseURL: string,
  { email, password, tenantSlug }: Credentials,
  returnToken = false
): Promise<string | null> {
  const response = await request.post(`${baseURL}/api/trpc/auth.localLogin`, {
    data: { json: { email, password, tenantSlug, returnToken } },
  });
  const text = await response.text();
  if (!response.ok())
    throw new Error(
      `Ephemeral localLogin failed with ${response.status()}: ${text.slice(0, 500)}`
    );
  return JSON.parse(text).result.data.json.token;
}

/** A bearer token like the mobile app's, for calling the API as a chosen person. */
export const accessToken = (
  request: APIRequestContext,
  baseURL: string,
  credentials: Credentials
) => signIn(request, baseURL, credentials, true);

export const test = base.extend<{
  authenticatedPage: import("@playwright/test").Page;
  identity: EphemeralIdentity;
}>({
  identity: async ({}, use) => {
    const identity = await createEphemeralIdentity();
    try {
      await use(identity);
    } finally {
      await identity.close();
    }
  },
  authenticatedPage: async ({ page, baseURL, identity }, use) => {
    // The sign-in cookie is shared between page.request and the page itself.
    await signIn(page.request, baseURL!, identity);
    await page.goto("/");
    await use(page);
  },
});

export { expect };
