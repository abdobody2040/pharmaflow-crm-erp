import { ReactNode, useState } from "react";
import { Download, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Link } from "wouter";
import type { inferRouterOutputs } from "@trpc/server";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { badgeTone, PageHeader, Stat } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import { downloadFile } from "@/lib/download";
import {
  formatCurrency,
  formatDate,
  formatMonth,
  formatNumber,
} from "@/lib/locale";
import { useResult } from "@/lib/mutationResult";
import { trpc } from "@/lib/trpc";
import { periodAt } from "@shared/incentives";
import {
  figuresFor,
  insuranceKinds,
  noAdjustments,
  payWarnings,
  taxKinds,
  type Adjustments,
} from "@shared/payroll";
import type { AppRouter } from "../../../server/routers";

type Outputs = inferRouterOutputs<AppRouter>["payroll"];
type MonthData = Outputs["month"];
type Row = MonthData["rows"][number];
type Employee = Outputs["employees"][number];

const preparers = ["admin", "hr"];
const insuranceLabels: Record<(typeof insuranceKinds)[number], string> = {
  standard: "Insured",
  past_pension_age: "Insured, past the pension age",
  none: "Not insured",
};
const taxLabels: Record<(typeof taxKinds)[number], string> = {
  standard: "Main job, by the tax brackets",
  second_job: "Second job, 10%",
  none: "No tax deducted",
};

const Name = ({ children }: { children: ReactNode }) => (
  <span data-i18n-dynamic="true">{children}</span>
);
const Money = ({ value }: { value: number }) => (
  <Name>{formatCurrency(value, "EGP")}</Name>
);
const sum = (items: { amount: number }[]) =>
  items.reduce((total, item) => total + item.amount, 0);

const usePayrollResult = () => {
  const utils = trpc.useUtils();
  return useResult(async () => {
    await utils.payroll.invalidate();
    await utils.incentives.invalidate();
  });
};

type NamedAmount = {
  key: string;
  name: string;
  amount: string;
  taxable: boolean;
};
const named = (
  items: { name: string; amount: number; taxable?: boolean }[]
): NamedAmount[] =>
  items.map(item => ({
    key: crypto.randomUUID(),
    name: item.name,
    amount: String(item.amount),
    taxable: item.taxable ?? true,
  }));

/** Rows of a name and an amount, such as allowances or deductions. */
function NamedAmounts({
  title,
  addLabel,
  items,
  onChange,
  askTaxable = false,
}: {
  title: string;
  addLabel: string;
  items: NamedAmount[];
  onChange: (items: NamedAmount[]) => void;
  askTaxable?: boolean;
}) {
  const { tr } = useLanguage();
  const set = (key: string, change: Partial<NamedAmount>) =>
    onChange(
      items.map(item => (item.key === key ? { ...item, ...change } : item))
    );
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-secondary-foreground">
        {tr(title)}
      </legend>
      {items.map(item => (
        <div key={item.key} className="flex flex-wrap items-center gap-2">
          <Input
            required
            minLength={2}
            maxLength={80}
            className="min-w-40 flex-1"
            aria-label={`${tr(title)}: ${tr("Name")}`}
            placeholder={tr("Name")}
            value={item.name}
            onChange={event => set(item.key, { name: event.target.value })}
          />
          <Input
            required
            type="number"
            min="0.01"
            step="0.01"
            className="w-32"
            aria-label={`${tr(title)}: ${tr("Amount")}`}
            placeholder={tr("Amount")}
            value={item.amount}
            onChange={event => set(item.key, { amount: event.target.value })}
          />
          {askTaxable && (
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={item.taxable}
                onChange={event =>
                  set(item.key, { taxable: event.target.checked })
                }
              />
              {tr("Taxed")}
            </label>
          )}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={tr("Remove")}
            onClick={() => onChange(items.filter(row => row.key !== item.key))}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {items.length < 10 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            onChange(
              [...items, ...named([{ name: "", amount: 0 }])].map(item =>
                item.amount === "0" ? { ...item, amount: "" } : item
              )
            )
          }
        >
          <Plus className="h-4 w-4" />
          {tr(addLabel)}
        </Button>
      )}
    </fieldset>
  );
}

