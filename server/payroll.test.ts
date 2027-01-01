import { describe, expect, it } from "vitest";
import {
  adjustmentsSchema,
  calculatePay,
  figuresFor,
  noAdjustments,
  salaryEntry,
  salaryTermsSchema,
  yearlyTax,
  type PayInput,
  type SalaryTerms,
} from "../shared/payroll";
import { openMonths } from "./services/payroll";

const terms = (change: Partial<SalaryTerms> = {}): SalaryTerms => ({
  basic: 10_000,
  allowances: [],
  insurance: "standard",
  insuredWage: 10_000,
  tax: "standard",
  ...change,
});
const pay = (
  change: Partial<Omit<PayInput, "adjustments">> & {
    adjustments?: Partial<PayInput["adjustments"]>;
  } = {}
) =>
  calculatePay({
    month: "2027-01-01",
    startDate: "2020-05-10",
    lastDay: null,
    terms: terms(),
    unpaidLeave: [],
    incentives: 0,
    before: { days: 0, taxable: 0, tax: 0 },
    ...change,
    adjustments: { ...noAdjustments, ...change.adjustments },
  });

describe("yearly income tax", () => {
  it("follows the brackets after the personal exemption", () => {
    expect(yearlyTax(60_000)).toBe(0);
    expect(yearlyTax(75_000)).toBe(1500);
    expect(yearlyTax(90_000)).toBe(3750);
    expect(yearlyTax(220_000)).toBe(29_750);
    expect(yearlyTax(420_000)).toBe(74_750);
    expect(yearlyTax(620_000)).toBe(124_750);
  });

  it("drops the lowest brackets as the income grows", () => {
    // A published example: 650,000 after the exemption pays 141,250.
    expect(yearlyTax(670_000)).toBe(141_250);
    expect(yearlyTax(770_000)).toBe(70_000 * 0.15 + 26_000 + 45_000 + 87_500);
    expect(yearlyTax(870_000)).toBe(40_000 + 45_000 + 112_500);
    expect(yearlyTax(1_020_000)).toBe(90_000 + 150_000);
    expect(yearlyTax(1_320_000)).toBe(300_000 + 27_500);
  });
});

describe("one month of salary", () => {
  it("matches published examples for 2027", () => {
    // Before the martyrs fund (0.05%), which the published examples leave out.
    const small = pay();
    expect(small).toMatchObject({
      insurance: 1150,
      employerInsurance: 1925,
      tax: 582.5,
      martyrsFund: 5,
      net: 8262.5,
      warnings: [],
    });
    const large = pay({ terms: terms({ basic: 30_000, insuredWage: 30_000 }) });
    expect(large).toMatchObject({
      insuredWage: 19_300,
      insurance: 2219.5,
      tax: 4604.67,
      net: 23_160.83,
    });
  });

  it("matches a published example for 2026", () => {
    const result = pay({
      month: "2026-12-01",
      terms: terms({ basic: 20_000, insuredWage: 20_000 }),
    });
    expect(result).toMatchObject({ insurance: 1837, tax: 2445, net: 15_708 });
  });

  it("keeps the insured wage inside the legal limits", () => {
    expect(pay({ terms: terms({ insuredWage: 1000 }) }).insuredWage).toBe(3200);
    const old = pay({ terms: terms({ insurance: "past_pension_age" }) });
    expect(old).toMatchObject({ insurance: 100, employerInsurance: 475 });
    const none = pay({
      terms: terms({ insurance: "none", insuredWage: null }),
    });
    expect(none).toMatchObject({ insurance: 0, employerInsurance: 0 });
  });

  it("spreads a one-time incentive over the year and settles it by December", () => {
    const before = { days: 0, taxable: 0, tax: 0 };
    let tax = 0;
    for (let index = 1; index <= 12; index++) {
      const result = pay({
        month: `2027-${String(index).padStart(2, "0")}-01`,
        incentives: index === 3 ? 24_000 : 0,
        before: { ...before },
      });
      before.days += result.days;
      before.taxable += result.taxable;
      before.tax += result.tax;
      tax += result.tax;
    }
    expect(before.days).toBe(360);
    expect(tax).toBeCloseTo(yearlyTax((10_000 - 1150) * 12 + 24_000), 1);
  });

  it("takes a flat 10% from a second job", () => {
    const result = pay({
      terms: terms({ tax: "second_job", insurance: "none", insuredWage: null }),
      before: { days: 300, taxable: 900_000, tax: 1 },
    });
    expect(result.tax).toBe(1000);
  });

  it("pays a first and a last month by days", () => {
    const joined = pay({ startDate: "2027-01-17" });
    // No insurance for a first month that is not whole.
    expect(joined).toMatchObject({ days: 15, basic: 5000, insurance: 0 });
    const left = pay({ lastDay: "2027-01-10" });
    expect(left).toMatchObject({ days: 10, basic: 3333.33, insurance: 1150 });
    expect(pay({ month: "2027-02-01" })).toMatchObject({
      days: 30,
      basic: 10_000,
    });
    expect(pay({ lastDay: "2026-12-31", incentives: 500 })).toMatchObject({
      days: 0,
      basic: 0,
      insurance: 0,
      gross: 500,
      tax: 0,
    });
  });

  it("takes off unpaid leave and absence, counting overlapping leave once", () => {
    const result = pay({
      unpaidLeave: [
        { from: "2026-12-28", to: "2027-01-02" },
        { from: "2027-01-02", to: "2027-01-03" },
      ],
      adjustments: { absentDays: 1.5 },
    });
    expect(result).toMatchObject({
      unpaidLeaveDays: 3,
      paidDays: 25.5,
      basic: 8500,
    });
    for (const month of ["2027-01-01", "2027-02-01"])
      expect(
        pay({ month, unpaidLeave: [{ from: month, to: "2027-03-31" }] })
      ).toMatchObject({ basic: 0, insurance: 0, net: 0 });
  });

  it("adds overtime and keeps penalties and loans out of the tax", () => {
    const plain = pay();
    const result = pay({
      terms: terms({
        basic: 9600,
        allowances: [{ name: "Transport", amount: 2400 }],
      }),
      adjustments: { dayOvertime: 10, nightOvertime: 2 },
    });
    // An hour is 12,000 / 30 / 8 = 50.
    expect(result.overtime).toBe(675 + 170);
    const cut = pay({
      adjustments: {
        penaltyDays: 2,
        loan: 1500,
        deductions: [{ name: "Phone bill", amount: 100 }],
      },
    });
    expect(cut.tax).toBe(plain.tax);
    expect(cut.penalty).toBe(666.67);
    expect(cut.net).toBeCloseTo(plain.net - 666.67 - 1500 - 100, 2);
    expect(cut.warnings).toEqual(["loan_over_limit"]);
  });

  it("warns about the minimum wage and a negative result", () => {
    expect(pay({ terms: terms({ basic: 8000 }) }).warnings).toEqual([
      "below_minimum_wage",
    ]);
    expect(pay({ adjustments: { loan: 20_000 } }).warnings).toContain(
      "negative_net"
    );
  });

  it("leaves an untaxed addition out of the tax", () => {
    const additions = [{ name: "Refund", amount: 300, taxable: false }];
    const result = pay({ adjustments: { additions } });
    expect(result.tax).toBe(pay().tax);
    expect(result.gross).toBe(10_300);
  });
});

