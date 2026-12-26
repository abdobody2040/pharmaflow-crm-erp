import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword, verifyPassword } from "./security/localJwt";

const createEmployee = vi.fn(async () => ({ id: 50 }));
const setUserPassword = vi.fn(async () => undefined);
const changeEmployeeStatus = vi.fn(async () => undefined);
const getTenantUserById = vi.fn();

vi.mock("./db", () => ({
  getDb: async () => null,
  getTenantById: async () => ({ id: "tenant-a", status: "active" }),
  createEmployee,
  setUserPassword,
  setPlatformUserPassword: vi.fn(),
  changeEmployeeStatus,
  getTenantUserById,
  listTenantEmployees: vi.fn(),
  appendAuditEvent: vi.fn(),
  createVisit: vi.fn(),
  findLocalUser: vi.fn(),
  getUserById: vi.fn(),
  getUserByOpenId: vi.fn(),
  upsertUser: vi.fn(),
}));

type Role = "admin" | "hr" | "manager" | "rep";
const caller = async (role: Role, passwordHash: string | null = null) =>
  (await import("./routers")).appRouter.createCaller({
    user: {
      id: 8,
      tenantId: "tenant-a",
      role,
      status: "active",
      passwordHash,
    } as any,
    req: { headers: {} } as any,
    res: {} as any,
  });
const employee = {
  name: "Mona Rep",
  email: "mona@example.com",
  role: "rep" as const,
  password: "long-enough-password",
};

describe("employee account management", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lets HR create a representative in its own tenant with a hashed password", async () => {
    await (await caller("hr")).directory.create(employee);
    const [scope, input] = createEmployee.mock.calls[0] as any[];
    expect(scope).toMatchObject({ tenantId: "tenant-a", userId: 8 });
    expect(input).not.toHaveProperty("password");
    expect(await verifyPassword(employee.password, input.passwordHash)).toBe(
      true
    );
  });

  it("rejects managers, representatives, short passwords, and platform roles", async () => {
    for (const role of ["manager", "rep"] as const)
      await expect(
        (await caller(role)).directory.create(employee)
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const admin = await caller("admin");
    await expect(
      admin.directory.create({ ...employee, password: "short" })
    ).rejects.toThrow();
    await expect(
      admin.directory.create({ ...employee, role: "super_admin" as any })
    ).rejects.toThrow();
    expect(createEmployee).not.toHaveBeenCalled();
  });

  it("stops HR from creating, resetting, or suspending an administrator", async () => {
    const hr = await caller("hr");
    getTenantUserById.mockResolvedValue({ id: 1, role: "admin" });
    await expect(
      hr.directory.create({ ...employee, role: "admin" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      hr.directory.resetPassword({ userId: 1, password: employee.password })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      hr.directory.changeStatus({
        userId: 1,
        status: "suspended",
        reason: "Not allowed",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(setUserPassword).not.toHaveBeenCalled();
    expect(changeEmployeeStatus).not.toHaveBeenCalled();
  });

  it("does not reset a password for a user outside the tenant", async () => {
    getTenantUserById.mockResolvedValue(undefined);
    await expect(
      (await caller("admin")).directory.resetPassword({
        userId: 99,
        password: employee.password,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(setUserPassword).not.toHaveBeenCalled();
  });

  it("changes the owner's password only with the correct current password", async () => {
    const rep = await caller("rep", await hashPassword("current-password-1"));
    await expect(
      rep.auth.changePassword({
        currentPassword: "wrong",
        newPassword: "brand-new-password",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(setUserPassword).not.toHaveBeenCalled();
    await rep.auth.changePassword({
      currentPassword: "current-password-1",
      newPassword: "brand-new-password",
    });
    expect(setUserPassword).toHaveBeenCalledOnce();
  });
});
