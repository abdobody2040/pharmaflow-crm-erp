import type { NoteFinding } from "../../shared/noteCheck";
import type { SampleBag } from "../../shared/samples";
import type { Account, Shift, Stop } from "./session";
import type { QueuedItem } from "./queue";
import {
  ApiError,
  decodeTrpcResult,
  encodeTrpcInput,
  type TrpcEnvelope,
} from "./transport";

const TIMEOUT = 20_000;
/** An AI provider takes longer to write than the server takes to read. */
const AI_TIMEOUT = 70_000;
type Server = Pick<Account, "apiBaseUrl"> & { accessToken?: string };

async function call<T>(
  { apiBaseUrl, accessToken }: Server,
  method: "GET" | "POST",
  path: string,
  input?: unknown
): Promise<T> {
  const body = input === undefined ? undefined : encodeTrpcInput(input);
  const query =
    method === "GET" && body ? `?input=${encodeURIComponent(body)}` : "";
  const abort = new AbortController();
  const timer = setTimeout(
    () => abort.abort(),
    method === "POST" && path.startsWith("ai.") ? AI_TIMEOUT : TIMEOUT
  );
  try {
    const response = await fetch(`${apiBaseUrl}/api/trpc/${path}${query}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: method === "POST" ? body : undefined,
      signal: abort.signal,
    });
    // A proxy or a Wi-Fi sign-in page may answer instead of the server. Its answer says
    // nothing about the request, so it counts as an unreachable server.
    const envelope = (await response.json().catch(() => ({}))) as TrpcEnvelope;
    if (!response.ok || !envelope.result)
      throw new ApiError(
        envelope.error?.json?.message ?? `HTTP ${response.status}`,
        envelope.error ? response.status : 502
      );
    return decodeTrpcResult<T>(envelope);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("The server could not be reached.", 0);
  } finally {
    clearTimeout(timer);
  }
}

const query = <T>(server: Server, path: string, input?: unknown) =>
  call<T>(server, "GET", path, input);
const mutation = <T>(server: Server, path: string, input?: unknown) =>
  call<T>(server, "POST", path, input);

/** Passwords and tokens travel to this address, so it must be encrypted outside development. */
export function serverAddress(text: string, allowHttp = false): string | null {
  const typed = text.trim().replace(/\/+$/, "");
  const url = /^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`;
  return (allowHttp ? /^https?:\/\/[^\s/]+$/i : /^https:\/\/[^\s/]+$/i).test(
    url
  )
    ? url.toLowerCase()
    : null;
}

type SignedInUser = Account["user"] & {
  features: string[];
  twoStepEnabled: boolean;
  twoStepRequired: boolean;
};
type Session = { token: string; user: SignedInUser; secondStep: null };
type LoginAnswer = Session | { token: null; user: null; secondStep: string };

export type SignInStep =
  | { step: "done"; account: Account }
  /** The password was right; a code from the authenticator app is still missing. */
  | { step: "code"; finish: (code: string) => Promise<SignInStep> }
  /** The company requires two steps and this account has one, so it is set up here. */
  | { step: "setup"; key: string; uri: string; confirm: Confirm };
type Confirm = (
  code: string
) => Promise<{ account: Account; recoveryCodes: string[] }>;

export async function signIn(
  apiBaseUrl: string,
  email: string,
  password: string,
  tenantSlug: string
): Promise<SignInStep> {
  const slug = tenantSlug.trim().toLowerCase();
  const accountOf = ({ token, user }: Session): Account => ({
    apiBaseUrl,
    accessToken: token,
    tenantSlug: slug,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    features: user.features,
  });
  const next = async (answer: LoginAnswer): Promise<SignInStep> => {
    if (!answer.user)
      return {
        step: "code",
        finish: async code =>
          next(
            await mutation<LoginAnswer>({ apiBaseUrl }, "auth.finishLogin", {
              secondStep: answer.secondStep,
              code,
              returnToken: true,
            })
          ),
      };
    if (!answer.user.twoStepRequired || answer.user.twoStepEnabled)
      return { step: "done", account: accountOf(answer) };
    const server = { apiBaseUrl, accessToken: answer.token };
    const { secret, uri } = await mutation<{ secret: string; uri: string }>(
      server,
      "auth.twoStep.start",
      { password }
    );
    return {
      step: "setup",
      key: secret,
      uri,
      confirm: async code => {
        const confirmed = await mutation<Session & { recoveryCodes: string[] }>(
          server,
          "auth.twoStep.confirm",
          { code, returnToken: true }
        );
        return {
          account: accountOf(confirmed),
          recoveryCodes: confirmed.recoveryCodes,
        };
      },
    };
  };
  return next(
    await mutation<LoginAnswer>({ apiBaseUrl }, "auth.localLogin", {
      email: email.trim(),
      password,
      tenantSlug: slug || undefined,
      returnToken: true,
    })
  );
}

export type PlannedVisit = {
  plannedVisitId: string;
  accountId: string;
  accountName: string;
  plannedStartAt: string;
  priority: "critical" | "high" | "normal" | "low";
  objective: string | null;
};
export type Customer = {
  id: string;
  name: string;
  accountType: string;
  specialty: string | null;
};
export type OfflineCopy = {
  plan: PlannedVisit[];
  accounts: Customer[];
  products: string[];
  /** Null when the company has no samples; missing in a copy saved by an older app. */
  samples?: SampleBag | null;
};

/** Null when the session is no longer valid. */
export async function openFeatures(account: Account) {
  return (
    (await query<SignedInUser | null>(account, "auth.me"))?.features ?? null
  );
}

export async function fetchOfflineCopy(account: Account): Promise<OfflineCopy> {
  const copy = await query<
    Omit<OfflineCopy, "plan"> & {
      plan: Array<
        Omit<PlannedVisit, "plannedStartAt"> & { plannedStartAt: Date }
      >;
    }
  >(account, "rep.offlineCopy");
  return {
    ...copy,
    plan: copy.plan.map(visit => ({
      ...visit,
      plannedStartAt: visit.plannedStartAt.toISOString(),
    })),
  };
}

/** The phone stores times as text; the server expects dates. */
export function sendQueued(account: Account, item: QueuedItem) {
  const payload = JSON.parse(item.payload);
  switch (item.type) {
    case "visit":
      return mutation(account, "rep.syncVisit", {
        ...payload,
        clientMutationId: item.id,
        occurredAt: new Date(payload.occurredAt),
        receipt: payload.receipt && {
          ...payload.receipt,
          signedAt: new Date(payload.receipt.signedAt),
        },
      });
    case "location":
      return mutation(account, "rep.location", {
        ...payload,
        clientMutationId: item.id,
        capturedAt: new Date(payload.capturedAt),
      });
    case "shift_stop":
      return mutation(account, "rep.shift.stop", {
        shiftId: payload.shiftId,
        endedAt: new Date(payload.endedAt),
      });
  }
}

export async function startShift(account: Account): Promise<Shift> {
  const consent = await mutation<{ id: string }>(account, "rep.shift.consent", {
    policyVersion: "rep-location-v1",
    retentionDays: 90,
  });
  const shift = await mutation<{ id: string }>(account, "rep.shift.start", {
    consentId: consent.id,
  });
  // The shift has started by now, so a missing route must not fail it.
  const route = account.features.includes("routes")
    ? await mutation<{ stops: Stop[] }>(account, "routing.mobileDaily", {
        date: new Date(),
      }).catch(() => null)
    : null;
  return { shiftId: shift.id, plannedStops: route?.stops ?? [] };
}

export type ApprovedContent = {
  id: string;
  title: string;
  description: string | null;
  contentType: "pdf" | "image" | "video" | "html" | "link";
  body: string | null;
  assetUrl: string | null;
  version: string;
};
export const approvedContent = (account: Account) =>
  query<ApprovedContent[]>(account, "marketing.content.list");
export const recordPresentation = (
  account: Account,
  input: { contentId: string; accountId: string; plannedVisitId?: string }
) =>
  mutation<{ id: string }>(account, "marketing.usage.record", {
    ...input,
    eventType: "presented",
    occurredAt: new Date(),
  });

export type NextBestAction = {
  id: string;
  accountId: string;
  score: number;
  recommendation: string;
};
export const nextBestActions = (account: Account) =>
  query<NextBestAction[]>(account, "ai.nextBestAction.list");

export type CallDraft = {
  objective: string;
  productsDiscussed: string[];
  samplesGiven: string[];
  nextSteps: string;
  confidence: number;
};
export const structureNote = async (
  account: Account,
  input: { note: string; accountId: string }
) =>
  (
    await mutation<{ draft: CallDraft }>(
      account,
      "ai.callAssist.generate",
      input
    )
  ).draft;

type Money = { amount: string; currency: string };
export type VisitBrief = {
  contacts: Array<{ name: string; title: string | null }>;
  planned: { objective: string | null } | null;
  visits: Array<{
    at: Date;
    rep: string | null;
    objective: string;
    products: string[];
  }>;
  samples: Array<{ product: string; quantity: number }>;
  sales: {
    bought: Array<{ product: string; quantity: number }>;
    owed: Money[];
  } | null;
  reminders: Array<
    | { code: "first_visit" }
    | { code: "next_step"; text: string }
    | { code: "long_gap" | "stopped_buying"; days: number }
    | { code: "overdue"; amounts: Money[] }
  >;
};
export const visitBrief = (account: Account, accountId: string) =>
  query<VisitBrief>(account, "ai.brief.get", { accountId });

/** What the company's AI provider can be used for now. */
export const aiStatus = (account: Account) =>
  query<{ brief: boolean; noteCheck: boolean }>(account, "ai.status");

export type WrittenBrief = {
  summary: string;
  talkingPoints: string[];
  questions: string[];
};
export const writeBrief = (
  account: Account,
  input: { accountId: string; language: "ar" | "en" }
) => mutation<WrittenBrief>(account, "ai.brief.write", input);

export const askNoteCheck = (
  account: Account,
  input: { note: string; accountId: string }
) =>
  mutation<Array<NoteFinding & { why: string }>>(
    account,
    "ai.noteCheck.ask",
    input
  );
