import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { SignJWT, errors, jwtVerify, type JWTVerifyOptions } from "jose";
import type { User } from "../../drizzle/schema";

const scrypt = promisify(scryptCallback);
const TOKEN_AUDIENCE = "pharmaflow-web";
const TOKEN_ISSUER = "pharmaflow-self-hosted";

type LocalTokenClaims = {
  sub: string;
  tenantId: string | null;
  role: User["role"];
  version: number;
};

export const ACCESS_TOKEN_HOURS = 8;

function signingKey(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters for self-hosted authentication.");
  }
  return new TextEncoder().encode(secret);
}

/**
 * Accepts the previous key too, so changing JWT_SECRET does not sign everyone out.
 * New tokens always use the current key.
 */
export async function verifyWithCurrentOrPreviousKey(token: string, options: JWTVerifyOptions) {
  const strict = { ...options, algorithms: ["HS256"] };
  try {
    return await jwtVerify(token, signingKey(), strict);
  } catch (error) {
    const previous = process.env.JWT_SECRET_PREVIOUS;
    if (!previous || !(error instanceof errors.JWSSignatureVerificationFailed)) throw error;
    return jwtVerify(token, new TextEncoder().encode(previous), strict);
  }
}

export async function issueAccessToken(user: User): Promise<string> {
  return new SignJWT({ tenantId: user.tenantId, role: user.role, version: user.tokenVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(user.id))
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_HOURS}h`)
    .sign(signingKey());
}

export async function verifyAccessToken(token: string): Promise<LocalTokenClaims> {
  const { payload } = await verifyWithCurrentOrPreviousKey(token, { issuer: TOKEN_ISSUER, audience: TOKEN_AUDIENCE });
  const role = payload.role;
  const tenantId = payload.tenantId;
  if (!payload.sub || typeof role !== "string" || (tenantId !== null && typeof tenantId !== "string")) {
    throw new Error("Malformed self-hosted access token.");
  }
  return { sub: payload.sub, tenantId: tenantId as string | null, role: role as User["role"], version: Number(payload.version) };
}

const SECOND_STEP_AUDIENCE = "pharmaflow-second-step";

/** Proves the password was right. It opens nothing by itself: its audience is not the web's. */
export async function issueSecondStepToken(user: User): Promise<string> {
  return new SignJWT({ version: user.tokenVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(user.id))
    .setIssuer(TOKEN_ISSUER)
    .setAudience(SECOND_STEP_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(signingKey());
}

export async function verifySecondStepToken(token: string) {
  const { payload } = await verifyWithCurrentOrPreviousKey(token, { issuer: TOKEN_ISSUER, audience: SECOND_STEP_AUDIENCE });
  return { userId: Number(payload.sub), version: Number(payload.version) };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("base64url");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${derived.toString("base64url")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [algorithm, salt, expected] = storedHash.split("$");
  if (algorithm !== "scrypt" || !salt || !expected) return false;
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  const expectedBuffer = Buffer.from(expected, "base64url");
  return expectedBuffer.length === derived.length && timingSafeEqual(expectedBuffer, derived);
}

export function recordHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
