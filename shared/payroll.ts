import { z } from "zod";
import { nextPeriod } from "./incentives";

/**
 * Figures that Egyptian law changes, by year.
 * Insurance: Law 148 of 2019 and the yearly decision on the insured wage limits.
 * Minimum wage: National Wages Council, private sector.
 */
const yearlyFigures = {
  2026: {
    insuredWageMin: 2700,
    insuredWageMax: 16_700,
    employeeRate: 11,
    employerRate: 18.75,
    minimumWage: 7000,
  },
  2027: {
    insuredWageMin: 3200,
    insuredWageMax: 19_300,
    employeeRate: 11.5,
    employerRate: 19.25,
    minimumWage: 8500,
  },
};
const lastKnownYear = 2027;
export const firstPayrollMonth = "2026-01-01";

/** After the last year listed here, its figures go on and `known` is false. */
export function figuresFor(month: string) {
  const year = Number(month.slice(0, 4));
  const used = Math.min(Math.max(year, 2026), lastKnownYear) as 2026 | 2027;
  return { ...yearlyFigures[used], known: year === used };
}

/** Income Tax Law 91 of 2005, article 8, as amended by Law 7 of 2024. */
const brackets = [
  { upTo: 40_000, rate: 0 },
  { upTo: 55_000, rate: 10 },
  { upTo: 70_000, rate: 15 },
  { upTo: 200_000, rate: 20 },
  { upTo: 400_000, rate: 22.5 },
  { upTo: 1_200_000, rate: 25 },
  { upTo: Infinity, rate: 27.5 },
];
/** Above each income the lowest brackets disappear and the next one starts from zero. */
const droppedBrackets = [
  { above: 1_200_000, count: 5 },
  { above: 900_000, count: 4 },
  { above: 800_000, count: 3 },
  { above: 700_000, count: 2 },
  { above: 600_000, count: 1 },
];
const personalExemption = 20_000;
const secondJobRate = 10;
const martyrsFundRate = 0.05;
/** Only work injury and sickness are insured after the pension age. */
const pastPensionAge = { employeeRate: 1, employerRate: 4.75 };

/** The tax on a year's income, after insurance and before the personal exemption. */
export function yearlyTax(income: number) {
  const net = Math.floor(Math.max(income - personalExemption, 0) / 10) * 10;
  const dropped = droppedBrackets.find(row => net > row.above)?.count ?? 0;
  let tax = 0;
  let from = 0;
  for (const { upTo, rate } of brackets.slice(dropped)) {
    tax += (Math.max(Math.min(net, upTo) - from, 0) * rate) / 100;
    from = upTo;
  }
  return tax;
}

const amount = z.number().min(0).max(99_999_999).multipleOf(0.01);
const positive = amount.positive();
const label = z.string().trim().min(2).max(80);

export const insuranceKinds = ["standard", "past_pension_age", "none"] as const;
export const taxKinds = ["standard", "second_job", "none"] as const;

export const salaryTermsSchema = z
  .object({
    basic: positive,
    allowances: z.array(z.object({ name: label, amount: positive })).max(10),
    insurance: z.enum(insuranceKinds),
    /** The wage registered with the insurance authority; null when not insured. */
    insuredWage: positive.nullable(),
    tax: z.enum(taxKinds),
  })
  .refine(
    terms => (terms.insurance === "none") === (terms.insuredWage === null),
    "Enter the insured wage, or choose that the employee is not insured"
  );
export type SalaryTerms = z.infer<typeof salaryTermsSchema>;

export const openingTaxSchema = z.object({
  year: z.number().int().min(2026).max(2100),
  days: z.number().int().min(1).max(360),
  /** Taxable pay after the insurance share, before the personal exemption. */
  taxable: amount,
  tax: amount,
});
export type OpeningTax = z.infer<typeof openingTaxSchema>;

