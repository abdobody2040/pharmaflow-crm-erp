import { ReactNode, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Link } from "wouter";
import { ageLabels } from "@/components/sales/CustomerBalances";
import { Name } from "@/components/sales/parts";
import { selectClass } from "@/components/FormField";
import { Stat } from "@/components/Page";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import type { CompanyCurrency } from "@shared/currency";

const periods = {
  1: "This month",
  3: "Last 3 months",
  12: "Last 12 months",
} as const;
type Months = keyof typeof periods;
const collectedColor = "#c9822b";

/** Names with an amount, each with a bar of its share of the largest one. */
function Ranking({
  title,
  empty,
  currency,
  rows,
}: {
  title: string;
  empty: string;
  currency: string;
  rows: { key: string; name: ReactNode; amount: number; note?: string }[];
}) {
  const { tr } = useLanguage();
  const largest = Math.max(...rows.map(row => row.amount), 0);
  return (
    <Card>
      <CardContent className="p-5">
        <h3 className="text-base font-medium">{tr(title)}</h3>
        {rows.length ? (
          <ul className="mt-4 space-y-3 text-sm">
            {rows.map(row => (
              <li key={row.key}>
                <div className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">{row.name}</span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {formatCurrency(row.amount, currency)}
                  </span>
                </div>
                {row.note && (
                  <p className="text-xs text-muted-foreground">{row.note}</p>
                )}
                <div aria-hidden className="mt-1.5 h-1.5 rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{
                      width: `${largest > 0 ? Math.max((row.amount / largest) * 100, 0) : 0}%`,
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">{tr(empty)}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function SalesSummary() {
  const { language, tr } = useLanguage();
  const [months, setMonths] = useState<Months>(1);
  const [chosen, setChosen] = useState<CompanyCurrency>();
  const query = trpc.sales.dashboard.useQuery(
    { months, currency: chosen },
    { placeholderData: previous => previous }
  );
  const data = query.data;
  if (query.error)
    return (
      <p className="text-sm text-destructive">{tr(query.error.message)}</p>
    );
  if (!data)
    return <p className="text-sm text-muted-foreground">{tr("Loading…")}</p>;
  const { currency } = data;
  const money = (value: string | number) => formatCurrency(value, currency);
  const monthName = (month: string) =>
    formatDate(`${month}-15T12:00:00`, {
      dateStyle: undefined,
      month: "short",
      year: "2-digit",
    });
  const chart = data.months.map(row => ({
    ...row,
    label: monthName(row.month),
  }));
  const tick = { fontSize: 12, fill: "var(--muted-foreground)" };
  const none = "No sales in this period.";
  return (
    <div className="space-y-5">
      <div className="flex max-w-md gap-3">
        <select
          aria-label={tr("Period")}
          className={selectClass}
          value={months}
          onChange={event => setMonths(Number(event.target.value) as Months)}
        >
          {Object.entries(periods).map(([value, label]) => (
            <option key={value} value={value}>
              {tr(label)}
            </option>
          ))}
        </select>
        {data.currencies.length > 1 && (
          <select
            aria-label={tr("Currency")}
            className={selectClass}
            value={currency}
            onChange={event => setChosen(event.target.value as CompanyCurrency)}
          >
            {data.currencies.map(code => (
              <option key={code}>{code}</option>
            ))}
          </select>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={tr("Net sales before tax")} value={money(data.netSales)} />
        <Stat label={tr("Collected")} value={money(data.collected)} />
        <Stat label={tr("Left to collect")} value={money(data.debt.owed)} />
        <Stat label={tr("Late amount")} value={money(data.debt.late)} />
      </div>
      <Card>
        <CardContent className="p-5">
          <h3 className="text-base font-medium">
            {tr("Sales and collections by month")}
          </h3>
          <div className="mt-5 h-64" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} barGap={2}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="label"
                  reversed={language === "ar"}
                  tickLine={false}
                  axisLine={false}
                  tick={tick}
                />
                <YAxis
                  orientation={language === "ar" ? "right" : "left"}
                  width={56}
                  tickLine={false}
                  axisLine={false}
                  tick={tick}
                  tickFormatter={value =>
                    formatNumber(value, { notation: "compact" })
                  }
                />
                <Tooltip
                  cursor={{ fill: "var(--muted)" }}
                  formatter={value => money(Number(value))}
                  labelStyle={{ color: "var(--foreground)" }}
                  itemStyle={{ color: "var(--foreground)" }}
                />
                <Legend
                  iconType="circle"
                  iconSize={8}
                  formatter={value => (
                    <span className="text-xs text-muted-foreground">
                      {value}
                    </span>
                  )}
                />
                <Bar
                  dataKey="sales"
                  name={tr("Net sales before tax")}
                  fill="var(--primary)"
                  maxBarSize={20}
                  isAnimationActive={false}
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="collected"
                  name={tr("Collected")}
                  fill={collectedColor}
                  maxBarSize={20}
                  isAnimationActive={false}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              {tr("Show as a table")}
            </summary>
            <table className="mt-3 w-full max-w-lg">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  {["Month", "Net sales before tax", "Collected"].map(name => (
                    <th key={name} className="py-1.5 text-start">
                      {tr(name)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {chart.map(row => (
                  <tr key={row.month}>
                    <td className="py-1.5">{row.label}</td>
                    <td>{money(row.sales)}</td>
                    <td>{money(row.collected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </CardContent>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Ranking
          title="Top customers"
          empty={none}
          currency={currency}
          rows={data.customers.map(row => ({
            key: row.id,
            amount: Number(row.net),
            name: (
              <Link
                href={`/crm/accounts/${row.id}`}
                className="hover:underline"
              >
                <Name>{row.name}</Name>
              </Link>
            ),
          }))}
        />
        <Ranking
          title="Top products"
          empty={none}
          currency={currency}
          rows={data.products.map(row => ({
            key: row.name,
            amount: Number(row.net),
            name: <Name>{row.name}</Name>,
            note: `${formatNumber(row.quantity)} ${tr("units")}`,
          }))}
        />
        <Ranking
          title="Sales by employee"
          empty={none}
          currency={currency}
          rows={data.sellers.map(row => ({
            key: row.id,
            amount: Number(row.net),
            name: <Name>{row.name}</Name>,
          }))}
        />
        <Ranking
          title="Open debt by age"
          empty="No customer owes anything."
          currency={currency}
          rows={
            data.debt.count
              ? data.debt.buckets.map((amount, index) => ({
                  key: String(index),
                  amount: Number(amount),
                  name: tr(ageLabels[index]),
                }))
              : []
          }
        />
      </div>
    </div>
  );
}