const sent = (items: NamedAmount[]) =>
  items.map(({ name, amount, taxable }) => ({
    name,
    amount: Number(amount),
    taxable,
  }));

function MonthEntries({
  month,
  row,
  onDone,
}: {
  month: string;
  row: Row;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const result = usePayrollResult();
  const saved = row.details.adjustments ?? noAdjustments;
  const numbers = {
    dayOvertime: ["Overtime hours, day (+35%)", "0.25", undefined],
    nightOvertime: ["Overtime hours, night (+70%)", "0.25", undefined],
    absentDays: ["Days absent without pay", "0.5", 31],
    penaltyDays: ["Penalty days, 5 at most", "0.5", 5],
    loan: ["Loan instalment", "0.01", undefined],
  } as const;
  type NumberField = keyof typeof numbers;
  const fields = Object.keys(numbers) as NumberField[];
  const [values, setValues] = useState(
    () =>
      Object.fromEntries(
        fields.map(field => [field, saved[field] ? String(saved[field]) : ""])
      ) as Record<NumberField, string>
  );
  const [additions, setAdditions] = useState(() => named(saved.additions));
  const [deductions, setDeductions] = useState(() => named(saved.deductions));
  const save = trpc.payroll.adjust.useMutation(
    result("Saved. The figures were calculated again.", onDone)
  );
  return (
    <form
      className="space-y-4 rounded-lg border bg-background p-4"
      onSubmit={event => {
        event.preventDefault();
        const entries: Adjustments = {
          ...(Object.fromEntries(
            fields.map(field => [field, Number(values[field] || 0)])
          ) as Record<NumberField, number>),
          additions: sent(additions),
          deductions: sent(deductions).map(({ taxable: _, ...item }) => item),
        };
        save.mutate({ userId: row.userId, month, entries });
      }}
    >
      <p className="text-sm text-muted-foreground">
        {tr(
          "Approved unpaid leave is taken off by itself. Do not enter it again as absence."
        )}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(field => {
          const [label, step, max] = numbers[field];
          return (
            <Field key={field} label={label}>
              <Input
                type="number"
                min="0"
                step={step}
                max={max}
                placeholder="0"
                value={values[field]}
                onChange={event =>
                  setValues({ ...values, [field]: event.target.value })
                }
              />
            </Field>
          );
        })}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <NamedAmounts
          title="Additions this month"
          addLabel="Add an amount"
          items={additions}
          onChange={setAdditions}
          askTaxable
        />
        <NamedAmounts
          title="Other deductions this month"
          addLabel="Add a deduction"
          items={deductions}
          onChange={setDeductions}
        />
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={save.isPending}>
          {tr("Save")}
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onDone}>
          {tr("Back")}
        </Button>
      </div>
    </form>
  );
}