describe("what can be entered", () => {
  it("refuses more than five penalty days and a missing insured wage", () => {
    expect(
      adjustmentsSchema.safeParse({ ...noAdjustments, penaltyDays: 6 }).success
    ).toBe(false);
    expect(
      salaryTermsSchema.safeParse(terms({ insuredWage: null })).success
    ).toBe(false);
  });

  it("says when the year's figures are not known yet", () => {
    expect(figuresFor("2027-12-01").known).toBe(true);
    expect(figuresFor("2028-01-01")).toMatchObject({
      known: false,
      insuredWageMax: 19_300,
    });
  });

  it("opens months in order", () => {
    const now = new Date("2027-03-15T10:00:00Z");
    expect(openMonths([], now)).toHaveLength(12);
    expect(openMonths([{ month: "2027-01-01" }], now)).toEqual(["2027-02-01"]);
    expect(openMonths([{ month: "2027-03-01" }], now)).toEqual([]);
  });
});

describe("salaries in the accounts", () => {
  const byAccount = (slips: Parameters<typeof salaryEntry>[0]) =>
    Object.fromEntries(
      salaryEntry(slips).map(line => [line.account, line.amount / 100])
    );

  it("splits a month into what is owed to whom, and balances", () => {
    const first = pay({
      adjustments: {
        penaltyDays: 1,
        loan: 500,
        deductions: [{ name: "Phone", amount: 40.25 }],
      },
    });
    const second = pay({ adjustments: { dayOvertime: 3 } });
    const entry = byAccount([first, second]);
    expect(entry.salaries).toBeCloseTo(
      first.gross + second.gross + first.employerInsurance * 2
    );
    expect(entry.salariesOwed).toBeCloseTo(-(first.net + second.net));
    // 10,000 insured: 11.5% and 19.25% in 2027, for two people.
    expect(entry.socialInsurance).toBe(-6150);
    expect(entry.staffLoans).toBe(-500);
    // A day of 10,000 / 30, the martyrs fund twice, and the phone.
    expect(entry.salaryDeductions).toBeCloseTo(-(333.33 + 5 + 5 + 40.25));
    expect(
      salaryEntry([first, second]).reduce((sum, line) => sum + line.amount, 0)
    ).toBe(0);
  });
});
