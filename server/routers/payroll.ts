import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  employeeSalaries,
  incentiveResults,
  payrollAdjustments,
  payrollItems,
  payrollProfiles,
  payrollRuns,
  tenants,
  users,
} from "../../drizzle/schema";
import { isPeriodStart } from "../../shared/incentives";
import {
  adjustmentsSchema,
  figuresFor,
  firstPayrollMonth,
  openingTaxSchema,
  salaryTermsSchema,
} from "../../shared/payroll";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import {
  approvedItems,
  approvedRuns,
  liveMonth,
  openMonths,
  type PayRow,
} from "../services/payroll";
import { rowsToXlsxBase64 } from "../services/xlsx";
import { router, tenantRoleProcedure } from "../_core/trpc";

const preparers = ["admin", "hr"] as const;
const everyone = ["admin", "manager", "rep", "hr", "exec", "accountant"] as const;
const day = z.string().date();
const month = day.refine(
  value => isPeriodStart(value, "month"),
  "Choose a month from the list"
);
const userId = z.number().int().positive();
const shortText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform(value => value || null);

const fail = (
  message: string,
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN" = "BAD_REQUEST"
) => new TRPCError({ code, message });

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

// Amounts stay out of the audit log, because more people read it than may see salaries.
const audit = (
  scope: TenantScope,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType: "payroll",
    entityId,
    eventType,
    operation: "status_change",
    oldValue: null,
    newValue,
    reason,
  });

async function assertMayChange(
  tx: Transaction,
  scope: TenantScope,
  employeeId: number
) {
  if (scope.role !== "admin" && employeeId === scope.userId)
    throw fail("Someone else must change your own salary", "FORBIDDEN");
  const [employee] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, employeeId), eq(users.tenantId, scope.tenantId)));
  if (!employee) throw fail("Employee not found", "NOT_FOUND");
}

const totalNet = (rows: PayRow[]) =>
  (
    rows.reduce((sum, row) => sum + Math.round(row.details.net * 100), 0) / 100
  ).toFixed(2);

const columns: [string, string, (row: PayRow["details"]) => number | string][] =
  [
    ["Employee", "الموظف", row => row.name],
    ["Department", "القسم", row => row.department ?? ""],
    ["Days", "الأيام", row => row.paidDays],
    ["Basic salary", "الأساسي", row => row.basic],
    [
      "Allowances",
      "البدلات",
      row =>
        Math.round(
          row.allowances.reduce((sum, item) => sum + item.amount, 0) * 100
        ) / 100,
    ],
    ["Overtime", "الوقت الإضافي", row => row.overtime],
    ["Incentives", "الحوافز", row => row.incentives],
    ["Total pay", "إجمالي المستحق", row => row.gross],
    ["Insured wage", "الأجر التأميني", row => row.insuredWage],
    ["Insurance, employee", "تأمينات حصة الموظف", row => row.insurance],
    ["Income tax", "ضريبة المرتب", row => row.tax],
    ["Martyrs fund", "صندوق الشهداء", row => row.martyrsFund],
    ["Penalties", "الجزاءات", row => row.penalty],
    ["Loan instalment", "قسط السلفة", row => row.adjustments.loan],
    [
      "Other deductions",
      "خصومات أخرى",
      row =>
        Math.round(
          row.adjustments.deductions.reduce(
            (sum, item) => sum + item.amount,
            0
          ) * 100
        ) / 100,
    ],
    ["Net pay", "الصافي", row => row.net],
    ["Insurance, company", "تأمينات حصة الشركة", row => row.employerInsurance],
  ];

