import { beforeEach, describe, expect, it, vi } from "vitest";

let queryResults: unknown[][] = [];
const insertValues = vi.fn(async () => undefined);
const updateSet = vi.fn(() => ({ where: vi.fn(async () => undefined) }));
const createVisit = vi.fn(async () => ({ id: "visit-a" }));
const getTenantUserById = vi.fn();
const db = {
  select: vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => ({
        limit: vi.fn(async () => queryResults.shift() ?? []),
      })),
    })),
  })),
  insert: vi.fn(() => ({ values: insertValues })),
  update: vi.fn(() => ({ set: updateSet })),
};
vi.mock("./db", () => ({
  getDb: async () => db,
  getTenantById: async () => ({ id: "tenant-a", status: "active" }),
  getTenantUserById,
  createVisit,
  appendAuditEvent: vi.fn(),
  findLocalUser: vi.fn(),
  getUserByOpenId: vi.fn(),
  upsertUser: vi.fn(),
}));

const id = "bc490c50-8d50-4ec8-9a57-dc57ebaf1c01";
const caller = async (role: "manager" | "rep") =>
  (await import("./routers")).appRouter.createCaller({
    user: { id: 8, tenantId: "tenant-a", role, status: "active" } as any,
    req: { headers: {} } as any,
    res: {} as any,
  });
const visit = {
  cyclePlanId: id,
  accountId: id,
  repUserId: 44,
  plannedStartAt: new Date(),
};
const synced = {
  clientMutationId: id,
  accountName: "Dr. A",
  plannedVisitId: id,
  objective: "Follow up",
  productsDiscussed: ["Cardio"],
  occurredAt: new Date(),
};

describe("visit planning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryResults = [];
  });

  it("rejects a cycle plan or representative outside the tenant", async () => {
    const manager = await caller("manager");
    queryResults = [[{ id }], []];
    await expect(manager.crm.plans.schedule(visit)).rejects.toThrow(
      "Cycle plan not found"
    );
    queryResults = [[{ id }], [{ id }]];
    getTenantUserById.mockResolvedValue(undefined);
    await expect(manager.crm.plans.schedule(visit)).rejects.toThrow(
      "Choose an active representative"
    );
    expect(insertValues).not.toHaveBeenCalled();
  });

  it("completes the representative's own planned visit when the visit is recorded", async () => {
    queryResults = [[], [{ id, cyclePlanId: "cycle-a" }]];
    await (await caller("rep")).rep.syncVisit(synced);
    expect(createVisit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ plannedVisitId: id, cyclePlanId: "cycle-a" })
    );
    expect(updateSet).toHaveBeenCalledWith({ status: "completed" });
  });

  it("still records a visit whose plan does not belong to the representative", async () => {
    queryResults = [[], []];
    await (await caller("rep")).rep.syncVisit(synced);
    expect(createVisit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ plannedVisitId: undefined })
    );
    expect(updateSet).not.toHaveBeenCalled();
  });
});
