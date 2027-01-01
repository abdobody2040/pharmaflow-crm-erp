import { z } from "zod";
import { features, withRequired } from "../../shared/features";
import { changeTenantLifecycle, listTenants, provisionTenant, setTenantFeatures } from "../db";
import { hashPassword } from "../security/localJwt";
import { companyAdmin, resetTwoStep } from "../services/twoStep";
import { router, superAdminProcedure } from "../_core/trpc";

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,96}$/, "Use 3–96 lowercase letters, digits, or hyphens.");
const featureList = z.array(z.enum(features)).transform(withRequired);

export const platformRouter = router({
  listTenants: superAdminProcedure.query(() => listTenants()),
  provisionTenant: superAdminProcedure.input(z.object({
    legalName: z.string().trim().min(2).max(255),
    displayName: z.string().trim().min(2).max(255),
    slug,
    planTier: z.enum(["starter", "growth", "enterprise", "regulated"]),
    region: z.string().trim().min(2).max(96),
    adminName: z.string().trim().min(2).max(255),
    adminEmail: z.string().trim().email().max(320),
    adminPassword: z.string().min(14).max(128),
    features: featureList.default(features),
  })).mutation(async ({ ctx, input }) => provisionTenant(ctx.user!.id, {
    ...input,
    adminPasswordHash: await hashPassword(input.adminPassword),
  })),
  changeLifecycle: superAdminProcedure.input(z.object({
    tenantId: z.string().uuid(),
    status: z.enum(["active", "suspended"]).optional(),
    planTier: z.enum(["starter", "growth", "enterprise", "regulated"]).optional(),
    reason: z.string().trim().min(5).max(500),
  }).refine(value => value.status || value.planTier, { message: "Provide a status or plan tier change." }))
    .mutation(({ ctx, input }) => changeTenantLifecycle(ctx.user!.id, input.tenantId, input)),
  /** For a company administrator who lost the phone and the recovery codes. Confirm who they are first. */
  resetAdminTwoStep: superAdminProcedure.input(z.object({
    tenantId: z.string().uuid(),
    email: z.string().trim().email().max(320),
  })).mutation(async ({ ctx, input }) => {
    await resetTwoStep(await companyAdmin(input.tenantId, input.email), ctx.user!.id, "Two-step sign-in reset by the platform operator");
    return { success: true } as const;
  }),
  setFeatures: superAdminProcedure.input(z.object({
    tenantId: z.string().uuid(),
    features: featureList,
  })).mutation(async ({ ctx, input }) => {
    await setTenantFeatures(ctx.user!.id, input.tenantId, input.features);
    return { features: input.features };
  }),
});