const days = z.number().min(0).max(31).multipleOf(0.5);
export const adjustmentsSchema = z.object({
  dayOvertime: z.number().min(0).max(300).multipleOf(0.25),
  nightOvertime: z.number().min(0).max(300).multipleOf(0.25),
  absentDays: days,
  /** Labour Law 14 of 2025 allows five days of penalties in a month. */
  penaltyDays: days.max(5, "Penalties cannot be more than 5 days in a month"),
  loan: amount,
  additions: z
    .array(z.object({ name: label, amount: positive, taxable: z.boolean() }))
    .max(10),
  deductions: z.array(z.object({ name: label, amount: positive })).max(10),
});
export type Adjustments = z.infer<typeof adjustmentsSchema>;
export const noAdjustments: Adjustments = {
  dayOvertime: 0,
  nightOvertime: 0,
  absentDays: 0,
  penaltyDays: 0,
  loan: 0,
  additions: [],
  deductions: [],
};

/** The year so far, for people taxed as their main job. */
export type YearToDate = Pick<OpeningTax, "days" | "taxable" | "tax">;

export type PayInput = {
  /** The first day of the month. */
  month: string;
  startDate: string;
  lastDay: string | null;
  terms: SalaryTerms;
  /** Approved unpaid leave, as first and last days. */
  unpaidLeave: { from: string; to: string }[];
  adjustments: Adjustments;
  incentives: number;
  before: YearToDate;
};

const round = (value: number) =>
  Math.round((value + Number.EPSILON * Math.sign(value)) * 100) / 100;
const sum = (items: { amount: number }[]) =>
  round(items.reduce((total, item) => total + item.amount, 0));
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** Calendar days covered by any of the ranges, counting an overlap once. */
function daysCovered(
  ranges: { from: string; to: string }[],
  first: number,
  last: number
) {
  let covered = 0;
  for (let day = first; day <= last; day++)
    if (
      ranges.some(
        range => dayNumber(range.from) <= day && day <= dayNumber(range.to)
      )
    )
      covered++;
  return covered;
}

