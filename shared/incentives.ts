import { z } from "zod";

/** What a representative can be measured on. */
export const measures = {
  net_sales: {
    label: "Net sales before tax",
    kind: "money",
    feature: "sales",
    byProduct: true,
  },
  units_sold: {
    label: "Units sold",
    kind: "count",
    feature: "sales",
    byProduct: true,
  },
  collections: {
    label: "Collections, tax included",
    kind: "money",
    feature: "sales",
    byProduct: false,
  },
  visits: {
    label: "Visits made",
    kind: "count",
    feature: "visits",
    byProduct: false,
  },
  customers_visited: {
    label: "Different customers visited",
    kind: "count",
    feature: "visits",
    byProduct: false,
  },
  plan_completion: {
    label: "Planned visits completed (%)",
    kind: "percent",
    feature: "visits",
    byProduct: false,
  },
} as const;
export type Measure = keyof typeof measures;
export const measureNames = Object.keys(measures) as [Measure, ...Measure[]];
export const commissionBases = ["net_sales", "collections"] as const;

const twoDecimals = z.number().multipleOf(0.01);
const percent = twoDecimals.min(0).max(1000);
const amount = twoDecimals.positive().max(99_999_999);

const goalSchema = z.object({
  id: z.string().uuid(),
  measure: z.enum(measureNames),
  productId: z.string().uuid().nullable(),
  target: amount,
  /** Its share of the overall achievement, in percent. */
  weight: z.number().int().min(1).max(100),
  /** Below this achievement the whole incentive is zero. */
  minimum: percent.max(100),
});
export type Goal = z.infer<typeof goalSchema>;

/** From an achievement of `from` percent, `percent` applies to the whole amount. */
const levels = z
  .array(z.object({ from: percent, percent: percent.positive() }))
  .min(1)
  .max(10)
  .refine(
    list => list.every((row, i) => i === 0 || row.from > list[i - 1].from),
    "Each level must start higher than the one before it"
  );

const ruleSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("levels"), bonus: amount, levels }),
  z.object({
    method: z.literal("proportional"),
    bonus: amount,
    from: percent,
    upTo: percent.positive(),
  }),
  z.object({
    method: z.literal("commission"),
    base: z.enum(commissionBases),
    levels,
  }),
]);
export type Rule = z.infer<typeof ruleSchema>;

export const planPeriods = ["month", "quarter"] as const;
export type PlanPeriod = (typeof planPeriods)[number];

/** The parts of a plan that can be changed later. */
const planTerms = z.object({
  name: z.string().trim().min(2).max(160),
  /** Whose sales they are: whoever entered the order, or the customer's territory. */
  credit: z.enum(["seller", "territory"]),
  /** The most one goal can count for, so one goal cannot make up for the others. */
  goalCap: percent.min(100),
  goals: z.array(goalSchema).max(8),
  rule: ruleSchema,
  /** Null means every representative, including ones added later. */
  repUserIds: z.array(z.number().int().positive()).min(1).max(500).nullable(),
});
export type PlanTerms = z.infer<typeof planTerms>;

export const planTermsSchema = planTerms.superRefine((plan, ctx) => {
  const problem = (message: string) =>
    ctx.addIssue({ code: "custom", message });
  const { goals, rule } = plan;
  if (!goals.length) {
    if (
      rule.method !== "commission" ||
      rule.levels.length > 1 ||
      rule.levels[0].from > 0
    )
      problem("Add at least one goal, or pay one commission rate from 0%");
  } else if (goals.reduce((sum, goal) => sum + goal.weight, 0) !== 100)
    problem("The goals' shares must add up to 100%");
  if (new Set(goals.map(goal => goal.id)).size !== goals.length)
    problem("The same goal was sent twice");
  if (goals.some(goal => goal.productId && !measures[goal.measure].byProduct))
    problem("Only sales goals can be for one product");
  if (rule.method === "proportional" && rule.upTo < rule.from)
    problem("The highest percentage paid must not be below the first one");
  if (
    rule.method === "commission" &&
    rule.levels.some(level => level.percent > 100)
  )
    problem("A commission cannot be more than 100%");
});

/** Decimals are compared as whole hundredths, because they lose precision as floats. */
const hundredths = (value: number) => Math.round(value * 100);

