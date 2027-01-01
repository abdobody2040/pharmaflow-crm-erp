import { Link, useParams } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatMonth, formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";

type Line = { label: string; note?: string; amount: number; own?: boolean };

/** Rendered without the app menu, so the browser prints only the payslip. */
export default function PayslipPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { tr } = useLanguage();
  const query = trpc.payroll.slip.useQuery({ id }, { enabled: !!user });
  if (!query.data)
    return (
      <p className="p-10 text-center text-muted-foreground">
        {tr(query.error ? "Payslip not found" : "Loading…")}
      </p>
    );
  const { details, month, company, status } = query.data;
  const { adjustments } = details;
  const hours = (value: number) =>
    value ? `${formatNumber(value)} ${tr("hours")}` : "";
  const earned: Line[] = [
    { label: "Basic salary", amount: details.basic },
    ...details.allowances.map(item => ({
      label: item.name,
      amount: item.amount,
      own: true,
    })),
    {
      label: "Overtime",
      note: hours(adjustments.dayOvertime + adjustments.nightOvertime),
      amount: details.overtime,
    },
    { label: "Incentives", amount: details.incentives },
    ...adjustments.additions.map(item => ({
      label: item.name,
      amount: item.amount,
      own: true,
    })),
  ];
  const deducted: Line[] = [
    { label: "Social insurance", amount: details.insurance },
    { label: "Income tax", amount: details.tax },
    { label: "Martyrs fund", amount: details.martyrsFund },
    {
      label: "Penalties",
      note: `${formatNumber(adjustments.penaltyDays)} ${tr("days")}`,
      amount: details.penalty,
    },
    { label: "Loan instalment", amount: adjustments.loan },
    ...adjustments.deductions.map(item => ({
      label: item.name,
      amount: item.amount,
      own: true,
    })),
  ];
  const list = (title: string, lines: Line[], total: number) => (
    <section>
      <h2 className="border-b pb-2 text-base font-medium">{tr(title)}</h2>
      <dl className="divide-y">
        {lines
          .filter(line => line.amount)
          .map((line, index) => (
            <div key={index} className="flex justify-between gap-4 py-2">
              <dt data-i18n-dynamic="true">
                {line.own ? line.label : tr(line.label)}
                {line.note && (
                  <span className="text-muted-foreground"> ({line.note})</span>
                )}
              </dt>
              <dd className="tabular-nums" data-i18n-dynamic="true">
                {formatCurrency(line.amount, "EGP")}
              </dd>
            </div>
          ))}
        <div className="flex justify-between gap-4 py-2 font-medium">
          <dt>{tr("Total")}</dt>
          <dd className="tabular-nums" data-i18n-dynamic="true">
            {formatCurrency(total, "EGP")}
          </dd>
        </div>
      </dl>
    </section>
  );
  return (
    <main className="mx-auto max-w-3xl space-y-6 bg-card p-8 text-sm text-foreground">
      <div className="flex gap-2 print:hidden">
        <Button onClick={() => window.print()}>{tr("Print payslip")}</Button>
        <Button variant="outline" asChild>
          <Link href="/payroll">{tr("Back to salaries")}</Link>
        </Button>
      </div>
      <header className="flex justify-between gap-6 border-b pb-5">
        <div data-i18n-dynamic="true">
          <h1 className="text-xl font-medium">{company}</h1>
          <p className="mt-3 font-medium">{details.name}</p>
          <p>{details.department}</p>
        </div>
        <div className="text-end">
          <p className="text-xl font-medium">{tr("Payslip")}</p>
          <p data-i18n-dynamic="true">{formatMonth(month)}</p>
          <p>
            {tr("Paid days")}: {formatNumber(details.paidDays)}
          </p>
          {status === "cancelled" && (
            <p className="mt-2 text-lg font-medium text-destructive">
              {tr("Cancelled")}
            </p>
          )}
        </div>
      </header>
      <div className="grid gap-8 sm:grid-cols-2 print:grid-cols-2">
        {list("Pay", earned, details.gross)}
        {list("Deductions", deducted, details.gross - details.net)}
      </div>
      <div className="flex items-baseline justify-between border-t pt-4">
        <p className="text-base font-medium">{tr("Net pay")}</p>
        <p
          className="text-2xl font-medium tabular-nums"
          data-i18n-dynamic="true"
        >
          {formatCurrency(details.net, "EGP")}
        </p>
      </div>
      {details.insuredWage > 0 && (
        <p className="text-xs text-muted-foreground" data-i18n-dynamic="true">
          {tr("Insured wage")}: {formatCurrency(details.insuredWage, "EGP")} ·{" "}
          {tr("The company's insurance share")}:{" "}
          {formatCurrency(details.employerInsurance, "EGP")}
        </p>
      )}
    </main>
  );
}
