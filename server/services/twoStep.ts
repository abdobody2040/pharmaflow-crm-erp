import { createHash, randomBytes } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { users, userTwoStep, type User } from "../../drizzle/schema";
import { appendAuditEvent, getDb } from "../db";
import { limitAttempts } from "../security/loginLimit";
import { decryptSecret, encryptSecret } from "../security/secrets";
import { matchTotp, newTotpSecret } from "../security/totp";

const RECOVERY_CODES = 10;
const owner = (userId: number) => `two-step:${userId}`;

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database is unavailable");
  return db;
}

/** Without the key the server cannot keep anyone's secret, so nobody may be asked to set it up. */
export function requireSecretsKey() {
  if (!process.env.SECRETS_KEY)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Two-step sign-in needs SECRETS_KEY to be set on the server.",
    });
}

/** Arabic keyboards type Arabic digits, and recovery codes are shown with a dash. */
const cleanCode = (code: string) =>
  code
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[\s-]/g, "")
    .toLowerCase();
const hashCode = (code: string) =>
  createHash("sha256").update(cleanCode(code)).digest("hex");

/** 50 random bits each; the attempt limit makes guessing one hopeless. */
function newRecoveryCodes() {
  // 32 letters and digits, so every byte maps evenly. None of them looks like another.
  const letters = "abcdefghjkmnpqrstuvwxyz023456789";
  return Array.from({ length: RECOVERY_CODES }, () => {
    const code = Array.from(randomBytes(10), byte => letters[byte % 32]).join("");
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
}

const audit = (user: User, eventType: string, reason: string, actorId = user.id) =>
  user.tenantId
    ? appendAuditEvent({
        tenantId: user.tenantId,
        actorUserId: actorId,
        entityType: "user",
        entityId: String(user.id),
        eventType,
        operation: "status_change",
        oldValue: null,
        newValue: null,
        reason,
      })
    : undefined;

export async function twoStepStatus(user: User) {
  if (!user.twoStepEnabledAt) return { enabled: false, recoveryCodesLeft: 0 };
  const [row] = await (await database())
    .select({ codes: userTwoStep.recoveryCodeHashes })
    .from(userTwoStep)
    .where(eq(userTwoStep.userId, user.id));
  return { enabled: true, recoveryCodesLeft: row?.codes.length ?? 0 };
}

/** Prepares a new secret. Sign-in does not change until a code from the phone confirms it. */
export async function startTwoStep(user: User) {
  requireSecretsKey();
  if (user.twoStepEnabledAt)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Two-step sign-in is already on.",
    });
  const secret = newTotpSecret();
  const values = {
    secretEncrypted: encryptSecret(secret, owner(user.id)),
    lastStep: 0,
    recoveryCodeHashes: [],
  };
  await (await database())
    .insert(userTwoStep)
    .values({ userId: user.id, ...values })
    .onDuplicateKeyUpdate({ set: values });
  const label = encodeURIComponent(`PharmaFlow:${user.email}`);
  return {
    secret,
    uri: `otpauth://totp/${label}?secret=${secret}&issuer=PharmaFlow`,
  };
}

const wrongCode = () =>
  new TRPCError({ code: "BAD_REQUEST", message: "The code is not correct." });

/** Checks a code and uses it up in one transaction, so two requests cannot share it. */
async function useCode(
  user: User,
  code: string,
  { recovery }: { recovery: boolean }
) {
  limitAttempts({ [`two-step:${user.id}`]: 10 });
  const db = await database();
  const clean = cleanCode(code);
  await db.transaction(async tx => {
    const [row] = await tx
      .select()
      .from(userTwoStep)
      .where(eq(userTwoStep.userId, user.id))
      .for("update");
    if (!row?.secretEncrypted) throw wrongCode();
    const mine = eq(userTwoStep.userId, user.id);
    if (/^\d{6}$/.test(clean)) {
      const step = matchTotp(
        decryptSecret(row.secretEncrypted, owner(user.id)),
        clean,
        row.lastStep
      );
      if (step === null) throw wrongCode();
      await tx.update(userTwoStep).set({ lastStep: step }).where(mine);
      return;
    }
    const left = row.recoveryCodeHashes.filter(hash => hash !== hashCode(clean));
    if (!recovery || left.length === row.recoveryCodeHashes.length)
      throw wrongCode();
    await tx.update(userTwoStep).set({ recoveryCodeHashes: left }).where(mine);
  });
}

export async function checkSecondStep(user: User, code: string) {
  try {
    await useCode(user, code, { recovery: true });
  } catch (error) {
    if (error instanceof TRPCError)
      await audit(user, "auth.second_step_failed", "Second sign-in step refused");
    throw error;
  }
}

/** Turning it on ends the other sessions, which were opened with the password alone. */
export async function confirmTwoStep(user: User, code: string) {
  if (user.twoStepEnabledAt)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Two-step sign-in is already on.",
    });
  await useCode(user, code, { recovery: false });
  const codes = newRecoveryCodes();
  await (await database()).transaction(async tx => {
    await tx
      .update(userTwoStep)
      .set({ recoveryCodeHashes: codes.map(hashCode) })
      .where(eq(userTwoStep.userId, user.id));
    await tx
      .update(users)
      .set({
        twoStepEnabledAt: new Date(),
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, user.id));
  });
  await audit(user, "auth.two_step_enabled", "Two-step sign-in turned on");
  return codes;
}

export async function renewRecoveryCodes(user: User, code: string) {
  if (!user.twoStepEnabledAt) throw wrongCode();
  await useCode(user, code, { recovery: false });
  const codes = newRecoveryCodes();
  await (await database())
    .update(userTwoStep)
    .set({ recoveryCodeHashes: codes.map(hashCode) })
    .where(eq(userTwoStep.userId, user.id));
  await audit(user, "auth.recovery_codes_renewed", "New recovery codes issued");
  return codes;
}

async function turnOff(user: User) {
  await (await database()).transaction(async tx => {
    // The application's database user cannot delete rows, so the secret is emptied.
    await tx
      .update(userTwoStep)
      .set({ secretEncrypted: "", recoveryCodeHashes: [] })
      .where(eq(userTwoStep.userId, user.id));
    await tx
      .update(users)
      .set({
        twoStepEnabledAt: null,
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, user.id));
  });
}

export async function disableTwoStep(user: User, code: string) {
  if (!user.twoStepEnabledAt) throw wrongCode();
  await useCode(user, code, { recovery: true });
  await turnOff(user);
  await audit(user, "auth.two_step_disabled", "Two-step sign-in turned off");
}

/** For someone who lost both the phone and the recovery codes. */
export async function resetTwoStep(user: User, actorId: number, reason: string) {
  if (!user.twoStepEnabledAt)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Two-step sign-in is not on for this account.",
    });
  await turnOff(user);
  await audit(user, "auth.two_step_reset", reason, actorId);
}

export async function companyAdmin(tenantId: string, email: string) {
  const [user] = await (await database())
    .select()
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.email, email.toLowerCase()),
        eq(users.role, "admin")
      )
    );
  if (!user)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "This company has no administrator with this email.",
    });
  return user;
}
