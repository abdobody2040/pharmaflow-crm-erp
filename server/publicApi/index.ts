import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { z } from "zod";
import { integrationApiKeys, tenants, users } from "../../drizzle/schema";
import { openFeatures } from "../../shared/features";
import { getDb } from "../db";
import { appRouter } from "../routers";
import { apiKeyRequest } from "../security/apiKeyRequest";
import { createRateLimit } from "../security/httpHardening";
import { apiKeyHash } from "./keys";
import { openApiDocument } from "./openapi";
import { apiRoutes, type ApiRoute } from "./routes";

export const apiBase = "/api/v1";

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/** The key in the request, its company and the account it acts under. */
async function lookUpKey(req: Request) {
  const sent = /^Bearer (pf_v1_[\w-]{43})$/.exec(
    req.headers.authorization ?? ""
  )?.[1];
  const db = await getDb();
  if (!db) throw new ApiError(503, "unavailable", "Try again in a moment");
  const [found] = sent
    ? await db
        .select({ key: integrationApiKeys, tenant: tenants, issuer: users })
        .from(integrationApiKeys)
        .innerJoin(tenants, eq(tenants.id, integrationApiKeys.tenantId))
        .innerJoin(users, eq(users.id, integrationApiKeys.createdBy))
        .where(
          and(
            eq(integrationApiKeys.keyHash, apiKeyHash(sent)),
            eq(integrationApiKeys.status, "active"),
            eq(tenants.status, "active")
          )
        )
    : [];
  if (!found || (found.key.expiresAt && found.key.expiresAt <= new Date()))
    throw new ApiError(
      401,
      "unauthorized",
      "Send a working key in the header: Authorization: Bearer pf_v1_…"
    );
  const features = openFeatures(found.tenant.features);
  if (!features.includes("integrations"))
    throw new ApiError(
      403,
      "feature_closed",
      "Integrations are not open for this company"
    );
  // Once a minute is enough to show that the key is in use.
  const minuteAgo = new Date(Date.now() - 60_000);
  await db
    .update(integrationApiKeys)
    .set({ lastUsedAt: new Date() })
    .where(
      and(
        eq(integrationApiKeys.id, found.key.id),
        or(
          isNull(integrationApiKeys.lastUsedAt),
          lt(integrationApiKeys.lastUsedAt, minuteAgo)
        )
      )
    );
  return { db, features, ...found };
}

const lookedUp = new WeakMap<Request, ReturnType<typeof lookUpKey>>();
/** The request limit and the route both need the key, which is read once. */
function findKey(req: Request) {
  const result = lookedUp.get(req) ?? lookUpKey(req);
  lookedUp.set(req, result);
  return result;
}

function parse(shape: z.ZodType | undefined, value: unknown, where: string) {
  const result = (shape ?? z.strictObject({})).safeParse(value ?? {});
  if (!result.success)
    throw new ApiError(
      400,
      "invalid",
      `${where}: ${z.prettifyError(result.error)}`
    );
  return result.data as object;
}

async function answer(route: ApiRoute, req: Request, res: Response) {
  const { db, features, key, tenant, issuer } = await findKey(req);
  const scopes = key.scopes as string[];
  if (route.scope && !scopes.includes(route.scope))
    throw new ApiError(
      403,
      "missing_permission",
      `This key does not have the permission ${route.scope}`
    );
  if (route.feature && !features.includes(route.feature))
    throw new ApiError(
      403,
      "feature_closed",
      "This feature is not open for this company"
    );
  if (route.path === "/company")
    return res.json({
      name: tenant.displayName,
      currency: tenant.currency,
      permissions: scopes,
    });
  const id = req.params.id ?? "";
  if (route.path.includes(":id") && !z.string().uuid().safeParse(id).success)
    throw new ApiError(404, "not_found", "No record has this id");
  const input = {
    ...parse(route.query, req.query, "Address"),
    ...(route.method === "get" ? {} : parse(route.body, req.body, "Body")),
  };
  // The key belongs to the company, so it keeps working when the person who issued it leaves or
  // changes role. A manager's rights are the most that any route needs.
  const app = appRouter.createCaller({
    req,
    res,
    user: {
      ...issuer,
      tenantId: tenant.id,
      role: "manager",
      status: "active",
      // The company's two-step rule is for people signing in; here the key is the proof.
      twoStepEnabledAt: issuer.twoStepEnabledAt ?? key.createdAt,
    },
  });
  const result = await apiKeyRequest.run(key, () =>
    route.run({ db, tenantId: tenant.id, app, id }, input as never)
  );
  const repeat =
    result && typeof result === "object" && "created" in result
      ? (result as { created: boolean; record: unknown })
      : null;
  return res
    .status(repeat && !repeat.created ? 200 : route.status)
    .json(repeat ? repeat.record : result);
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  // Two requests sent the same number at the same moment; the database kept the first.
  const database = (error as { cause?: { cause?: { code?: string } } } | null)
    ?.cause?.cause;
  if (database?.code === "ER_DUP_ENTRY")
    return new ApiError(409, "conflict", "Another record already uses this");
  if (error instanceof TRPCError) {
    // Messages written for people are thrown as plain Error; see the formatter in _core/trpc.ts.
    if (error.cause?.constructor === Error)
      return new ApiError(400, "refused", error.message);
    if (error.cause instanceof z.ZodError)
      return new ApiError(400, "invalid", z.prettifyError(error.cause));
    if (error.code !== "INTERNAL_SERVER_ERROR")
      return new ApiError(
        getHTTPStatusCodeFromError(error),
        error.code === "BAD_REQUEST" ? "refused" : error.code.toLowerCase(),
        error.message
      );
  }
  const status = (error as { status?: number } | null)?.status;
  // The body parser's own problems: not JSON, or too large.
  if (status && status >= 400 && status < 500)
    return new ApiError(
      status,
      "invalid",
      "The body could not be read as JSON"
    );
  console.error("[API]", error);
  return new ApiError(500, "error", "Something went wrong. Try again.");
}

export function registerPublicApi(app: Express) {
  const router = express.Router();
  router.use(
    createRateLimit({
      windowMs: 60_000,
      max: 300,
      namespace: "api",
      // Connection services call for many companies from one address, so each key has its own limit.
      userId: req =>
        findKey(req).then(
          ({ key }) => key.id,
          () => null
        ),
    })
  );
  router.get("/openapi.json", (_req, res) => res.json(openApiDocument()));
  for (const route of apiRoutes)
    router[route.method](
      route.path,
      (req: Request, res: Response, next: NextFunction) =>
        void answer(route, req, res).catch(next)
    );
  router.use((_req, _res, next) =>
    next(new ApiError(404, "not_found", "There is no such address"))
  );
  app.use(apiBase, router);
  app.use(
    apiBase,
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) return next(error);
      const { status, code, message } = toApiError(error);
      res.status(status).json({ error: { code, message } });
    }
  );
}