/** One month of one employee, in Egyptian pounds. A day is 1/30 of the month. */
export function calculatePay(input: PayInput) {
  const { month, terms, adjustments } = input;
  const figures = figuresFor(month);
  const monthFirst = dayNumber(month);
  const monthLast = dayNumber(nextPeriod(month, "month")) - 1;
  const first = Math.max(monthFirst, dayNumber(input.startDate));
  const last = input.lastDay
    ? Math.min(monthLast, dayNumber(input.lastDay))
    : monthLast;
  const calendarDays = Math.max(last - first + 1, 0);
  const days =
    first === monthFirst && last === monthLast
      ? 30
      : Math.min(calendarDays, 30);

  const unpaidLeaveDays = daysCovered(input.unpaidLeave, first, last);
  const away = unpaidLeaveDays + adjustments.absentDays;
  // A whole month away is no pay at all, also in a month of 28 or 31 days.
  const paidDays = away >= calendarDays ? 0 : Math.max(days - away, 0);

  const share = (value: number) => round((value * paidDays) / 30);
  const basic = share(terms.basic);
  const allowances = terms.allowances.map(item => ({
    name: item.name,
    amount: share(item.amount),
  }));
  const salary = round(basic + sum(allowances));
  const hour = (terms.basic + sum(terms.allowances)) / 30 / 8;
  const overtime = round(
    hour * (adjustments.dayOvertime * 1.35 + adjustments.nightOvertime * 1.7)
  );
  const taxableAdditions = sum(
    adjustments.additions.filter(row => row.taxable)
  );
  const taxableGross = round(
    salary + overtime + input.incentives + taxableAdditions
  );
  const gross = round(
    taxableGross + sum(adjustments.additions.filter(row => !row.taxable))
  );

  // Law 148, article 115: nothing for a first month that is not whole, and a full
  // contribution for the month that the person leaves in.
  const insured =
    terms.insuredWage !== null && paidDays > 0 && first === monthFirst;
  const insuredWage = insured
    ? Math.min(
        Math.max(terms.insuredWage!, figures.insuredWageMin),
        figures.insuredWageMax
      )
    : 0;
  const rates =
    terms.insurance === "past_pension_age" ? pastPensionAge : figures;
  const insurance = round((insuredWage * rates.employeeRate) / 100);
  const employerInsurance = round((insuredWage * rates.employerRate) / 100);

  // The tax authority's method: the year so far is raised to a full year, taxed, brought
  // back to the days worked, and what was already deducted is taken off.
  const taxable = round(taxableGross - insurance);
  const yearDays = input.before.days + days || 30;
  const yearTaxable = Math.max(round(input.before.taxable + taxable), 0);
  let tax = 0;
  if (terms.tax === "standard")
    tax = round(
      (yearlyTax((yearTaxable * 360) / yearDays) * yearDays) / 360 -
        input.before.tax
    );
  else if (terms.tax === "second_job")
    tax = round((Math.max(taxable, 0) * secondJobRate) / 100);

  const martyrsFund = round((salary * martyrsFundRate) / 100);
  const penalty = round((terms.basic / 30) * adjustments.penaltyDays);
  const otherDeductions = sum(adjustments.deductions);
  const net = round(
    gross -
      insurance -
      tax -
      martyrsFund -
      penalty -
      adjustments.loan -
      otherDeductions
  );
  const warnings: PayWarning[] = [];
  if (net < 0) warnings.push("negative_net");
  if (
    paidDays === 30 &&
    terms.tax !== "second_job" &&
    gross < figures.minimumWage
  )
    warnings.push("below_minimum_wage");
  if (adjustments.loan > round(gross / 10)) warnings.push("loan_over_limit");
  return {
    days,
    paidDays,
    unpaidLeaveDays,
    basic,
    allowances,
    overtime,
    incentives: input.incentives,
    gross,
    insuredWage,
    insurance,
    employerInsurance,
    taxKind: terms.tax,
    taxable,
    tax,
    martyrsFund,
    penalty,
    adjustments,
    net,
    warnings,
  };
}
export const payWarnings = {
  negative_net: "The deductions are more than the pay",
  below_minimum_wage: "Less than the legal minimum wage",
  loan_over_limit: "The loan instalment is more than 10% of the pay",
  account_closed: "The account is closed but there is no last working day",
} as const;
export type PayWarning = keyof typeof payWarnings;

/** One payslip, as shown and as stored on approval. */
export type PayDetails = ReturnType<typeof calculatePay> & {
  name: string;
  department: string | null;
};

/**
 * A month of payslips as one balanced entry, in cents: debit positive, credit negative.
 * Loan instalments reduce what employees owe. What is left after the known parts was
 * deducted to be passed on.
 */
export function salaryEntry(
  slips: Pick<
    PayDetails,
    "gross" | "net" | "tax" | "insurance" | "employerInsurance" | "adjustments"
  >[]
) {
  const cents = (pick: (slip: (typeof slips)[number]) => number) =>
    slips.reduce((total, slip) => total + Math.round(pick(slip) * 100), 0);
  const gross = cents(slip => slip.gross);
  const employer = cents(slip => slip.employerInsurance);
  const employee = cents(slip => slip.insurance);
  const net = cents(slip => slip.net);
  const tax = cents(slip => slip.tax);
  const loans = cents(slip => slip.adjustments.loan);
  return [
    { account: "salaries", amount: gross + employer },
    { account: "salariesOwed", amount: -net },
    { account: "salaryTax", amount: -tax },
    { account: "socialInsurance", amount: -(employee + employer) },
    { account: "staffLoans", amount: -loans },
    {
      account: "salaryDeductions",
      amount: -(gross - net - tax - employee - loans),
    },
  ] as const;
}
