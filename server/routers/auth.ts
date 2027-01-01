import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { User } from "../../drizzle/schema";
import { COOKIE_NAME } from "../../shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import { appendAuditEvent, revokeSessions, findLocalUser, getUserById, setPlatformUserPassword, setUserPassword } from "../db";
import { resolveTenantScope, userCompany } from "../security/access";
import { hashPassword, issueAccessToken, issueSecondStepToken, verifyPassword, verifySecondStepToken } from "../security/localJwt";
import type { TrpcContext } from "../_core/context";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { limitAttempts, reserveLoginAttempt } from "../security/loginLimit";
import { endSession, startSession } from "../security/session";
import { sendAccountLink, useAccountLink } from "../services/accountLinks";
import { mailIsConfigured } from "../services/mail";
import { checkSecondStep, confirmTwoStep, disableTwoStep, renewRecoveryCodes, startTwoStep, twoStepStatus } from "../services/twoStep";
import { newPassword } from "./directory";

const safeUser = async (user: NonNullable<Awaited<ReturnType<typeof findLocalUser>>>) => ({
  id: user.id,
  tenantId: user.tenantId,
  name: user.name,
  email: user.email,
  role: user.role,
  department: user.department,
  territory: user.territory,
  status: user.status,
  emailVerified: Boolean(user.emailVerifiedAt),
  twoStepEnabled: Boolean(user.twoStepEnabledAt),
  ...(await userCompany(user)),
});

const tenantSlug = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,96}$/).optional();
const linkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

function requireMail() {
  if (!mailIsConfigured())
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Email is not set up on this server. Ask your administrator to reset your password." });
}

const password = z.string().min(1).max(128);
const twoStepCode = z.string().trim().min(6).max(32);

async function openSession(ctx: TrpcContext, user: User, returnToken: boolean) {
  const token = returnToken ? await issueAccessToken(user) : null;
  if (!returnToken) await startSession(ctx.req, ctx.res, user);
  return { token, user: await safeUser(user), secondStep: null };
}