export const payrollRouter = router({
  months: tenantRoleProcedure(preparers).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    return (await database()).transaction(async tx => {
      const approved = await approvedRuns(tx, scope.tenantId);
      return {
        approved: approved.map(run => run.month).reverse(),
        open: openMonths(approved, new Date()),
      };
    });
  }),

  month: tenantRoleProcedure(preparers)
    .input(z.object({ month }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      return (await database()).transaction(async tx => {
        const approved = await approvedRuns(tx, scope.tenantId);
        const run = approved.find(item => item.month === input.month);
        const figuresKnown = figuresFor(input.month).known;
        if (run)
          return {
            approvedAt: run.approvedAt,
            isLast: run === approved.at(-1),
            rows: await approvedItems(tx, run.id),
            missing: [],
            sick: [],
            figuresKnown,
          };
        if (!openMonths(approved, new Date()).includes(input.month))
          throw fail("Choose a month from the list");
        const { paidIncentiveIds: _, ...live } = await liveMonth(
          tx,
          scope.tenantId,
          input.month,
          approved
        );
        return { approvedAt: null, isLast: false, figuresKnown, ...live };
      });
    }),

  employees: tenantRoleProcedure(preparers).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    const db = await database();
    const people = await db
      .select({
        id: users.id,
        name: sql<string>`COALESCE(${users.name}, ${users.email})`,
        department: users.department,
        hireDate: users.hireDate,
        status: users.status,
        profile: {
          startDate: payrollProfiles.startDate,
          lastDay: payrollProfiles.lastDay,
          nationalId: payrollProfiles.nationalId,
          insuranceNumber: payrollProfiles.insuranceNumber,
          bankAccount: payrollProfiles.bankAccount,
          opening: payrollProfiles.opening,
        },
      })
      .from(users)
      .leftJoin(payrollProfiles, eq(payrollProfiles.userId, users.id))
      .where(eq(users.tenantId, scope.tenantId))
      .orderBy(users.name, users.id);
    const salaries = await db
      .select({
        userId: employeeSalaries.userId,
        fromMonth: employeeSalaries.fromMonth,
        terms: employeeSalaries.terms,
      })
      .from(employeeSalaries)
      .where(eq(employeeSalaries.tenantId, scope.tenantId))
      .orderBy(desc(employeeSalaries.fromMonth));
    return people
      .filter(person => person.status !== "archived" || person.profile)
      .map(person => ({
        ...person,
        /** Newest first. */
        salaries: salaries.filter(row => row.userId === person.id),
      }));
  }),

  saveEmployee: tenantRoleProcedure(preparers)
    .input(
      z
        .object({
          userId,
          startDate: day,
          lastDay: day.nullable(),
          nationalId: shortText(32),
          insuranceNumber: shortText(32),
          bankAccount: shortText(64),
          opening: openingTaxSchema.nullable(),
          fromMonth: month,
          terms: salaryTermsSchema,
        })
        .refine(
          input => !input.lastDay || input.lastDay >= input.startDate,
          "The last working day is before the first one"
        )
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      if (input.fromMonth < firstPayrollMonth)
        throw fail("Salaries can be calculated from January 2026");
      await inCompanyLock(scope.tenantId, async tx => {
        await assertMayChange(tx, scope, input.userId);
        const last = (await approvedRuns(tx, scope.tenantId)).at(-1);
        const saved = await tx
          .select()
          .from(employeeSalaries)
          .where(eq(employeeSalaries.userId, input.userId))
          .orderBy(desc(employeeSalaries.fromMonth));
        const current = saved.find(row => row.fromMonth <= input.fromMonth);
        // Saving only the employee's details sends the same salary back unchanged.
        const sameSalary =
          current !== undefined &&
          JSON.stringify(salaryTermsSchema.parse(current.terms)) ===
            JSON.stringify(input.terms);
        if (!sameSalary) {
          if (last && input.fromMonth <= last.month)
            throw fail(
              "This month's salaries are already approved. Choose a later month."
            );
          const value = { terms: input.terms, updatedBy: scope.userId };
          await tx
            .insert(employeeSalaries)
            .values({
              ...value,
              tenantId: scope.tenantId,
              userId: input.userId,
              fromMonth: input.fromMonth,
            })
            .onDuplicateKeyUpdate({ set: value });
        }
        const profile = {
          startDate: input.startDate,
          lastDay: input.lastDay,
          nationalId: input.nationalId,
          insuranceNumber: input.insuranceNumber,
          bankAccount: input.bankAccount,
          opening: input.opening,
          updatedBy: scope.userId,
        };
        await tx
          .insert(payrollProfiles)
          .values({
            ...profile,
            userId: input.userId,
            tenantId: scope.tenantId,
          })
          .onDuplicateKeyUpdate({ set: profile });
      });
      await audit(
        scope,
        String(input.userId),
        "payroll.salary_changed",
        { userId: input.userId, fromMonth: input.fromMonth },
        "Employee salary details changed"
      );
      return { success: true } as const;
    }),

  adjust: tenantRoleProcedure(preparers)
    .input(z.object({ userId, month, entries: adjustmentsSchema }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await inCompanyLock(scope.tenantId, async tx => {
        await assertMayChange(tx, scope, input.userId);
        const approved = await approvedRuns(tx, scope.tenantId);
        if (!openMonths(approved, new Date()).includes(input.month))
          throw fail("This month's salaries are already approved");
        const value = { entries: input.entries, updatedBy: scope.userId };
        await tx
          .insert(payrollAdjustments)
          .values({
            ...value,
            tenantId: scope.tenantId,
            userId: input.userId,
            month: input.month,
          })
          .onDuplicateKeyUpdate({ set: value });
      });
      await audit(
        scope,
        String(input.userId),
        "payroll.month_entries_changed",
        { userId: input.userId, month: input.month },
        "Overtime, absence or deductions changed"
      );
      return { success: true } as const;
    }),

  approve: tenantRoleProcedure(["admin"])
    .input(
      z.object({
        month,
        /** The total the person saw; other figures by now are refused, not approved. */
        net: z.number(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const { runId, employees } = await inCompanyLock(
        scope.tenantId,
        async tx => {
          const approved = await approvedRuns(tx, scope.tenantId);
          if (approved.some(run => run.month === input.month))
            throw fail("This month's salaries are already approved");
          if (!openMonths(approved, new Date()).includes(input.month))
            throw fail("Approve the months in order");
          const { rows, paidIncentiveIds } = await liveMonth(
            tx,
            scope.tenantId,
            input.month,
            approved
          );
          if (!rows.length) throw fail("There is nobody to approve");
          if (rows.some(row => row.details.net < 0))
            throw fail("An employee's deductions are more than the pay");
          if (totalNet(rows) !== input.net.toFixed(2))
            throw fail(
              "The figures changed since you opened them. Check them and approve again.",
              "CONFLICT"
            );
          const runId = randomUUID();
          await tx.insert(payrollRuns).values({
            id: runId,
            tenantId: scope.tenantId,
            month: input.month,
            createdBy: scope.userId,
          });
          await tx.insert(payrollItems).values(
            rows.map(row => ({
              tenantId: scope.tenantId,
              runId,
              userId: row.userId,
              net: row.details.net.toFixed(2),
              details: row.details,
            }))
          );
          if (paidIncentiveIds.length)
            await tx
              .update(incentiveResults)
              .set({ payrollRunId: runId })
              .where(inArray(incentiveResults.id, paidIncentiveIds));
          return { runId, employees: rows.length };
        }
      );
      await audit(
        scope,
        runId,
        "payroll.approved",
        { month: input.month, employees },
        "Salaries approved for a month"
      );
      return { id: runId };
    }),

  cancel: tenantRoleProcedure(["admin"])
    .input(z.object({ month, reason: z.string().trim().min(5).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const runId = await inCompanyLock(scope.tenantId, async tx => {
        const last = (await approvedRuns(tx, scope.tenantId)).at(-1);
        if (last?.month !== input.month)
          throw fail("Only the last approved month can be cancelled");
        await tx
          .update(payrollRuns)
          .set({ status: "cancelled", cancelReason: input.reason })
          .where(eq(payrollRuns.id, last.id));
        await tx
          .update(incentiveResults)
          .set({ payrollRunId: null })
          .where(eq(incentiveResults.payrollRunId, last.id));
        return last.id;
      });
      await audit(
        scope,
        runId,
        "payroll.approval_cancelled",
        { month: input.month },
        input.reason
      );
      return { success: true } as const;
    }),

  export: tenantRoleProcedure(preparers)
    .input(z.object({ month, arabic: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      const { rows, profiles } = await db.transaction(async tx => {
        const run = (await approvedRuns(tx, scope.tenantId)).find(
          item => item.month === input.month
        );
        if (!run) throw fail("Approve this month first");
        return {
          rows: await approvedItems(tx, run.id),
          profiles: await tx
            .select()
            .from(payrollProfiles)
            .where(eq(payrollProfiles.tenantId, scope.tenantId)),
        };
      });
      const title = (en: string, ar: string) => (input.arabic ? ar : en);
      const personal = [
        [title("National ID", "الرقم القومي"), "nationalId"],
        [title("Insurance number", "الرقم التأميني"), "insuranceNumber"],
        [title("Bank account", "الحساب البنكي"), "bankAccount"],
      ] as const;
      const content = await rowsToXlsxBase64(
        title("Salaries", "المرتبات"),
        [
          ...columns.map(([en, ar]) => title(en, ar)),
          ...personal.map(([name]) => name),
        ],
        rows.map(row => {
          const profile = profiles.find(item => item.userId === row.userId);
          return Object.fromEntries([
            ...columns.map(([en, ar, value]) => [
              title(en, ar),
              value(row.details),
            ]),
            ...personal.map(([name, field]) => [name, profile?.[field] ?? ""]),
          ]);
        })
      );
      await audit(
        scope,
        input.month,
        "payroll.exported",
        { month: input.month, employees: rows.length },
        "Salaries downloaded"
      );
      return {
        filename: `salaries-${input.month.slice(0, 7)}.xlsx`,
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        content,
      };
    }),

  /** One approved payslip: anyone's for who prepares them, otherwise only your own. */
  slip: tenantRoleProcedure(everyone)
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const [slip] = await (
        await database()
      )
        .select({
          month: payrollRuns.month,
          status: payrollRuns.status,
          userId: payrollItems.userId,
          details: payrollItems.details,
          company: tenants.legalName,
        })
        .from(payrollItems)
        .innerJoin(payrollRuns, eq(payrollItems.runId, payrollRuns.id))
        .innerJoin(tenants, eq(payrollItems.tenantId, tenants.id))
        .where(
          and(
            eq(payrollItems.id, input.id),
            eq(payrollItems.tenantId, scope.tenantId)
          )
        );
      const mayRead =
        slip?.userId === scope.userId ||
        (preparers as readonly string[]).includes(scope.role);
      if (!slip || !mayRead) throw fail("Payslip not found", "NOT_FOUND");
      return slip;
    }),

  mine: tenantRoleProcedure(everyone).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    return (await database())
      .select({
        id: payrollItems.id,
        month: payrollRuns.month,
        net: payrollItems.net,
      })
      .from(payrollItems)
      .innerJoin(payrollRuns, eq(payrollItems.runId, payrollRuns.id))
      .where(
        and(
          eq(payrollItems.tenantId, scope.tenantId),
          eq(payrollItems.userId, scope.userId),
          eq(payrollRuns.status, "approved")
        )
      )
      .orderBy(desc(payrollRuns.month));
  }),
});
