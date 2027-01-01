import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  sql,
} from "drizzle-orm";
import {
  employeeSalaries,
  incentiveResults,
  leaveRequests,
  payrollAdjustments,
  payrollItems,
  payrollProfiles,
  payrollRuns,
  users,
} from "../../drizzle/schema";
import { dayStart, nextPeriod, periodAt } from "../../shared/incentives";
import {
  calculatePay,
  firstPayrollMonth,
  noAdjustments,
  type PayDetails,
  type YearToDate,
} from "../../shared/payroll";
import type { Transaction } from "./companyLock";

export type PayRow = {
  userId: number;
  itemId: string | null;
  details: PayDetails;
};

/** The approved months, oldest first. They follow each other without a gap. */
export const approvedRuns = (tx: Transaction, tenantId: string) =>
  tx
    .select({
      id: payrollRuns.id,
      month: payrollRuns.month,
      approvedAt: payrollRuns.createdAt,
    })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.tenantId, tenantId),
        eq(payrollRuns.status, "approved")
      )
    )
    .orderBy(asc(payrollRuns.month));

/**
 * The months that can be prepared now: the one after the last approved month, or any recent
 * one while nothing is approved. Tax adds up over the year, so months go in order.
 */
export function openMonths(approved: { month: string }[], now: Date) {
  const current = periodAt(now, "month");
  const last = approved.at(-1);
  if (last) {
    const next = nextPeriod(last.month, "month");
    return next <= current ? [next] : [];
  }
  return Array.from({ length: 12 }, (_, index) =>
    nextPeriod(current, "month", -index)
  ).filter(month => month >= firstPayrollMonth);
}

const isoDay = (value: Date) => value.toISOString().slice(0, 10);

/** The live figures of an open month. */
export async function liveMonth(
  tx: Transaction,
  tenantId: string,
  month: string,
  approved: { id: string; month: string }[]
) {
  const next = nextPeriod(month, "month");
  const people = await tx
    .select({
      id: users.id,
      name: sql<string>`COALESCE(${users.name}, ${users.email})`,
      department: users.department,
      status: users.status,
      profile: payrollProfiles,
    })
    .from(users)
    .leftJoin(payrollProfiles, eq(payrollProfiles.userId, users.id))
    .where(eq(users.tenantId, tenantId))
    .orderBy(users.name, users.id);
  const salaries = await tx
    .select()
    .from(employeeSalaries)
    .where(
      and(
        eq(employeeSalaries.tenantId, tenantId),
        lte(employeeSalaries.fromMonth, month)
      )
    )
    .orderBy(asc(employeeSalaries.fromMonth));
  const adjustments = await tx
    .select()
    .from(payrollAdjustments)
    .where(
      and(
        eq(payrollAdjustments.tenantId, tenantId),
        eq(payrollAdjustments.month, month)
      )
    );
  const leave = await tx
    .select({
      userId: leaveRequests.employeeUserId,
      type: leaveRequests.leaveType,
      from: leaveRequests.startDate,
      to: leaveRequests.endDate,
    })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.tenantId, tenantId),
        eq(leaveRequests.status, "approved"),
        inArray(leaveRequests.leaveType, ["unpaid", "sick"]),
        lt(leaveRequests.startDate, new Date(next)),
        gte(leaveRequests.endDate, new Date(month))
      )
    );
  // Incentives approved since the first month paid here and not paid yet. Earlier ones
  // were paid outside this screen.
  const incentives = await tx
    .select({
      id: incentiveResults.id,
      userId: incentiveResults.repUserId,
      amount: incentiveResults.amount,
    })
    .from(incentiveResults)
    .where(
      and(
        eq(incentiveResults.tenantId, tenantId),
        eq(incentiveResults.status, "approved"),
        eq(incentiveResults.currency, "EGP"),
        gt(incentiveResults.amount, "0"),
        isNull(incentiveResults.payrollRunId),
        gte(incentiveResults.createdAt, dayStart(approved[0]?.month ?? month)),
        lt(incentiveResults.createdAt, dayStart(next))
      )
    );
  const year = month.slice(0, 4);
  const thisYear = approved.filter(run => run.month.startsWith(year));
  const earlier = thisYear.length
    ? await tx
        .select({ userId: payrollItems.userId, details: payrollItems.details })
        .from(payrollItems)
        .where(
          inArray(
            payrollItems.runId,
            thisYear.map(run => run.id)
          )
        )
    : [];

  const rows: PayRow[] = [];
  const missing: { userId: number; name: string; incentives: number }[] = [];
  const paidIncentiveIds: string[] = [];
  for (const person of people) {
    const { profile } = person;
    const terms = salaries
      .filter(row => row.userId === person.id)
      .at(-1)?.terms;
    const owed = incentives.filter(row => row.userId === person.id);
    const owedTotal =
      Math.round(owed.reduce((sum, row) => sum + Number(row.amount), 0) * 100) /
      100;
    if (!profile || !terms) {
      if (person.status === "active" || owedTotal)
        missing.push({
          userId: person.id,
          name: person.name,
          incentives: owedTotal,
        });
      continue;
    }
    const entries = adjustments.find(row => row.userId === person.id)?.entries;
    const employed =
      profile.startDate < next &&
      (!profile.lastDay || profile.lastDay >= month);
    // Someone who left can still be owed an incentive or a last settlement.
    if (!employed && !owedTotal && !entries) continue;
    const before: YearToDate = { days: 0, taxable: 0, tax: 0 };
    const add = (part: YearToDate) => {
      before.days += part.days;
      before.taxable += part.taxable;
      before.tax += part.tax;
    };
    if (profile.opening?.year === Number(year)) add(profile.opening);
    for (const { userId, details } of earlier)
      if (userId === person.id && details.taxKind === "standard") add(details);
    const details = calculatePay({
      month,
      startDate: profile.startDate,
      lastDay: profile.lastDay,
      terms,
      unpaidLeave: leave
        .filter(row => row.userId === person.id && row.type === "unpaid")
        .map(row => ({ from: isoDay(row.from), to: isoDay(row.to) })),
      adjustments: entries ?? noAdjustments,
      incentives: owedTotal,
      before,
    });
    if (employed && !profile.lastDay && person.status !== "active")
      details.warnings.push("account_closed");
    paidIncentiveIds.push(...owed.map(row => row.id));
    rows.push({
      userId: person.id,
      itemId: null,
      details: { ...details, name: person.name, department: person.department },
    });
  }
  return {
    rows,
    missing,
    /** Sick pay is the insurance authority's, so a person decides what the company pays. */
    sick: Array.from(
      new Set(leave.filter(row => row.type === "sick").map(row => row.userId))
    ),
    paidIncentiveIds,
  };
}

export const approvedItems = async (
  tx: Transaction,
  runId: string
): Promise<PayRow[]> =>
  (
    await tx
      .select({
        userId: payrollItems.userId,
        itemId: payrollItems.id,
        details: payrollItems.details,
      })
      .from(payrollItems)
      .where(eq(payrollItems.runId, runId))
  ).sort((a, b) => a.details.name.localeCompare(b.details.name));