/** Achievement in percent, rounded down so that 99.999% never counts as 100%. */
export const achievement = (actual: number, target: number) =>
  Math.floor((Math.max(hundredths(actual), 0) * 10_000) / hundredths(target)) /
  100;

/**
 * The incentive for one representative in one period. `actuals` has a value for each goal
 * id, and `base` is what a commission is paid on.
 */
export function calculateIncentive(
  plan: Pick<PlanTerms, "goals" | "rule" | "goalCap">,
  actuals: Record<string, number>,
  base: number
) {
  const goals = plan.goals.map(goal => ({
    ...goal,
    actual: actuals[goal.id] ?? 0,
    achievement: achievement(actuals[goal.id] ?? 0, goal.target),
  }));
  const overall =
    Math.floor(
      goals.reduce(
        (sum, goal) =>
          sum +
          goal.weight * hundredths(Math.min(goal.achievement, plan.goalCap)),
        0
      ) / 100
    ) / 100;
  const belowMinimum = goals.some(goal => goal.achievement < goal.minimum);
  const { rule } = plan;
  let of: number;
  let pay: number;
  if (rule.method === "proportional") {
    of = rule.bonus;
    pay = overall >= rule.from ? Math.min(overall, rule.upTo) : 0;
  } else {
    // Returns can be more than the period's sales; that never becomes a debt.
    of = rule.method === "levels" ? rule.bonus : Math.max(base, 0);
    pay =
      rule.levels.filter(level => overall >= level.from).at(-1)?.percent ?? 0;
  }
  const amount = belowMinimum
    ? 0
    : Math.round((hundredths(of) * hundredths(pay)) / 10_000) / 100;
  return { goals, overall, belowMinimum, amount };
}

/** One representative's result, as shown and as stored on approval. */
export type IncentiveDetails = Omit<
  ReturnType<typeof calculateIncentive>,
  "goals"
> & {
  goals: (Goal & {
    productName: string | null;
    actual: number;
    achievement: number;
  })[];
  /** What a commission was calculated on; null for a bonus. */
  base: number | null;
};

/** Months start at midnight in Egypt, where the companies work, not at midnight UTC. */
const timeZone = "Africa/Cairo";
const wallClock = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
function egyptTime(at: Date) {
  const part = Object.fromEntries(
    wallClock.formatToParts(at).map(({ type, value }) => [type, value])
  );
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}Z`;
}
/** The moment a calendar day, written as YYYY-MM-DD, begins in Egypt. */
export function dayStart(day: string) {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const offset = (at: number) => Date.parse(egyptTime(new Date(at))) - at;
  // The second look settles a day on which the clocks change.
  return new Date(utc - offset(utc - offset(utc)));
}

export const addMonths = (day: string, months: number) => {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1))
    .toISOString()
    .slice(0, 10);
};
const monthsIn = { month: 1, quarter: 3 } as const;
export const nextPeriod = (start: string, period: PlanPeriod, steps = 1) =>
  addMonths(start, monthsIn[period] * steps);

/** The first day of the period that a moment falls in. */
export function periodAt(at: Date, period: PlanPeriod) {
  const [year, month] = egyptTime(at).split("-").map(Number);
  const first = month - 1 - ((month - 1) % monthsIn[period]);
  return addMonths(`${year}-01-01`, first);
}

/** A first day of a month, or of a quarter for a quarterly plan. */
export const isPeriodStart = (day: string, period: PlanPeriod) =>
  /^20\d\d-(0[1-9]|1[0-2])-01$/.test(day) &&
  (Number(day.slice(5, 7)) - 1) % monthsIn[period] === 0;

export const periodRange = (start: string, period: PlanPeriod) => ({
  from: dayStart(start),
  to: dayStart(nextPeriod(start, period)),
});

/** Newest first, with the coming period so its targets can be set in advance. */
export function planPeriodList(
  plan: { period: PlanPeriod; firstPeriod: string; lastPeriod: string | null },
  now: Date
) {
  const coming = nextPeriod(periodAt(now, plan.period), plan.period);
  const last =
    plan.lastPeriod && plan.lastPeriod < coming ? plan.lastPeriod : coming;
  const periods: string[] = [];
  for (
    let start = plan.firstPeriod;
    start <= last && periods.length < 240;
    start = nextPeriod(start, plan.period)
  )
    periods.unshift(start);
  // A plan that starts later still shows its first period.
  return periods.length || plan.lastPeriod ? periods : [plan.firstPeriod];
}
