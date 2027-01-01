import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import {
  accounts,
  aiInvocationEvents,
  aiTenantPolicies,
  contacts,
  users,
} from "../../drizzle/schema";
import type { Feature } from "../../shared/features";
import { findNoteProblems } from "../../shared/noteCheck";
import { getDb } from "../db";
import type { TenantScope } from "../security/access";
import {
  hashAiPayload,
  invokeAiRoute,
  providerIsSetUp,
  resolveAiRoute,
  type AiTask,
} from "./aiGateway";
import { hidePeople, type HiddenPeople } from "./aiPrivacy";

export type AiPolicy = typeof aiTenantPolicies.$inferSelect;

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

/**
 * A new company starts with its AI provider turned off. Sending customer records outside Egypt
 * has legal conditions, so the company's own manager decides it.
 */
export async function policyForTenant({
  tenantId,
  userId,
}: Pick<TenantScope, "tenantId" | "userId">): Promise<AiPolicy> {
  const db = await database();
  const saved = async () =>
    (
      await db
        .select()
        .from(aiTenantPolicies)
        .where(eq(aiTenantPolicies.tenantId, tenantId))
        .limit(1)
    )[0];
  const existing = await saved();
  if (existing) return existing;
  await db
    .insert(aiTenantPolicies)
    .values({
      id: randomUUID(),
      tenantId,
      dataSensitivity: "standard",
      defaultProvider: "manus",
      defaultModel: "gpt-5-mini",
      localModel: null,
      taskRoutes: {},
      status: "disabled",
      createdBy: userId,
    })
    // Two screens can open at the same moment; the first one wins.
    .onDuplicateKeyUpdate({ set: { tenantId } });
  return saved();
}

/** Whether a task can reach a provider: opened for the company, turned on by it, and set up. */
export async function aiIsReady(
  scope: TenantScope,
  open: readonly Feature[],
  task: AiTask
) {
  if (!open.includes("ai")) return false;
  const policy = await policyForTenant(scope);
  return (
    policy.status === "active" &&
    providerIsSetUp(resolveAiRoute(policy, task).provider)
  );
}

export async function activePolicy(scope: TenantScope) {
  const policy = await policyForTenant(scope);
  if (policy.status !== "active")
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Your company has not turned on its AI provider.",
    });
  return policy;
}

/** The people a note may name: the customer, the contacts there and the company's own people. */
export async function peopleOf(tenantId: string, accountId?: string | null) {
  const db = await database();
  const colleagues = (
    await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.tenantId, tenantId))
  ).map(row => row.name);
  if (!accountId) return colleagues;
  const [[account], people] = await Promise.all([
    db
      .select({ name: accounts.name })
      .from(accounts)
      .where(and(eq(accounts.tenantId, tenantId), eq(accounts.id, accountId)))
      .limit(1),
    db
      .select({ firstName: contacts.firstName, lastName: contacts.lastName })
      .from(contacts)
      .where(
        and(eq(contacts.tenantId, tenantId), eq(contacts.accountId, accountId))
      ),
  ]);
  return [
    ...colleagues,
    account?.name,
    ...people.map(row => `${row.firstName} ${row.lastName}`),
  ];
}

/** Puts the hidden names back in every text of an answer. */
function restoreAll<T>(value: T, people: HiddenPeople): T {
  if (typeof value === "string") return people.restore(value) as T;
  if (Array.isArray(value))
    return value.map(item => restoreAll(item, people)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        restoreAll(item, people),
      ])
    ) as T;
  return value;
}

/**
 * Sends one request to the company's provider and keeps evidence of it without its text.
 * Names, emails and long numbers are taken out first, whatever the provider. A note that
 * identifies a patient goes only to the company's own private model.
 */
export async function runAiTask<T>(
  scope: TenantScope,
  open: readonly Feature[],
  request: {
    task: AiTask;
    system: string;
    input: string;
    schema: Record<string, unknown>;
    parse: (content: string) => T;
    names: ReadonlyArray<string | null | undefined>;
  }
) {
  if (!open.includes("ai"))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "This feature is not open for your company.",
    });
  const policy = await activePolicy(scope);
  const route = resolveAiRoute(policy, request.task);
  if (
    route.provider !== "local" &&
    findNoteProblems(request.input).some(item => item.code === "patient_data")
  )
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "The text has details that identify a patient, so it was not sent. Remove them and try again.",
    });
  const people = hidePeople(request.names);
  const input = people.hide(request.input);
  const started = Date.now();
  const event = {
    id: randomUUID(),
    tenantId: scope.tenantId,
    policyId: policy.id,
    actorUserId: scope.userId,
    task: request.task,
    provider: route.provider,
    model: route.model,
    inputHash: hashAiPayload(input),
    createdBy: scope.userId,
  };
  const db = await database();
  try {
    const result = await invokeAiRoute(route, {
      system: request.system,
      input,
      schema: request.schema,
    });
    const answer = request.parse(result.content);
    await db.insert(aiInvocationEvents).values({
      ...event,
      status: "completed",
      outputHash: hashAiPayload(answer),
      latencyMs: Date.now() - started,
      promptTokens: result.promptTokens ?? null,
      completionTokens: result.completionTokens ?? null,
    });
    return {
      answer: restoreAll(answer, people),
      invocationId: event.id,
      inputHash: event.inputHash,
      route,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "AI request failed";
    await db.insert(aiInvocationEvents).values({
      ...event,
      status: "failed",
      latencyMs: Date.now() - started,
      failureReason: reason.slice(0, 500),
    });
    console.warn(`[AI] ${request.task} failed: ${reason}`);
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "The AI provider did not answer. Try again later.",
    });
  }
}
