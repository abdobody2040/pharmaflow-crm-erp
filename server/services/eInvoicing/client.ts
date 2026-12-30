import { createHash } from "crypto";
import type { eInvoiceEnvironments } from "../../../drizzle/schema";

export type EtaEnvironment = (typeof eInvoiceEnvironments)[number];
export type EtaAccount = {
  environment: EtaEnvironment;
  clientId: string;
  clientSecret: string;
};

/** Browser tests run against a local stand-in; a production server always uses the real one. */
const standIn = () =>
  process.env.NODE_ENV === "development" ? process.env.ETA_TEST_URL : undefined;

const addresses = {
  preprod: {
    identity: "https://id.preprod.eta.gov.eg",
    api: "https://api.preprod.invoicing.eta.gov.eg",
    portal: "https://preprod.invoicing.eta.gov.eg",
  },
  production: {
    identity: "https://id.eta.gov.eg",
    api: "https://api.invoicing.eta.gov.eg",
    portal: "https://invoicing.eta.gov.eg",
  },
} as const;

/** The document on the tax authority's website, which the customer can open too. */
export const publicLink = (
  environment: EtaEnvironment,
  uuid: string,
  longId: string
) => `${addresses[environment].portal}/documents/${uuid}/share/${longId}`;

export class EtaError extends Error {
  constructor(
    message: string,
    /** Whether the same request can work later without anyone changing something. */
    readonly temporary: boolean,
    readonly code = "",
    readonly retryAfterSeconds = 0
  ) {
    super(message);
  }
}

/** Collects the messages of an error and of the errors nested inside it. */
export function etaMessages(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(etaMessages);
  if (!value || typeof value !== "object") return [];
  const error = value as Record<string, unknown>;
  const text =
    error.message ?? (typeof error.error === "string" && error.error);
  const nested = [error.details, error.innerError, error.error].flatMap(
    etaMessages
  );
  // The outer message is usually "Validation Error"; the nested ones say what is wrong.
  if (nested.length) return Array.from(new Set(nested));
  return typeof text === "string" && text ? [text] : [];
}

const known: Record<string, string> = {
  OperationPeriodOver:
    "The time allowed for cancelling has passed. Record a return and send its credit note instead.",
  ActiveReferencingDocuments:
    "Cancel the credit notes of this invoice at the tax authority first.",
  IncorrectState: "The tax authority does not allow this for the document now.",
  IncorrectSubmitter:
    "The tax authority says this client ID may not send documents for this registration number.",
};

const tokens = new Map<string, { value: string; expires: number }>();

async function request(url: string, init: RequestInit) {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    text = await response.text();
  } catch {
    throw new EtaError("The tax authority could not be reached", true);
  }
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Gateways answer errors with a web page.
  }
  return { response, body };
}

