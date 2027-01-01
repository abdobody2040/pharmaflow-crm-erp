import type { Request, Response } from "express";
import { parse } from "cookie";
import type { User } from "../../drizzle/schema";
import { getSessionCookieOptions } from "../_core/cookies";
import {
  ACCESS_TOKEN_HOURS,
  issueAccessToken,
  verifyAccessToken,
} from "./localJwt";

const SESSION_COOKIE = "pharmaflow_session";

const options = (req: Request) =>
  ({ ...getSessionCookieOptions(req), sameSite: "strict" }) as const;

/** The browser session lives in a cookie that page scripts cannot read. Every sign-in gets a new one. */
export async function startSession(req: Request, res: Response, user: User) {
  res.cookie(SESSION_COOKIE, await issueAccessToken(user), {
    ...options(req),
    maxAge: ACCESS_TOKEN_HOURS * 60 * 60 * 1000,
  });
}

export function endSession(req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, options(req));
}

/** The app's token from the header, or the browser's session cookie. Not verified yet. */
export function requestToken(req: Request) {
  const { authorization } = req.headers;
  return authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : readSession(req);
}

/** Who sends the request, from a genuine token only, so nobody can invent identities. */
export async function signedInUserId(req: Request) {
  const token = requestToken(req);
  if (!token) return null;
  return verifyAccessToken(token).then(
    claims => claims.sub,
    () => null
  );
}

export const readSession = (req: Request) =>
  parse(req.headers.cookie ?? "")[SESSION_COOKIE];
