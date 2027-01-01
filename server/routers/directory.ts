import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  changeEmployeeStatus,
  createEmployee,
  getTenantUserById,
  listTenantEmployees,
  setUserPassword,
} from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { hashPassword } from "../security/localJwt";
import { resetTwoStep } from "../services/twoStep";
import { router, tenantRoleProcedure } from "../_core/trpc";

const tenantRoles = ["admin", "manager", "rep", "hr", "exec", "accountant"] as const;
export const newPassword = z.string().min(14).max(128).refine(
  value => new Set(value).size >= 6,
  "Choose a password with more varied characters."
);
const optionalText = z.string().trim().max(160).optional();

/** HR runs the workforce, but only an administrator may create or control administrators. */
function assertMayManage(scope: TenantScope, role: string) {
  if (scope.role !== "admin" && role !== "rep" && role !== "hr") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only an administrator can manage administrator, manager, executive and accountant accounts.",
    });
  }
}

async function requireManageableEmployee(scope: TenantScope, userId: number) {
  const employee = await getTenantUserById(scope.tenantId, userId);
  if (!employee) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Employee not found in the current tenant",
    });
  }
  assertMayManage(scope, employee.role);
  return employee;
}

export const directoryRouter = router({
  list: tenantRoleProcedure(["admin", "manager", "hr", "exec"]).query(
    ({ ctx }) => listTenantEmployees(resolveTenantScope(ctx.user!))
  ),
  create: tenantRoleProcedure(["admin", "hr"])
    .input(
      z.object({
        name: z.string().trim().min(2).max(255),
        email: z.string().trim().email().max(320),
        role: z.enum(tenantRoles),
        department: optionalText,
        territory: optionalText,
        hireDate: z.coerce.date().optional(),
        password: newPassword,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      assertMayManage(scope, input.role);
      return createEmployee(scope, {
        name: input.name,
        email: input.email,
        role: input.role,
        department: input.department || null,
        territory: input.territory || null,
        hireDate: input.hireDate ?? null,
        passwordHash: await hashPassword(input.password),
      });
    }),
  resetPassword: tenantRoleProcedure(["admin", "hr"])
    .input(
      z.object({ userId: z.number().int().positive(), password: newPassword })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await requireManageableEmployee(scope, input.userId);
      await setUserPassword(
        scope,
        input.userId,
        await hashPassword(input.password),
        "Password reset by an administrator or HR"
      );
      return { success: true } as const;
    }),
  /** For an employee who lost the phone and the recovery codes. The next sign-in needs only the password. */
  resetTwoStep: tenantRoleProcedure(["admin", "hr"])
    .input(z.object({ userId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const employee = await requireManageableEmployee(scope, input.userId);
      await resetTwoStep(
        employee,
        scope.userId,
        "Two-step sign-in reset by an administrator or HR"
      );
      return { success: true } as const;
    }),
  changeStatus: tenantRoleProcedure(["admin", "hr"])
    .input(
      z.object({
        userId: z.number().int().positive(),
        status: z.enum(["active", "suspended", "archived"]),
        reason: z.string().trim().min(5).max(500),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await requireManageableEmployee(scope, input.userId);
      return changeEmployeeStatus(
        scope,
        input.userId,
        input.status,
        input.reason
      );
    }),
});
