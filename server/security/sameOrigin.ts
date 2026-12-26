import type { NextFunction, Request, Response } from "express";

/** Browsers always send Origin on cross-site writes; mobile apps send none and use a bearer token. */
export function requireSameOrigin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const origin = req.headers.origin;
  const safe = ["GET", "HEAD", "OPTIONS"].includes(req.method);
  // APP_URL is required in production. In development the page and the API share one address.
  const own = process.env.APP_URL
    ? new URL(process.env.APP_URL).origin
    : `${req.protocol}://${req.get("host")}`;
  if (safe || !origin || origin === own) return next();
  return res.status(403).json({ error: "Cross-site request refused." });
}
