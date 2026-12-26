import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { getUserById } from "../db";
import { COOKIE_NAME } from "@shared/const";
import { verifyAccessToken } from "../security/localJwt";
import { readSession } from "../security/session";
import { sdk } from "./sdk";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
};

async function localUser(token: string): Promise<User | null> {
  try {
    const claims = await verifyAccessToken(token);
    const candidate = await getUserById(Number(claims.sub));
    const valid =
      candidate &&
      candidate.status === "active" &&
      candidate.tenantId === claims.tenantId &&
      candidate.role === claims.role &&
      candidate.tokenVersion === claims.version;
    return valid ? candidate : null;
  } catch {
    return null;
  }
}

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  const { req, res } = opts;
  const authorization = req.headers.authorization;
  const bearer = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : null;
  const local = bearer ?? readSession(req);
  let user = local ? await localUser(local) : null;
  if (!user && (bearer || req.headers.cookie?.includes(COOKIE_NAME))) {
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      user = null;
    }
  }
  return { req, res, user };
}
