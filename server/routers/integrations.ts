import { randomBytes, randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  integrationApiKeys,
  users,
  webhookDeliveryLogs,
  webhookEndpoints,
} from "../../drizzle/schema";
import { apiScopeKeys, webhookEventKeys } from "../../shared/integrations";
import { appendAuditEvent, getDb } from "../db";
import { apiKeyHash } from "../publicApi/keys";
import { resolveTenantScope } from "../security/access";
import {
  assertPublicWebhookTarget,
  deliver,
  isUnsafeHost,
  webhookSecret,
} from "../services/webhooks";
import { router, tenantRoleProcedure } from "../_core/trpc";

const admins = ["admin"] as const;
/** Refuses an address that is not on the public internet, in words for the administrator. */
async function checkAddress(endpointUrl: string) {
  const url = URL.canParse(endpointUrl) ? new URL(endpointUrl) : null;
  const refuse = (message: string) =>
    new TRPCError({ code: "BAD_REQUEST", message });
  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    isUnsafeHost(url.hostname)
  )
    throw refuse("Use a public address that starts with https://");
  await assertPublicWebhookTarget(endpointUrl).catch(() => {
    throw refuse("This address was not found on the internet.");
  });
}

async function ownedEndpoint(tenantId: string, id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [endpoint] = await db
    .select()
    .from(webhookEndpoints)
    .where(
      and(eq(webhookEndpoints.tenantId, tenantId), eq(webhookEndpoints.id, id))
    )
    .limit(1);
  if (!endpoint) throw new Error("Webhook endpoint not found in the tenant");
  return endpoint;
}
async function evidence(
  scope: ReturnType<typeof resolveTenantScope>,
  entityType: string,
  entityId: string,
  eventType: string,
  operation: "create" | "status_change" | "access",
  newValue: unknown,
  reason: string
) {
  await appendAuditEvent({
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
}

export const integrationsRouter = router({
  apiKeys: router({
    list: tenantRoleProcedure(admins).query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      const rows = await db
        .select({
          key: integrationApiKeys,
          issuerName: users.name,
          issuerStatus: users.status,
        })
        .from(integrationApiKeys)
        .innerJoin(users, eq(users.id, integrationApiKeys.createdBy))
        .where(
          eq(
            integrationApiKeys.tenantId,
            resolveTenantScope(ctx.user!).tenantId
          )
        )
        .orderBy(desc(integrationApiKeys.createdAt))
        .limit(100);
      return rows.map(({ key: { keyHash: _hash, ...key }, ...issuer }) => ({
        ...key,
        ...issuer,
        status:
          key.status === "active" &&
          key.expiresAt &&
          key.expiresAt <= new Date()
            ? ("expired" as const)
            : key.status,
      }));
    }),
    issue: tenantRoleProcedure(admins)
      .input(
        z.object({
          label: z.string().trim().min(2).max(160),
          scopes: z.array(z.enum(apiScopeKeys)).min(1),
          expiresAt: z.date().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.expiresAt && input.expiresAt <= new Date())
          throw new Error("API key expiry must be in the future");
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const apiKey = `pf_v1_${randomBytes(32).toString("base64url")}`;
        const prefix = apiKey.slice(0, 18);
        const id = randomUUID();
        await db.insert(integrationApiKeys).values({
          id,
          tenantId: scope.tenantId,
          label: input.label,
          apiVersion: "v1",
          keyPrefix: prefix,
          keyHash: apiKeyHash(apiKey),
          scopes: input.scopes,
          expiresAt: input.expiresAt ?? null,
          createdBy: scope.userId,
        });
        await evidence(
          scope,
          "integration_api_key",
          id,
          "integration.api_key_issued",
          "create",
          {
            label: input.label,
            apiVersion: "v1",
            scopes: input.scopes,
            keyPrefix: prefix,
          },
          "Versioned API key issued; raw secret displayed once"
        );
        return { id, apiKey, keyPrefix: prefix, apiVersion: "v1" as const };
      }),
    revoke: tenantRoleProcedure(admins)
      .input(
        z.object({
          id: z.string().uuid(),
          reason: z.string().trim().min(3).max(2000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const [key] = await db
          .select()
          .from(integrationApiKeys)
          .where(
            and(
              eq(integrationApiKeys.tenantId, scope.tenantId),
              eq(integrationApiKeys.id, input.id)
            )
          )
          .limit(1);
        if (!key || key.status !== "active")
          throw new Error("Only an active tenant API key can be revoked");
        await db
          .update(integrationApiKeys)
          .set({ status: "revoked", revokedAt: new Date() })
          .where(
            and(
              eq(integrationApiKeys.tenantId, scope.tenantId),
              eq(integrationApiKeys.id, key.id)
            )
          );
        await evidence(
          scope,
          "integration_api_key",
          key.id,
          "integration.api_key_revoked",
          "status_change",
          { status: "revoked" },
          input.reason
        );
        return { id: key.id };
      }),
  }),
  webhooks: router({
    list: tenantRoleProcedure(admins).query(async ({ ctx }) => {
      const db = await getDb();
      if (!db) return [];
      return db
        .select()
        .from(webhookEndpoints)
        .where(
          eq(webhookEndpoints.tenantId, resolveTenantScope(ctx.user!).tenantId)
        )
        .orderBy(desc(webhookEndpoints.createdAt))
        .limit(100);
    }),
    deliveries: tenantRoleProcedure(admins)
      .input(z.object({ endpointId: z.string().uuid().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) return [];
        const where = [eq(webhookDeliveryLogs.tenantId, scope.tenantId)];
        if (input?.endpointId)
          where.push(eq(webhookDeliveryLogs.endpointId, input.endpointId));
        return db
          .select()
          .from(webhookDeliveryLogs)
          .where(and(...where))
          .orderBy(desc(webhookDeliveryLogs.createdAt))
          .limit(100);
      }),
    register: tenantRoleProcedure(admins)
      .input(
        z.object({
          name: z.string().trim().min(2).max(160),
          endpointUrl: z.string().trim().max(2048),
          eventTypes: z.array(z.enum(webhookEventKeys)).min(1),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await checkAddress(input.endpointUrl);
        const id = randomUUID();
        // Before saving: without the server's key no message could be signed.
        const secret = webhookSecret(id);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        await db.insert(webhookEndpoints).values({
          id,
          tenantId: scope.tenantId,
          name: input.name,
          endpointUrl: input.endpointUrl,
          payloadVersion: "v1",
          eventTypes: input.eventTypes,
          createdBy: scope.userId,
        });
        await evidence(
          scope,
          "webhook_endpoint",
          id,
          "integration.webhook_registered",
          "create",
          {
            name: input.name,
            endpointUrl: input.endpointUrl,
            payloadVersion: "v1",
            eventTypes: input.eventTypes,
          },
          "Controlled HTTPS webhook registered"
        );
        return { id, secret };
      }),
    /** The other system needs it to check that a message really came from here. */
    secret: tenantRoleProcedure(admins)
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await ownedEndpoint(scope.tenantId, input.id);
        await evidence(
          scope,
          "webhook_endpoint",
          input.id,
          "integration.webhook_secret_viewed",
          "access",
          null,
          "Webhook signing secret shown to an administrator"
        );
        return { secret: webhookSecret(input.id) };
      }),
    setStatus: tenantRoleProcedure(admins)
      .input(
        z.object({
          id: z.string().uuid(),
          status: z.enum(["active", "paused", "revoked"]),
          reason: z.string().trim().min(3).max(2000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const endpoint = await ownedEndpoint(scope.tenantId, input.id);
        if (endpoint.status === "revoked")
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This address was removed. Add it again.",
          });
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        await db
          .update(webhookEndpoints)
          .set({ status: input.status })
          .where(
            and(
              eq(webhookEndpoints.tenantId, scope.tenantId),
              eq(webhookEndpoints.id, input.id)
            )
          );
        if (input.status === "revoked")
          await db
            .update(webhookDeliveryLogs)
            .set({
              deliveryStatus: "failed",
              nextAttemptAt: null,
              responseSummary: "This address was removed.",
            })
            .where(
              and(
                eq(webhookDeliveryLogs.tenantId, scope.tenantId),
                eq(webhookDeliveryLogs.endpointId, input.id),
                eq(webhookDeliveryLogs.deliveryStatus, "pending")
              )
            );
        await evidence(
          scope,
          "webhook_endpoint",
          input.id,
          "integration.webhook_status_changed",
          "status_change",
          { status: input.status },
          input.reason
        );
        return { id: input.id };
      }),
    dispatchTest: tenantRoleProcedure(admins)
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const endpoint = await ownedEndpoint(scope.tenantId, input.id);
        if (endpoint.status !== "active")
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Resume this address first.",
          });
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const id = randomUUID();
        // No due time: only this request sends it, and a test is not repeated.
        await db.insert(webhookDeliveryLogs).values({
          id,
          tenantId: scope.tenantId,
          endpointId: endpoint.id,
          eventType: "test",
          deliveryStatus: "pending",
          createdBy: scope.userId,
        });
        const result = await deliver(id);
        await evidence(
          scope,
          "webhook_delivery",
          id,
          "integration.webhook_test_dispatched",
          "create",
          { endpointId: endpoint.id, ...result },
          "Audited test webhook delivery"
        );
        return { id, problem: null, ...result };
      }),
    /** Gives a message that was given up a fresh set of attempts. */
    resend: tenantRoleProcedure(admins)
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        const failed = and(
          eq(webhookDeliveryLogs.tenantId, scope.tenantId),
          eq(webhookDeliveryLogs.id, input.id),
          eq(webhookDeliveryLogs.deliveryStatus, "failed")
        );
        const [message] = await db
          .select({ endpointId: webhookDeliveryLogs.endpointId })
          .from(webhookDeliveryLogs)
          .where(failed);
        const endpoint =
          message && (await ownedEndpoint(scope.tenantId, message.endpointId));
        if (endpoint?.status !== "active")
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Only a failed message to a working address can be resent.",
          });
        await db
          .update(webhookDeliveryLogs)
          .set({
            deliveryStatus: "pending",
            attempts: 0,
            nextAttemptAt: new Date(Date.now() - 1000),
          })
          .where(failed);
        const result = await deliver(input.id);
        return { id: input.id, problem: null, ...result };
      }),
  }),
});
