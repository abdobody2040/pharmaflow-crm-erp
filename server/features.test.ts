import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole } from "../drizzle/schema";

const state = vi.hoisted(() => ({
  features: undefined as string[] | null | undefined,
  saved: [] as unknown[][],
}));

vi.mock("./db", () => ({
  getTenantById: async (id: string) => ({
    id,
    status: "active",
    currency: "EGP",
    features: state.features,
  }),
  getDb: async () => null,
  setTenantFeatures: async (...change: unknown[]) =>
    void state.saved.push(change),
}));

import {
  featureInfo,
  featurePresets,
  features,
  pageIsOpen,
  procedureFeature,
  withoutFeature,
  withRequired,
} from "../shared/features";
import { appRouter } from "./routers";

const tenantId = "00000000-0000-4000-8000-000000000001";
const caller = (role: UserRole) =>
  appRouter.createCaller({
    user: {
      id: 8,
      tenantId: role === "super_admin" ? null : tenantId,
      role,
      status: "active",
    } as any,
    req: { headers: {} } as any,
    res: {} as any,
  });
const closed = "This feature is not open for your company.";

beforeEach(() => {
  state.features = undefined;
  state.saved = [];
});

describe("features of each company", () => {
  it("lists every company procedure, so a new one cannot be forgotten", () => {
    const forgotten = Object.keys(appRouter._def.procedures).filter(
      path =>
        !/^(auth|platform)\./.test(path) && procedureFeature(path) === undefined
    );
    expect(forgotten).toEqual([]);
  });

  it("lists no procedure prefix that does not exist", () => {
    const paths = Object.keys(appRouter._def.procedures);
    for (const feature of features)
      for (const prefix of featureInfo[feature].procedures)
        expect(
          paths.some(path => path === prefix || path.startsWith(`${prefix}.`)),
          prefix
        ).toBe(true);
  });

  it("refuses a closed feature on the server and leaves the others working", async () => {
    state.features = ["inventory"];
    const admin = caller("admin");
    await expect(admin.sales.products.list()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: closed,
    });
    await expect(admin.rep.sampleInventory()).rejects.toThrow(closed);
    await expect(admin.inventory.sites.list()).resolves.toEqual([]);
    await expect(admin.company.settings()).resolves.toMatchObject({
      currency: "EGP",
    });
  });

  it("closes part of a router without closing the rest", async () => {
    state.features = ["visits"];
    await expect(caller("rep").rep.sampleInventory()).rejects.toThrow(closed);
    await expect(caller("rep").rep.shift.current()).rejects.toThrow(closed);
    await expect(caller("rep").rep.dailyPlan()).resolves.toEqual([]);
  });

  it("keeps everything open for a company saved before this setting", async () => {
    for (const saved of [undefined, null]) {
      state.features = saved;
      await expect(caller("admin").inventory.sites.list()).resolves.toEqual([]);
      expect((await caller("admin").auth.me())?.features).toEqual(features);
    }
  });

  it("tells the screens which features are open", async () => {
    state.features = ["hr", "no-longer-exists"];
    expect((await caller("rep").auth.me())?.features).toEqual(["hr"]);
    expect((await caller("super_admin").auth.me())?.features).toEqual([]);
  });

  it("refuses the GPS report view without GPS tracking", async () => {
    state.features = ["visits", "bi"];
    await expect(
      caller("admin").bi.dashboard({ view: "fleet" })
    ).rejects.toThrow(closed);
  });

  it("is changed by the platform operator only, with what each feature needs", async () => {
    for (const role of ["admin", "manager", "rep", "hr", "exec"] as const)
      await expect(
        caller(role).platform.setFeatures({ tenantId, features: ["sales"] })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.saved).toEqual([]);

    await caller("super_admin").platform.setFeatures({
      tenantId,
      features: ["sales"],
    });
    expect(state.saved).toEqual([[8, tenantId, ["inventory", "sales"]]]);
  });

  it("never offers a starting set that is missing something it needs", () => {
    for (const { features: preset } of Object.values(featurePresets))
      expect(withRequired(preset)).toEqual([...preset]);
  });

  it("closes what depends on a closed feature", () => {
    expect(withoutFeature(["inventory", "sales", "hr"], "inventory")).toEqual([
      "hr",
    ]);
  });

  it("matches pages to features", () => {
    expect(pageIsOpen("/", [])).toBe(true);
    expect(pageIsOpen("/crm/accounts/1", [])).toBe(true);
    expect(pageIsOpen("/sales/invoices/1", [])).toBe(false);
    expect(pageIsOpen("/rep/assistant", ["visits"])).toBe(false);
    expect(pageIsOpen("/operations", [])).toBe(false);
    expect(pageIsOpen("/operations", ["fleet"])).toBe(true);
  });
});
