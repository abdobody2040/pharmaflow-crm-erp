import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole } from "../drizzle/schema";

const state = vi.hoisted(() => ({
  currency: "EGP",
  results: [] as unknown[][],
  inserted: [] as any[],
  updated: [] as any[],
  audits: [] as any[],
}));

vi.mock("./db", () => ({
  getTenantById: async (id: string) => ({
    id,
    status: "active",
    currency: state.currency,
  }),
  getDb: async () => ({
    transaction: async (work: (tx: any) => unknown) =>
      work(await (await import("./db")).getDb()),
    select: () => {
      const query = {
        innerJoin: () => query,
        where: () => {
          const rows = Promise.resolve(state.results.shift() ?? []);
          return Object.assign(rows, { limit: () => rows, for: () => rows });
        },
      };
      return { from: () => query };
    },
    insert: () => ({
      values: async (row: unknown) => void state.inserted.push(row),
    }),
    update: () => ({
      set: (row: unknown) => ({
        where: async () => void state.updated.push(row),
      }),
    }),
  }),
  appendAuditEvent: async (event: unknown) => void state.audits.push(event),
}));

import { appRouter } from "./routers";
import { readQuestion } from "../shared/dataQuestions";
import { runQuestion } from "./services/analytics";
import { detectExpenseOutliers } from "./services/anomalyDetection";

const caller = (role: UserRole) =>
  appRouter.createCaller({
    user: { id: 8, tenantId: "tenant-a", role, status: "active" } as any,
    req: { headers: {} } as any,
    res: {} as any,
  });

beforeEach(() => {
  Object.assign(state, {
    currency: "EGP",
    results: [],
    inserted: [],
    updated: [],
    audits: [],
  });
});

describe("company currency", () => {
  it("is changed by an administrator only, and the change is audited", async () => {
    for (const role of ["manager", "rep", "hr", "exec"] as const)
      await expect(
        caller(role).company.setCurrency({ currency: "USD" })
      ).rejects.toThrow();
    expect(state.updated).toEqual([]);

    await caller("admin").company.setCurrency({ currency: "USD" });
    expect(state.updated).toEqual([{ currency: "USD" }]);
    expect(state.audits[0]).toMatchObject({
      eventType: "tenant.currency_changed",
      oldValue: { currency: "EGP" },
      newValue: { currency: "USD" },
    });
  });

  it("stays as it is once the accounts have started", async () => {
    // The company lock, then product costs, then journal entries.
    state.results = [[{ id: "tenant-a" }], [], [{ id: "entry" }]];
    await expect(
      caller("admin").company.setCurrency({ currency: "USD" })
    ).rejects.toThrow(/cannot change/);
    expect(state.updated).toEqual([]);
  });

  it("is recorded on a new expense whatever the client asks for", async () => {
    state.currency = "USD";
    await caller("rep").hr.expenses.submit({
      category: "travel",
      amount: 20,
      expenseDate: new Date(),
      ...{ currency: "EUR" },
    });
    expect(state.inserted[0]).toMatchObject({ currency: "USD", amount: "20" });
  });

  it("never adds two currencies together in payroll", async () => {
    state.results = [
      [
        { id: 1, name: "Sara", status: "active" },
        { id: 2, name: "Left", status: "archived" },
        { id: 3, name: "Left unpaid", status: "archived" },
      ],
      [{ employeeUserId: 1 }],
      [
        { employeeUserId: 1, amount: "10.10", currency: "USD" },
        { employeeUserId: 1, amount: "100.20", currency: "EGP" },
        { employeeUserId: 1, amount: "50", currency: "EGP" },
      ],
      [
        { repUserId: 1, amount: "1200.50", currency: "EGP" },
        { repUserId: 2, amount: "300", currency: "EGP" },
        { repUserId: 3, amount: "0", currency: "EGP" },
      ],
    ];
    const { content } = await caller("hr").hr.payroll.export({
      periodStart: new Date("2026-08-01"),
      periodEnd: new Date("2026-08-31"),
      format: "csv",
    });
    expect(content.split("\n").slice(1)).toEqual([
      '"1","Sara","","","1","150.20","EGP","1200.50"',
      '"1","Sara","","","0","10.10","USD","0.00"',
      // Someone who left still gets the incentive that was approved for them.
      '"2","Left","","","0","0.00","EGP","300.00"',
    ]);
  });

  it("never adds two currencies together in the expense answer", async () => {
    const expense = (amount: string, currency: string) => ({
      amount,
      currency,
      category: "travel",
      day: new Date("2026-12-20"),
      rep: "Employee",
    });
    state.results = [[expense("100", "EGP"), expense("7", "USD")]];
    const { plan } = readQuestion("expense by category", "2027-01-01")!;
    const answer = await runQuestion(
      { tenantId: "tenant-a", plan, names: { reps: [], products: [] } },
      "EGP"
    );
    expect(answer.totals).toEqual([
      { value: 100, currency: "EGP" },
      { value: 7, currency: "USD" },
    ]);
    expect(answer.rows).toEqual([
      { label: "travel", value: 100, currency: "EGP" },
      { label: "travel", value: 7, currency: "USD" },
    ]);
  });

  it("does not flag an expense for being in another currency", () => {
    const expense = (id: string, amount: number, currency: string) => ({
      id,
      employeeUserId: 1,
      category: "travel",
      amount,
      currency,
    });
    expect(
      detectExpenseOutliers(
        [
          expense("a", 10, "USD"),
          expense("b", 12, "USD"),
          expense("c", 500, "EGP"),
        ],
        2
      )
    ).toEqual([]);
  });
});