async function accessToken(account: EtaAccount) {
  const key = createHash("sha256")
    .update(JSON.stringify(account))
    .digest("hex");
  const saved = tokens.get(key);
  if (saved && saved.expires > Date.now()) return { key, value: saved.value };
  const { response, body } = await request(
    `${standIn() ?? addresses[account.environment].identity}/connect/token`,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${Buffer.from(`${account.clientId}:${account.clientSecret}`).toString("base64")}`,
      },
      body: "grant_type=client_credentials&scope=InvoicingAPI",
    }
  );
  if (response.status === 400 || response.status === 401)
    throw new EtaError(
      "The tax authority refused the client ID or client secret",
      true,
      "Credentials"
    );
  if (!response.ok || typeof body?.access_token !== "string")
    throw new EtaError("The tax authority could not be reached", true);
  // Replaced a minute early, so a token never expires on the way.
  const lifetime = (Number(body.expires_in) || 3600) - 60;
  tokens.set(key, {
    value: body.access_token,
    expires: Date.now() + lifetime * 1000,
  });
  return { key, value: body.access_token as string };
}

export const checkCredentials = async (account: EtaAccount) => {
  await accessToken(account);
};

async function call(
  account: EtaAccount,
  path: string,
  init: { method?: string; body?: string } = {}
) {
  const token = await accessToken(account);
  const { response, body } = await request(
    `${standIn() ?? addresses[account.environment].api}/api/v1.0/${path}`,
    {
      ...init,
      headers: {
        accept: "application/json",
        "accept-language": "ar",
        "content-type": "application/json",
        authorization: `Bearer ${token.value}`,
      },
    }
  );
  if (response.ok) return body;
  if (response.status === 401) tokens.delete(token.key);
  const code = String(body?.error?.code ?? body?.code ?? "");
  const temporary =
    [401, 408, 422, 429].includes(response.status) || response.status >= 500;
  throw new EtaError(
    known[code] ??
      (etaMessages(body).join("\n") ||
        `The tax authority answered with error ${response.status}`),
    temporary,
    code,
    Number(response.headers.get("retry-after")) || 0
  );
}

const unexpected = () =>
  new EtaError(
    "The tax authority sent an answer that was not understood",
    true
  );

/** Sends one signed document. The text goes out exactly as it was signed. */
export async function submitDocument(
  account: EtaAccount,
  document: string,
  signature: string
): Promise<
  { uuid: string; longId: string; submissionId: string } | { problem: string }
> {
  const signatures = JSON.stringify([{ signatureType: "I", value: signature }]);
  const body = await call(account, "documentsubmissions", {
    method: "POST",
    body: `{"documents":[${document.slice(0, -1)},"signatures":${signatures}}]}`,
  });
  const accepted = body?.acceptedDocuments?.[0];
  if (accepted?.uuid && body.submissionUUID)
    return {
      uuid: accepted.uuid,
      longId: accepted.longId ?? "",
      submissionId: body.submissionUUID,
    };
  const rejected = body?.rejectedDocuments?.[0];
  if (!rejected) throw unexpected();
  return {
    problem:
      etaMessages(rejected.error).join("\n") ||
      "The tax authority refused the document",
  };
}

const outcomes = [
  "submitted",
  "valid",
  "invalid",
  "rejected",
  "cancelled",
] as const;
export type EtaOutcome = (typeof outcomes)[number];
const outcome = (value: unknown): EtaOutcome => {
  const status = String(value ?? "").toLowerCase();
  const found = outcomes.find(name => name === status);
  if (!found) throw unexpected();
  return found;
};

/** Where a submission stands while the tax authority is still checking it. */
export async function submissionStatus(
  account: EtaAccount,
  submissionId: string,
  uuid: string
) {
  const body = await call(
    account,
    `documentsubmissions/${encodeURIComponent(submissionId)}?pageNo=1&pageSize=10`
  );
  const summary: any[] = body?.documentSummary ?? [];
  const found = summary.find(row => row.uuid === uuid);
  return found
    ? { status: outcome(found.status), longId: String(found.longId ?? "") }
    : { status: "submitted" as const, longId: "" };
}

export async function documentDetails(account: EtaAccount, uuid: string) {
  const body = await call(
    account,
    `documents/${encodeURIComponent(uuid)}/details`
  );
  const steps: any[] = body?.validationResults?.validationSteps ?? [];
  return {
    status: outcome(body?.status),
    problem: etaMessages(steps.map(step => step.error)).join("\n"),
  };
}

export async function cancelDocument(
  account: EtaAccount,
  uuid: string,
  reason: string
) {
  await call(account, `documents/state/${encodeURIComponent(uuid)}/state`, {
    method: "PUT",
    body: JSON.stringify({ status: "cancelled", reason }),
  });
}

/**
 * Finds a document that an earlier try delivered although its answer never arrived, so the
 * same invoice is not sent twice.
 */
export async function findDelivered(account: EtaAccount, document: string) {
  const { internalID, dateTimeIssued, totalAmount } = JSON.parse(document);
  const issued = new Date(dateTimeIssued).getTime();
  const query = new URLSearchParams({
    issueDateFrom: new Date(issued - 86_400_000).toISOString().slice(0, 19),
    issueDateTo: new Date(issued + 86_400_000).toISOString().slice(0, 19),
    direction: "Sent",
    internalID,
  });
  const body = await call(account, `documents/search?${query}`);
  const rows: any[] = body?.result ?? [];
  const found = rows.find(
    row =>
      row.internalId === internalID &&
      new Date(row.dateTimeIssued).getTime() === issued &&
      Math.abs(Number(row.total) - totalAmount) < 0.01 &&
      ["submitted", "valid"].includes(String(row.status).toLowerCase())
  );
  return found?.uuid && found.submissionUUID
    ? {
        uuid: String(found.uuid),
        longId: String(found.longId ?? ""),
        submissionId: String(found.submissionUUID),
      }
    : null;
}
