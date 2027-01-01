import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import {
  tenants,
  webhookDeliveryLogs,
  webhookEndpoints,
} from "../../drizzle/schema";
import { openFeatures } from "../../shared/features";
import { webhookEventKeys, webhookEvents } from "../../shared/integrations";
import type { Transaction } from "./companyLock";

type Change = {
  tenantId: string;
  entityId: string;
  eventType: string;
  newValue: unknown;
};

/** One imported file is one audit event about many customers. */
const recordsOf = ({ entityId, newValue }: Change): string[] =>
  (newValue as { accountIds?: string[] } | null)?.accountIds ?? [entityId];

/**
 * Queues the messages for a change in the same transaction as its audit event, so a change is
 * never recorded without its messages. Imports nothing from db.ts, which calls it.
 */
export async function queueWebhooks(
  tx: Transaction,
  change: Change,
  apiKeyId: string | null
) {
  const event = webhookEventKeys.find(key =>
    webhookEvents[key].audit.includes(change.eventType)
  );
  if (!event) return;
  const found = await tx
    .select({
      id: webhookEndpoints.id,
      eventTypes: webhookEndpoints.eventTypes,
      features: tenants.features,
    })
    .from(webhookEndpoints)
    .innerJoin(tenants, eq(tenants.id, webhookEndpoints.tenantId))
    .where(
      and(
        eq(webhookEndpoints.tenantId, change.tenantId),
        eq(webhookEndpoints.status, "active")
      )
    );
  const open = openFeatures(found[0]?.features);
  const { feature } = webhookEvents[event];
  if (!open.includes("integrations") || (feature && !open.includes(feature)))
    return;
  // A second back, because the database rounds times to whole seconds.
  const nextAttemptAt = new Date(Date.now() - 1000);
  const rows = found
    .filter(endpoint => (endpoint.eventTypes as string[]).includes(event))
    .flatMap(endpoint =>
      recordsOf(change).map(entityId => ({
        id: randomUUID(),
        tenantId: change.tenantId,
        endpointId: endpoint.id,
        eventType: event,
        entityId,
        apiKeyId,
        deliveryStatus: "pending" as const,
        nextAttemptAt,
      }))
    );
  for (let start = 0; start < rows.length; start += 500)
    await tx.insert(webhookDeliveryLogs).values(rows.slice(start, start + 500));
}