function MonthTable({
  month,
  data,
  userId,
  role,
}: {
  month: string;
  data: MonthData;
  userId: number;
  role: string;
}) {
  const { tr } = useLanguage();
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[860px] text-start text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {[
                "Employee",
                "Days",
                "Salary",
                "Overtime, incentives and additions",
                "Insurance",
                "Tax",
                "Other deductions",
                "Net pay",
                "",
              ].map((header, index) => (
                <th key={index} className="px-4 py-3 text-start font-medium">
                  {tr(header)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.rows.map(row => {
              const { details } = row;
              const salary = details.basic + sum(details.allowances);
              const mayChange =
                !data.approvedAt && (role === "admin" || row.userId !== userId);
              return [
                <tr key={row.userId} className="align-top">
                  <td className="px-4 py-3 font-medium">
                    <Name>{details.name}</Name>
                    {details.warnings.map(warning => (
                      <p
                        key={warning}
                        className="mt-1 max-w-56 text-xs font-normal text-warning"
                      >
                        {tr(payWarnings[warning])}
                      </p>
                    ))}
                    {(data.sick as number[]).includes(row.userId) && (
                      <p className="mt-1 max-w-56 text-xs font-normal text-muted-foreground">
                        {tr(
                          "Has sick leave this month. It is paid in full unless you deduct it."
                        )}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Name>{formatNumber(details.paidDays)}</Name>
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Money value={salary} />
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Money value={details.gross - salary} />
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Money value={details.insurance} />
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Money value={details.tax} />
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Money
                      value={
                        details.martyrsFund +
                        details.penalty +
                        details.adjustments.loan +
                        sum(details.adjustments.deductions)
                      }
                    />
                  </td>
                  <td className="px-4 py-3 font-medium tabular-nums">
                    <Money value={details.net} />
                  </td>
                  <td className="px-4 py-3 text-end">
                    {row.itemId ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/payroll/slips/${row.itemId}`}>
                          {tr("Payslip")}
                        </Link>
                      </Button>
                    ) : (
                      mayChange &&
                      editing !== row.userId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditing(row.userId)}
                        >
                          {tr("Overtime and deductions")}
                        </Button>
                      )
                    )}
                  </td>
                </tr>,
                editing === row.userId && mayChange && (
                  <tr key={`${row.userId}-edit`}>
                    <td colSpan={9} className="px-4 pb-4">
                      <MonthEntries
                        month={month}
                        row={row}
                        onDone={() => setEditing(null)}
                      />
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
        {!data.rows.length && (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {tr("No salaries yet. Enter them in the Employees tab.")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Month({
  month,
  userId,
  role,
}: {
  month: string;
  userId: number;
  role: string;
}) {
  const { tr, language } = useLanguage();
  const result = usePayrollResult();
  const query = trpc.payroll.month.useQuery({ month });
  const approve = trpc.payroll.approve.useMutation(
    result("Salaries approved.")
  );
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = trpc.payroll.cancel.useMutation(
    result("Approval cancelled.", () => {
      setCancelling(false);
      setReason("");
    })
  );
  const download = trpc.payroll.export.useMutation({
    onSuccess: downloadFile,
    onError: error => toast.error(tr(error.message)),
  });
  if (query.error)
    return (
      <p className="text-sm text-destructive">{tr(query.error.message)}</p>
    );
  if (!query.data) return null;
  const { rows, missing, approvedAt, isLast, figuresKnown } = query.data;
  const total = (pick: (row: Row["details"]) => number) =>
    Number(rows.reduce((all, row) => all + pick(row.details), 0).toFixed(2));
  const net = total(row => row.net);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={tr("Net pay")} value={<Money value={net} />} />
        <Stat
          label={tr("Insurance, both shares")}
          value={
            <Money
              value={total(row => row.insurance + row.employerInsurance)}
            />
          }
        />
        <Stat
          label={tr("Salary tax")}
          value={<Money value={total(row => row.tax)} />}
        />
        <Stat
          label={tr("Cost to the company")}
          value={
            <Money value={total(row => row.gross + row.employerInsurance)} />
          }
        />
      </div>
      {!figuresKnown && (
        <p className="rounded-lg bg-warning-soft p-3 text-sm text-warning">
          {tr(
            "This year's insurance limits are not in the program yet, so last year's are used. Check them before you approve."
          )}
        </p>
      )}
      {missing.length > 0 && (
        <p className="rounded-lg bg-warning-soft p-3 text-sm text-warning">
          {tr("Not included, because their salary is not entered")}:{" "}
          <Name>{missing.map(person => person.name).join(tr(", "))}</Name>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Badge className={badgeTone(approvedAt ? "approved" : "pending")}>
          {tr(approvedAt ? "Approved" : "Waiting for approval")}
        </Badge>
        {approvedAt && (
          <span className="text-sm text-muted-foreground">
            {tr("Approved on")} <Name>{formatDate(approvedAt)}</Name>
          </span>
        )}
        {!approvedAt && role === "admin" && rows.length > 0 && (
          <Button
            size="sm"
            disabled={approve.isPending || query.isFetching}
            onClick={() => approve.mutate({ month, net })}
          >
            {tr("Approve salaries")}
          </Button>
        )}
        {approvedAt && (
          <Button
            size="sm"
            variant="outline"
            disabled={download.isPending}
            onClick={() =>
              download.mutate({ month, arabic: language === "ar" })
            }
          >
            <Download className="h-4 w-4" />
            {tr("Download Excel")}
          </Button>
        )}
        {isLast && role === "admin" && !cancelling && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setCancelling(true)}
          >
            {tr("Cancel approval")}
          </Button>
        )}
      </div>
      {cancelling && isLast && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={event => {
            event.preventDefault();
            cancel.mutate({ month, reason });
          }}
        >
          <Field label="Reason for cancelling">
            <Input
              required
              minLength={5}
              maxLength={500}
              value={reason}
              onChange={event => setReason(event.target.value)}
            />
          </Field>
          <Button disabled={cancel.isPending}>{tr("Confirm")}</Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setCancelling(false)}
          >
            {tr("Back")}
          </Button>
        </form>
      )}
      {!approvedAt && (
        <p className="text-sm text-muted-foreground">
          {tr(
            "Approval fixes the figures and shows each employee their payslip. Approved incentives are included; approved expenses are paid separately."
          )}
        </p>
      )}
      <MonthTable month={month} data={query.data} userId={userId} role={role} />
    </div>
  );
}

function Months({ userId, role }: { userId: number; role: string }) {
  const { tr } = useLanguage();
  const months = trpc.payroll.months.useQuery();
  const [chosen, setChosen] = useState("");
  if (!months.data) return null;
  const { open, approved } = months.data;
  const all = [...open, ...approved];
  const month = all.includes(chosen) ? chosen : all[0];
  return (
    <div className="space-y-5">
      <div className="max-w-xs">
        <Field label="Month">
          <select
            className={selectClass}
            value={month}
            onChange={event => setChosen(event.target.value)}
          >
            {all.map(start => (
              <option key={start} value={start} data-i18n-dynamic="true">
                {formatMonth(start)}
              </option>
            ))}
          </select>
        </Field>
        {!approved.length && (
          <p className="mt-2 text-sm text-muted-foreground">
            {tr(
              "Choose the first month to pay from here. The months after it are approved in order."
            )}
          </p>
        )}
      </div>
      <Month key={month} month={month} userId={userId} role={role} />
    </div>
  );
}

function EmployeeForm({
  employee,
  firstOpen,
  onDone,
}: {
  employee: Employee;
  /** The first month that a new salary can start from. */
  firstOpen: string;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const result = usePayrollResult();
  const { profile } = employee;
  const last = employee.salaries[0];
  const terms = last?.terms;
  const opening = profile?.opening;
  const [values, setValues] = useState({
    startDate:
      profile?.startDate ??
      (employee.hireDate
        ? new Date(employee.hireDate).toISOString().slice(0, 10)
        : ""),
    lastDay: profile?.lastDay ?? "",
    nationalId: profile?.nationalId ?? "",
    insuranceNumber: profile?.insuranceNumber ?? "",
    bankAccount: profile?.bankAccount ?? "",
    fromMonth: (last && last.fromMonth > firstOpen
      ? last.fromMonth
      : firstOpen
    ).slice(0, 7),
    basic: terms ? String(terms.basic) : "",
    insurance: terms?.insurance ?? ("standard" as const),
    insuredWage: terms?.insuredWage ? String(terms.insuredWage) : "",
    tax: terms?.tax ?? ("standard" as const),
    openingYear: String(opening?.year ?? firstOpen.slice(0, 4)),
    openingDays: opening ? String(opening.days) : "",
    openingTaxable: opening ? String(opening.taxable) : "",
    openingTax: opening ? String(opening.tax) : "",
  });
  const [allowances, setAllowances] = useState(() =>
    named(terms?.allowances ?? [])
  );
  const save = trpc.payroll.saveEmployee.useMutation(
    result("Salary details saved.", onDone)
  );
  type Key = keyof typeof values;
  const input = (key: Key, props: React.ComponentProps<typeof Input> = {}) => (
    <Input
      {...props}
      value={values[key]}
      onChange={event => setValues({ ...values, [key]: event.target.value })}
    />
  );
  const money = { type: "number", min: "0.01", step: "0.01" };
  const limits = figuresFor(`${values.fromMonth || firstOpen.slice(0, 7)}-01`);
  return (
    <form
      className="space-y-5"
      onSubmit={event => {
        event.preventDefault();
        save.mutate({
          userId: employee.id,
          startDate: values.startDate,
          lastDay: values.lastDay || null,
          nationalId: values.nationalId,
          insuranceNumber: values.insuranceNumber,
          bankAccount: values.bankAccount,
          opening: values.openingDays
            ? {
                year: Number(values.openingYear),
                days: Number(values.openingDays),
                taxable: Number(values.openingTaxable || 0),
                tax: Number(values.openingTax || 0),
              }
            : null,
          fromMonth: `${values.fromMonth}-01`,
          terms: {
            basic: Number(values.basic),
            allowances: sent(allowances).map(({ taxable: _, ...item }) => item),
            insurance: values.insurance,
            insuredWage:
              values.insurance === "none" ? null : Number(values.insuredWage),
            tax: values.tax,
          },
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Basic salary a month">
          {input("basic", { ...money, required: true })}
        </Field>
        <Field label="This salary starts from">
          {input("fromMonth", {
            type: "month",
            required: true,
            min: "2026-01",
          })}
        </Field>
        <Field label="Income tax">
          <select
            className={selectClass}
            value={values.tax}
            onChange={event =>
              setValues({
                ...values,
                tax: event.target.value as (typeof taxKinds)[number],
              })
            }
          >
            {taxKinds.map(kind => (
              <option key={kind} value={kind}>
                {tr(taxLabels[kind])}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Social insurance">
          <select
            className={selectClass}
            value={values.insurance}
            onChange={event =>
              setValues({
                ...values,
                insurance: event.target
                  .value as (typeof insuranceKinds)[number],
              })
            }
          >
            {insuranceKinds.map(kind => (
              <option key={kind} value={kind}>
                {tr(insuranceLabels[kind])}
              </option>
            ))}
          </select>
        </Field>
        {values.insurance !== "none" && (
          <div>
            <Field label="Insured wage">
              {input("insuredWage", { ...money, required: true })}
            </Field>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr(
                "As registered with the insurance authority. The law's limits"
              )}
              :{" "}
              <Name>
                {formatNumber(limits.insuredWageMin)} –{" "}
                {formatNumber(limits.insuredWageMax)}
              </Name>
            </p>
          </div>
        )}
      </div>
      <NamedAmounts
        title="Monthly allowances"
        addLabel="Add an allowance"
        items={allowances}
        onChange={setAllowances}
      />
      <div className="grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="First working day">
          {input("startDate", { type: "date", required: true })}
        </Field>
        <Field label="Last working day, if the employee left">
          {input("lastDay", { type: "date", min: values.startDate })}
        </Field>
        <Field label="National ID">
          {input("nationalId", { maxLength: 32, dir: "ltr" })}
        </Field>
        <Field label="Insurance number">
          {input("insuranceNumber", { maxLength: 32, dir: "ltr" })}
        </Field>
        <Field label="Bank account">
          {input("bankAccount", { maxLength: 64, dir: "ltr" })}
        </Field>
      </div>
      <details className="border-t pt-4" open={!!opening}>
        <summary className="cursor-pointer text-sm font-medium">
          {tr("Salaries paid this year before using this screen")}
        </summary>
        <p className="mt-2 text-sm text-muted-foreground">
          {tr(
            "Tax is settled over the whole year. If the year's earlier months were paid outside this screen, enter their totals so the tax comes out right."
          )}
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Year">
            {input("openingYear", { type: "number", min: "2026", max: "2100" })}
          </Field>
          <Field label="Days worked, 30 a month">
            {input("openingDays", { type: "number", min: "1", max: "360" })}
          </Field>
          <Field label="Taxable pay after insurance">
            {input("openingTaxable", { ...money, min: "0" })}
          </Field>
          <Field label="Tax deducted">
            {input("openingTax", { ...money, min: "0" })}
          </Field>
        </div>
      </details>
      <div className="flex gap-2">
        <Button size="sm" disabled={save.isPending}>
          {tr("Save")}
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onDone}>
          {tr("Back")}
        </Button>
      </div>
    </form>
  );
}

function Employees({ userId, role }: { userId: number; role: string }) {
  const { tr } = useLanguage();
  const employees = trpc.payroll.employees.useQuery();
  const months = trpc.payroll.months.useQuery();
  const [editing, setEditing] = useState<number | null>(null);
  if (!employees.data || !months.data) return null;
  const lastApproved = months.data.approved[0];
  const current = periodAt(new Date(), "month");
  const firstOpen =
    months.data.open[0] ??
    (lastApproved && lastApproved >= current
      ? periodAt(new Date(Date.parse(lastApproved) + 45 * 86_400_000), "month")
      : current);
  return (
    <div className="space-y-3">
      {employees.data.map(employee => {
        const salary = employee.salaries[0];
        return (
          <Card key={employee.id}>
            <CardContent className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-medium">
                    <Name>{employee.name}</Name>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {salary ? (
                      <>
                        <Money
                          value={
                            salary.terms.basic + sum(salary.terms.allowances)
                          }
                        />{" "}
                        {tr("a month, from")}{" "}
                        <Name>{formatMonth(salary.fromMonth)}</Name>
                      </>
                    ) : (
                      tr("No salary entered")
                    )}
                    {employee.profile?.lastDay && (
                      <>
                        {" · "}
                        {tr("Left on")}{" "}
                        <Name>
                          {formatDate(`${employee.profile.lastDay}T12:00:00`)}
                        </Name>
                      </>
                    )}
                  </p>
                </div>
                {editing !== employee.id &&
                  (role === "admin" || employee.id !== userId) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(employee.id)}
                    >
                      {tr(salary ? "Change salary" : "Enter salary")}
                    </Button>
                  )}
              </div>
              {editing === employee.id ? (
                <EmployeeForm
                  employee={employee}
                  firstOpen={firstOpen}
                  onDone={() => setEditing(null)}
                />
              ) : (
                employee.salaries.length > 1 && (
                  <p className="text-xs text-muted-foreground">
                    {tr("Earlier salaries")}:{" "}
                    <Name>
                      {employee.salaries
                        .slice(1, 5)
                        .map(
                          row =>
                            `${formatCurrency(row.terms.basic + sum(row.terms.allowances), "EGP")} (${formatMonth(row.fromMonth)})`
                        )
                        .join(" · ")}
                    </Name>
                  </p>
                )
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function MySlips() {
  const { tr } = useLanguage();
  const slips = trpc.payroll.mine.useQuery();
  if (!slips.data) return null;
  if (!slips.data.length)
    return (
      <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
        {tr("You have no payslips yet.")}
      </p>
    );
  return (
    <Card>
      <CardContent className="divide-y p-0">
        {slips.data.map(slip => (
          <div
            key={slip.id}
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <Name>{formatMonth(slip.month)}</Name>
            <div className="flex items-center gap-4">
              <span className="font-medium tabular-nums">
                <Money value={Number(slip.net)} />
              </span>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/payroll/slips/${slip.id}`}>{tr("Payslip")}</Link>
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export default function PayrollPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  if (!user) return null;
  if (!preparers.includes(user.role))
    return (
      <div className="space-y-6">
        <PageHeader
          title={tr("My payslips")}
          description={tr("Your salary for each month after it is approved.")}
        />
        <MySlips />
      </div>
    );
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Salaries")}
        description={tr(
          "Salaries with Egyptian social insurance and income tax, in Egyptian pounds."
        )}
      />
      <Tabs defaultValue="months" className="space-y-5">
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-muted p-1">
          <TabsTrigger value="months">{tr("Monthly salaries")}</TabsTrigger>
          <TabsTrigger value="employees">{tr("Employees")}</TabsTrigger>
          <TabsTrigger value="mine">{tr("My payslips")}</TabsTrigger>
        </TabsList>
        <TabsContent value="months">
          <Months userId={user.id} role={user.role} />
        </TabsContent>
        <TabsContent value="employees">
          <Employees userId={user.id} role={user.role} />
        </TabsContent>
        <TabsContent value="mine">
          <MySlips />
        </TabsContent>
      </Tabs>
    </div>
  );
}
