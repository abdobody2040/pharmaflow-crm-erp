import type { Request, Response } from "express";
import { parse } from "cookie";
import type { User } from "../../drizzle/schema";
import { getSessionCookieOptions } from "../_core/cookies";
import { ACCESS_TOKEN_HOURS, issueAccessToken } from "./localJwt";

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

export const readSession = (req: Request) =>
  parse(req.headers.cookie ?? "")[SESSION_COOKIE];
