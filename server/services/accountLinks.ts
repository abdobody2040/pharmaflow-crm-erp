import { createHash, randomBytes, randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { accountTokens, users, type User } from "../../drizzle/schema";
import { getDb } from "../db";
import { sendMail } from "./mail";

type Purpose = "password_reset" | "email_verification";

const messages: Record<
  Purpose,
  { path: string; subject: string; text: string[] }
> = {
  password_reset: {
    path: "/reset-password",
    subject: "PharmaFlow: إعادة تعيين كلمة السر / Reset your password",
    text: [
      "افتح الرابط لاختيار كلمة سر جديدة. الرابط صالح لمدة 30 دقيقة ولمرة واحدة. لو لم تطلب ذلك، تجاهل الرسالة.",
      "Open the link to choose a new password. It works once, for 30 minutes. If you did not ask for this, ignore this message.",
    ],
  },
  email_verification: {
    path: "/verify-email",
    subject: "PharmaFlow: تأكيد البريد الإلكتروني / Confirm your email",
    text: [
      "افتح الرابط وأنت مسجل الدخول لتأكيد بريدك. الرابط صالح لمدة 30 دقيقة ولمرة واحدة.",
      "Open the link while you are signed in to confirm your email. It works once, for 30 minutes.",
    ],
  },
};

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database is unavailable");
  return db;
}

/** Emails a single-use link. Only the hash of its token is stored, and older links stop working. */
export async function sendAccountLink(user: User, purpose: Purpose) {
  const db = await database();
  const token = randomBytes(32).toString("base64url");
  await db.transaction(async tx => {
    await tx
      .update(accountTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(accountTokens.userId, user.id),
          eq(accountTokens.purpose, purpose),
          isNull(accountTokens.usedAt)
        )
      );
    await tx.insert(accountTokens).values({
      id: randomUUID(),
      userId: user.id,
      purpose,
      email: user.email,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 30 * 60_000),
    });
  });
  const { path, subject, text } = messages[purpose];
  // The token follows "#", so browsers never send it to a server or in a Referer header.
  const link = `${new URL(path, process.env.APP_URL)}#${token}`;
  await sendMail(user.email, subject, [...text, link].join("\n\n"));
}

/** Uses up a link and applies its change in one transaction. Returns the account it belonged to. */
export async function useAccountLink(
  token: string,
  purpose: Purpose,
  change:
    | { passwordHash: string }
    | { emailVerifiedAt: Date; expectedUserId: number }
) {
  const db = await database();
  const expired = new TRPCError({
    code: "BAD_REQUEST",
    message: "This link has expired or was already used.",
  });
  return db.transaction(async tx => {
    const tokenHash = hashToken(token);
    const [result] = await tx
      .update(accountTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(accountTokens.tokenHash, tokenHash),
          eq(accountTokens.purpose, purpose),
          isNull(accountTokens.usedAt),
          gt(accountTokens.expiresAt, new Date())
        )
      );
    if (!result.affectedRows) throw expired;
    const [row] = await tx
      .select({ user: users })
      .from(accountTokens)
      .innerJoin(users, eq(accountTokens.userId, users.id))
      .where(
        and(
          eq(accountTokens.tokenHash, tokenHash),
          eq(accountTokens.email, users.email),
          eq(users.status, "active")
        )
      )
      .limit(1);
    if (!row) throw expired;
    if ("passwordHash" in change) {
      await tx
        .update(users)
        .set({
          passwordHash: change.passwordHash,
          tokenVersion: sql`${users.tokenVersion} + 1`,
        })
        .where(eq(users.id, row.user.id));
    } else {
      // Signing in proves the right employee opened the link, not a stranger at a mistyped address.
      if (row.user.id !== change.expectedUserId) throw expired;
      await tx
        .update(users)
        .set({ emailVerifiedAt: change.emailVerifiedAt })
        .where(eq(users.id, row.user.id));
    }
    return row.user;
  });
}
