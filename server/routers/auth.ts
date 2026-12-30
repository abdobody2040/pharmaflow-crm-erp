import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { COOKIE_NAME } from "../../shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import { appendAuditEvent, revokeSessions, findLocalUser, getUserById, setPlatformUserPassword, setUserPassword } from "../db";
import { resolveTenantScope, userFeatures } from "../security/access";
import { hashPassword, issueAccessToken, verifyPassword } from "../security/localJwt";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { limitAttempts, reserveLoginAttempt } from "../security/loginLimit";
import { endSession, startSession } from "../security/session";
import { sendAccountLink, useAccountLink } from "../services/accountLinks";
import { mailIsConfigured } from "../services/mail";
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
  features: await userFeatures(user),
});

const tenantSlug = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,96}$/).optional();
const linkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

function requireMail() {
  if (!mailIsConfigured())
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Email is not set up on this server. Ask your administrator to reset your password." });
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
    if (input.returnToken) return { token: await issueAccessToken(user), user: await safeUser(user) };
    await startSession(ctx.req, ctx.res, user);
    return { token: null, user: await safeUser(user) };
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
