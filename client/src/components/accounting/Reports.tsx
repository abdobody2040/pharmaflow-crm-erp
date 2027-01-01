import { ReactNode, useState } from "react";
import { Cell, DataTable } from "@/components/DataTable";
import { DayRange, thisMonth, type Range } from "@/components/DayRange";
import { Field } from "@/components/FormField";
import { Name } from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { isoDay } from "@/lib/days";
import { formatCurrency, formatNumber } from "@/lib/locale";
import { downloadSheet } from "@/lib/sheet";
import { trpc } from "@/lib/trpc";

type Row = { label: string; amount: string; strong?: boolean; heading?: false };
type Heading = { label: string; heading: true };
const total = (label: string, amount: string): Row => ({
  label,
  amount,
  strong: true,
});
const items = (rows: { name: string; amount: string }[]): Row[] =>
  rows.map(row => ({ label: row.name, amount: row.amount }));
const heading = (label: string): Heading => ({ label, heading: true });

/** A report that reads from top to bottom, with its totals in line. */
function Sheet({
  title,
  currency,
  rows,
  note,
}: {
  title: string;
  currency: string;
  rows: (Row | Heading)[];
  note?: ReactNode;
}) {
  const { tr } = useLanguage();
  return (
    <Card className="max-w-3xl">
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-medium">{tr(title)}</h2>
          <div className="flex gap-2 print:hidden">
            <Button variant="outline" onClick={() => window.print()}>
              {tr("Print")}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                downloadSheet(
                  tr(title),
                  [tr("Item"), `${tr("Amount")} (${currency})`],
                  rows.map(row => [
                    tr(row.label),
                    row.heading ? "" : Number(row.amount),
                  ])
                )
              }
            >
              {tr("Download Excel")}
            </Button>
          </div>
        </div>
        {note}
        <table className="mt-4 w-full text-sm">
          <tbody>
            {rows.map((row, index) =>
              row.heading ? (
                <tr key={index}>
                  <td
                    colSpan={2}
                    className="pb-1 pt-5 text-xs text-muted-foreground"
                  >
                    {tr(row.label)}
                  </td>
                </tr>
              ) : (
                <tr
                  key={index}
                  className={row.strong ? "border-t font-medium" : ""}
                >
                  <td className="py-2">
                    <Name>{tr(row.label)}</Name>
                  </td>
                  <td
                    className={`py-2 text-end tabular-nums ${row.strong && Number(row.amount) < 0 ? "text-destructive" : ""}`}
                  >
                    {formatCurrency(row.amount, currency)}
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

function Waiting({ products }: { products: string[] }) {
  const { tr } = useLanguage();
  if (!products.length) return null;
  return (
    <p className="mt-3 rounded-lg bg-warning-soft p-3 text-sm text-warning">
      {tr(
        "The cost of some products is not known, so the profit may look higher:"
      )}{" "}
      <Name>{products.join("، ")}</Name>
    </p>
  );
}

function ProfitLoss({ range }: { range: Range }) {
  const { data } = trpc.accounting.reports.profitLoss.useQuery(range);
  if (!data) return null;
  return (
    <Sheet
      title="Profit and loss"
      currency={data.currency}
      note={<Waiting products={data.waiting} />}
      rows={[
        heading("Sales"),
        ...items(data.sales),
        total("Net sales", data.salesTotal),
        heading("Cost of goods sold"),
        ...items(data.goods),
        total("Gross profit", data.gross),
        ...(data.otherIncome.length
          ? [heading("Other income"), ...items(data.otherIncome)]
          : []),
        heading("Expenses"),
        ...items(data.expenses),
        total("Total expenses", data.expensesTotal),
        total("Net profit", data.net),
      ]}
    />
  );
}

function BalanceSheet({ on }: { on: string }) {
  const { data } = trpc.accounting.reports.balanceSheet.useQuery({ on });
  if (!data) return null;
  return (
    <Sheet
      title="Balance sheet"
      currency={data.currency}
      note={<Waiting products={data.waiting} />}
      rows={[
        heading("What we have"),
        ...items(data.assets),
        total("Total assets", data.assetsTotal),
        heading("What we owe"),
        ...items(data.liabilities),
        total("Total liabilities", data.liabilitiesTotal),
        heading("Owners' money"),
        ...items(data.equity),
        { label: "Profit until this day", amount: data.profit },
        total("Total owners' money", data.equityTotal),
      ]}
    />
  );
}

function TrialBalance({ range }: { range: Range }) {
  const { tr } = useLanguage();
  const { data } = trpc.accounting.reports.trialBalance.useQuery(range);
  if (!data) return null;
  const headers = [
    "Number",
    "Account name",
    "Opening balance",
    "Debit",
    "Credit",
    "Closing balance",
  ];
  const money = (value: string) => formatCurrency(value, data.currency);
  /** Debit balances are plain and credit balances are named, so no minus signs appear. */
  const balance = (value: string) =>
    Number(value) < 0
      ? `${money(value.slice(1))} ${tr("credit side")}`
      : money(value);
  return (
    <div className="space-y-4">
      <Button
        variant="outline"
        onClick={() =>
          downloadSheet(
            tr("Trial balance"),
            headers.map(tr),
            data.rows.map(row => [
              row.code,
              tr(row.name),
              Number(row.opening),
              Number(row.debit),
              Number(row.credit),
              Number(row.closing),
            ])
          )
        }
      >
        {tr("Download Excel")}
      </Button>
      <DataTable
        headers={headers}
        empty={!data.rows.length && "No entries in these days."}
        footer={
          <tr>
            <Cell colSpan={3}>{tr("Total")}</Cell>
            <Cell>{money(data.debit)}</Cell>
            <Cell colSpan={2}>{money(data.credit)}</Cell>
          </tr>
        }
      >
        {data.rows.map(row => (
          <tr key={row.id}>
            <Cell>{row.code}</Cell>
            <Cell className="font-medium">
              <Name>{tr(row.name)}</Name>
            </Cell>
            <Cell>{balance(row.opening)}</Cell>
            <Cell>{money(row.debit)}</Cell>
            <Cell>{money(row.credit)}</Cell>
            <Cell>{balance(row.closing)}</Cell>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

function TaxReport({ range }: { range: Range }) {
  const { tr } = useLanguage();
  const { data } = trpc.accounting.reports.tax.useQuery(range);
  if (!data) return null;
  const side = (rows: typeof data.sales) =>
    rows.flatMap((row): Row[] => {
      if (row.taxRate === null)
        return Number(row.tax)
          ? [{ label: "Entered by hand", amount: row.tax }]
          : [];
      const rate = `${formatNumber(row.taxRate)}%`;
      return [
        { label: `${tr("Amount before tax at")} ${rate}`, amount: row.base },
        { label: `${tr("Tax at")} ${rate}`, amount: row.tax },
      ];
    });
  const due = Number(data.due);
  return (
    <Sheet
      title="Value added tax"
      currency={data.currency}
      note={
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {tr(
            "Figures to fill in the monthly return with. Review them with your accountant before filing; nothing is sent to the tax authority from here."
          )}
        </p>
      }
      rows={[
        heading("Sales after returns"),
        ...side(data.sales),
        total("Tax charged on sales", data.salesTax),
        heading("Purchases and expenses"),
        ...side(data.purchases),
        total("Tax paid on purchases", data.purchasesTax),
        total(
          due < 0 ? "Tax in our favour" : "Tax to pay",
          Math.abs(due).toFixed(2)
        ),
      ]}
    />
  );
}

const reports = {
  profit: "Profit and loss",
  balance: "Balance sheet",
  tax: "Value added tax",
  trial: "Trial balance",
} as const;

export function Reports() {
  const { tr } = useLanguage();
  const [report, setReport] = useState<keyof typeof reports>("profit");
  const [range, setRange] = useState(thisMonth);
  const [on, setOn] = useState(isoDay());
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 print:hidden">
        {(Object.keys(reports) as (keyof typeof reports)[]).map(value => (
          <Button
            key={value}
            variant={report === value ? "default" : "outline"}
            aria-pressed={report === value}
            onClick={() => setReport(value)}
          >
            {tr(reports[value])}
          </Button>
        ))}
      </div>
      {report === "balance" ? (
        <div className="max-w-xs">
          <Field label="On">
            <Input
              type="date"
              value={on}
              onChange={event =>
                event.target.value && setOn(event.target.value)
              }
            />
          </Field>
        </div>
      ) : (
        <DayRange value={range} onChange={setRange} />
      )}
      {report === "profit" && <ProfitLoss range={range} />}
      {report === "balance" && <BalanceSheet on={on} />}
      {report === "tax" && <TaxReport range={range} />}
      {report === "trial" && <TrialBalance range={range} />}
    </div>
  );
}
