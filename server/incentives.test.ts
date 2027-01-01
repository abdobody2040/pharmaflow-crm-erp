import { describe, expect, it } from "vitest";
import {
  achievement,
  calculateIncentive,
  dayStart,
  isPeriodStart,
  periodAt,
  planPeriodList,
  planTermsSchema,
  type PlanTerms,
  type Rule,
} from "../shared/incentives";

const a = "00000000-0000-4000-8000-00000000000a";
const b = "00000000-0000-4000-8000-00000000000b";
const levels: Rule = {
  method: "levels",
  bonus: 5000,
  levels: [
    { from: 80, percent: 50 },
    { from: 100, percent: 100 },
    { from: 120, percent: 130 },
  ],
};
const goal = (id: string, weight: number, minimum = 0) => ({
  id,
  measure: "net_sales" as const,
  productId: null,
  target: 100,
  weight,
  minimum,
});
const plan = (change: Partial<PlanTerms> = {}): PlanTerms => ({
  name: "Plan",
  credit: "seller",
  goalCap: 150,
  goals: [goal(a, 70), goal(b, 30)],
  rule: levels,
  repUserIds: null,
  ...change,
});
const pay = (terms: PlanTerms, first: number, second = 0, base = 0) =>
  calculateIncentive(terms, { [a]: first, [b]: second }, base);

describe("incentive calculation", () => {
  it("pays the highest level reached and nothing below the first", () => {
    const single = plan({ goals: [goal(a, 100)] });
    expect(pay(single, 79.99).amount).toBe(0);
    expect(pay(single, 80).amount).toBe(2500);
    expect(pay(single, 99.99).amount).toBe(2500);
    expect(pay(single, 100).amount).toBe(5000);
    expect(pay(single, 500).amount).toBe(6500);
  });

  it("weighs the goals and stops one from making up for the others", () => {
    expect(pay(plan(), 100, 50)).toMatchObject({ overall: 85, amount: 2500 });
    expect(pay(plan(), 1000, 0).overall).toBe(105);
    expect(pay(plan({ goalCap: 100 }), 1000, 0)).toMatchObject({
      overall: 70,
      amount: 0,
    });
  });

  it("pays nothing below a goal's minimum", () => {
    const strict = plan({ goals: [goal(a, 70), goal(b, 30, 60)] });
    expect(pay(strict, 150, 59)).toMatchObject({
      belowMinimum: true,
      amount: 0,
    });
    expect(pay(strict, 150, 60).amount).toBe(6500);
  });

  it("grows with the achievement between its limits", () => {
    const rule: Rule = {
      method: "proportional",
      bonus: 1000,
      from: 80,
      upTo: 120,
    };
    const terms = plan({ goals: [goal(a, 100)], rule });
    expect([79, 80, 93.33, 200].map(value => pay(terms, value).amount)).toEqual(
      [0, 800, 933.3, 1200]
    );
  });

  it("pays a commission with or without a goal, never a negative one", () => {
    const rule: Rule = {
      method: "commission",
      base: "net_sales",
      levels: [{ from: 0, percent: 1.25 }],
    };
    expect(pay(plan({ goals: [], rule }), 0, 0, 12_345.67).amount).toBe(154.32);
    expect(pay(plan({ goals: [], rule }), 0, 0, -500).amount).toBe(0);
  });

  it("never rounds an achievement up to the target", () => {
    expect(achievement(99_999.99, 100_000)).toBe(99.99);
    expect(achievement(1.1, 1.1)).toBe(100);
    expect(achievement(-5, 100)).toBe(0);
  });
});

describe("plan checks", () => {
  const problem = (change: Partial<PlanTerms>) =>
    planTermsSchema.safeParse(plan(change)).error?.issues[0].message;
  it("refuses rules that cannot be calculated fairly", () => {
    expect(problem({})).toBeUndefined();
    expect(problem({ goals: [goal(a, 70)] })).toMatch(/add up to 100%/);
    expect(problem({ goals: [] })).toMatch(/at least one goal/);
    expect(problem({ goals: [goal(a, 50), goal(a, 50)] })).toMatch(/twice/);
    expect(
      problem({
        rule: { ...levels, levels: [...levels.levels].reverse() } as Rule,
      })
    ).toMatch(/start higher/);
    expect(
      problem({
        rule: { method: "proportional", bonus: 1, from: 100, upTo: 90 },
      })
    ).toMatch(/must not be below/);
    expect(
      problem({
        goals: [{ ...goal(a, 100), measure: "visits", productId: b }],
      })
    ).toMatch(/one product/);
  });
});

describe("periods", () => {
  it("start at midnight in Egypt in winter and in summer", () => {
    expect(dayStart("2026-01-01").toISOString()).toBe(
      "2025-12-31T22:00:00.000Z"
    );
    expect(dayStart("2026-07-01").toISOString()).toBe(
      "2026-06-30T21:00:00.000Z"
    );
    expect(periodAt(new Date("2026-06-30T21:30:00Z"), "month")).toBe(
      "2026-07-01"
    );
    expect(periodAt(new Date("2026-12-30T08:00:00Z"), "quarter")).toBe(
      "2026-10-01"
    );
  });

  it("list from the plan's start to the coming period, or to its last one", () => {
    const now = new Date("2026-12-30T08:00:00Z");
    const list = (lastPeriod: string | null, firstPeriod = "2026-11-01") =>
      planPeriodList({ period: "month", firstPeriod, lastPeriod }, now);
    expect(list(null)).toEqual(["2027-01-01", "2026-12-01", "2026-11-01"]);
    expect(list("2026-11-01")).toEqual(["2026-11-01"]);
    expect(list("2026-10-01")).toEqual([]);
    expect(list(null, "2027-03-01")).toEqual(["2027-03-01"]);
    expect(isPeriodStart("2026-04-01", "quarter")).toBe(true);
    expect(isPeriodStart("2026-05-01", "quarter")).toBe(false);
    expect(isPeriodStart("2026-05-02", "month")).toBe(false);
  });
});
