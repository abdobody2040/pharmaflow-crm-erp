import { TRPCError } from "@trpc/server";
import type { User, UserRole } from "../../drizzle/schema";
import { openFeatures, procedureFeature, type Feature } from "../../shared/features";
import { TWO_STEP_SETUP_NEEDED, twoStepRequired } from "../../shared/twoStep";
import { getTenantById } from "../db";

export type TenantScope = {
  tenantId: string;
  userId: number;
  role: Exclude<UserRole, "super_admin">;
};

export function resolveTenantScope(user: User): TenantScope {
  if (user.status !== "active") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your account is not active." });
  }
  if (!user.tenantId || user.role === "super_admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Tenant-scoped data is not available to this platform account." });
  }
  return { tenantId: user.tenantId, userId: user.id, role: user.role };
}

export async function resolveActiveTenant(user: User): Promise<{ features: readonly Feature[] }> {
  const scope = resolveTenantScope(user);
  const tenant = await getTenantById(scope.tenantId);
  if (!tenant || tenant.status !== "active") {
    throw new TRPCError({ code: "FORBIDDEN", message: "The current tenant is not active." });
  }
  // "Unauthorized", so the mobile app keeps waiting visits and asks to sign in again.
  if (twoStepRequired(tenant.twoStepPolicy, user.role) && !user.twoStepEnabledAt) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: TWO_STEP_SETUP_NEEDED });
  }
  return { features: openFeatures(tenant.features) };
}

/** What the screens need to know about the person's company. Platform accounts belong to no company. */
export async function userCompany(user: User): Promise<{ features: readonly Feature[]; twoStepRequired: boolean }> {
  const tenant = user.tenantId ? await getTenantById(user.tenantId) : undefined;
  return {
    features: user.tenantId ? openFeatures(tenant?.features) : [],
    twoStepRequired: twoStepRequired(tenant?.twoStepPolicy, user.role),
  };
}

/** A procedure missing from shared/features.ts is refused, so none is left open by mistake. */
export function assertFeatureOpen(path: string, open: readonly Feature[]): void {
  const feature = procedureFeature(path);
  if (feature === undefined || (feature && !open.includes(feature))) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This feature is not open for your company." });
  }
}

export function assertSuperAdmin(user: User): void {
  if (user.status !== "active" || user.role !== "super_admin" || user.tenantId !== null) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Super-admin access is required." });
  }
}

export function assertTenantRole(scope: TenantScope, allowedRoles: readonly TenantScope["role"][]): void {
  if (!allowedRoles.includes(scope.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your role is not authorized for this action." });
  }
}

export function isSameTenant(scope: TenantScope, recordTenantId: string): boolean {
  return scope.tenantId === recordTenantId;
}