/** A change to how the account signs in ends its sessions, so this one is opened again. */
async function renewSession(ctx: TrpcContext, returnToken: boolean) {
  const user = await getUserById(ctx.user!.id);
  if (!user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid credentials or inactive account." });
  return openSession(ctx, user, returnToken);
}

async function requirePassword(user: User, value: string) {
  limitAttempts({ [`password-check:${user.id}`]: 10 });
  if (!user.passwordHash || !(await verifyPassword(value, user.passwordHash)))
    throw new TRPCError({ code: "BAD_REQUEST", message: "The current password is incorrect." });
}

export const authRouter = router({
  me: publicProcedure.query(({ ctx }) => ctx.user ? safeUser(ctx.user) : null),
  logout: publicProcedure.mutation(async ({ ctx }) => {
    if (ctx.user) await revokeSessions(ctx.user.id);
    const cookieOptions = getSessionCookieOptions(ctx.req);
    ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
    endSession(ctx.req, ctx.res);
    return { success: true } as const;
  }),
  localLogin: publicProcedure.input(z.object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(128),
    tenantSlug,
    /** For the mobile app, which has no cookies. Browsers get a cookie that scripts cannot read. */
    returnToken: z.boolean().default(false),
  })).mutation(async ({ ctx, input }) => {
    const succeeded = reserveLoginAttempt(ctx.req.ip ?? "unknown", `${input.tenantSlug ?? ""}:${input.email.toLowerCase()}`);
    const user = await findLocalUser(input.email, input.tenantSlug);
    if (!user || !user.passwordHash || user.status !== "active" || !(await verifyPassword(input.password, user.passwordHash))) {
      console.warn(`[Auth] Sign-in refused from ${ctx.req.ip}`);
      if (user?.tenantId)
        await appendAuditEvent({ tenantId: user.tenantId, actorUserId: null, entityType: "user", entityId: String(user.id),
          eventType: "auth.login_failed", operation: "access", oldValue: null, newValue: { ip: ctx.req.ip }, reason: "Sign-in refused" });
      throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid credentials or inactive account." });
    }
    succeeded();
    if (user.twoStepEnabledAt)
      return { token: null, user: null, secondStep: await issueSecondStepToken(user) };
    return openSession(ctx, user, input.returnToken);
  }),
  /** The second step: a code from the phone, or one of the recovery codes. */
  finishLogin: publicProcedure.input(z.object({
    secondStep: z.string().max(1000),
    code: twoStepCode,
    returnToken: z.boolean().default(false),
  })).mutation(async ({ ctx, input }) => {
    const claims = await verifySecondStepToken(input.secondStep).catch(() => null);
    const user = claims && (await getUserById(claims.userId));
    if (!user || user.status !== "active" || user.tokenVersion !== claims.version)
      throw new TRPCError({ code: "UNAUTHORIZED", message: "This took too long. Enter your password again." });
    await checkSecondStep(user, input.code);
    return openSession(ctx, user, input.returnToken);
  }),
  twoStep: router({
    status: protectedProcedure.query(({ ctx }) => twoStepStatus(ctx.user)),
    /** Asks for the password, so a borrowed open session cannot lock the owner out. */
    start: protectedProcedure.input(z.object({ password })).mutation(async ({ ctx, input }) => {
      await requirePassword(ctx.user, input.password);
      return startTwoStep(ctx.user);
    }),
    confirm: protectedProcedure.input(z.object({
      code: twoStepCode,
      returnToken: z.boolean().default(false),
    })).mutation(async ({ ctx, input }) => {
      const recoveryCodes = await confirmTwoStep(ctx.user, input.code);
      return { recoveryCodes, ...(await renewSession(ctx, input.returnToken)) };
    }),
    renewRecoveryCodes: protectedProcedure.input(z.object({ code: twoStepCode })).mutation(async ({ ctx, input }) => ({
      recoveryCodes: await renewRecoveryCodes(ctx.user, input.code),
    })),
    disable: protectedProcedure.input(z.object({ password, code: twoStepCode })).mutation(async ({ ctx, input }) => {
      await requirePassword(ctx.user, input.password);
      await disableTwoStep(ctx.user, input.code);
      await renewSession(ctx, false);
      return { success: true } as const;
    }),
  }),
  changePassword: protectedProcedure.input(z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword,
  })).mutation(async ({ ctx, input }) => {
    const user = ctx.user;
    if (!user.passwordHash || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "The current password is incorrect." });
    }
    const passwordHash = await hashPassword(input.newPassword);
    if (user.tenantId) await setUserPassword(resolveTenantScope(user), user.id, passwordHash, "Password changed by the account owner");
    else await setPlatformUserPassword(user.id, passwordHash);
    // The change ended every session of this account, so this browser gets a new one.
    const updated = await getUserById(user.id);
    if (updated) await startSession(ctx.req, ctx.res, updated);
    return { success: true } as const;
  }),
  /** Gives the same answer for every address, so it cannot be used to find accounts. */
  requestPasswordReset: publicProcedure.input(z.object({
    email: z.string().trim().email().max(320),
    tenantSlug,
  })).mutation(async ({ ctx, input }) => {
    requireMail();
    limitAttempts({ [`reset-ip:${ctx.req.ip}`]: 10, [`reset-account:${input.tenantSlug ?? ""}:${input.email.toLowerCase()}`]: 3 });
    const user = await findLocalUser(input.email, input.tenantSlug);
    if (user?.status === "active" && user.emailVerifiedAt)
      void sendAccountLink(user, "password_reset").catch(error => console.error("[Mail] Password reset not sent", error));
    return { success: true } as const;
  }),
  resetPassword: publicProcedure.input(z.object({ token: linkToken, newPassword })).mutation(async ({ ctx, input }) => {
    limitAttempts({ [`link-ip:${ctx.req.ip}`]: 20 });
    const user = await useAccountLink(input.token, "password_reset", { passwordHash: await hashPassword(input.newPassword) });
    if (user.tenantId)
      await appendAuditEvent({ tenantId: user.tenantId, actorUserId: user.id, entityType: "user", entityId: String(user.id),
        eventType: "employee.password_changed", operation: "status_change", oldValue: null, newValue: null, reason: "Password reset with an emailed link" });
    return { success: true } as const;
  }),
  requestEmailVerification: protectedProcedure.mutation(async ({ ctx }) => {
    requireMail();
    limitAttempts({ [`verify-account:${ctx.user.id}`]: 3 });
    await sendAccountLink(ctx.user, "email_verification");
    return { success: true } as const;
  }),
  verifyEmail: protectedProcedure.input(z.object({ token: linkToken })).mutation(async ({ ctx, input }) => {
    limitAttempts({ [`link-ip:${ctx.req.ip}`]: 20 });
    await useAccountLink(input.token, "email_verification", { emailVerifiedAt: new Date(), expectedUserId: ctx.user.id });
    return { success: true } as const;
  }),
});
