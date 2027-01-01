import { useState } from "react";
import { Send } from "lucide-react";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { Name } from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatCurrency,
  formatDate,
  formatMonth,
  formatNumber,
} from "@/lib/locale";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import {
  metricInfo,
  type AccountKind,
  type Group,
} from "@shared/dataQuestions";
import type { Feature } from "@shared/features";

const suggestions: Array<{ ar: string; en: string; feature?: Feature }> = [
  {
    ar: "مين أكتر مندوب عمل زيارات الشهر ده؟",
    en: "Which rep made the most visits this month?",
    feature: "visits",
  },
  {
    ar: "مبيعات آخر 3 شهور حسب الصنف",
    en: "Sales in the last 3 months by product",
    feature: "sales",
  },
  {
    ar: "مين العملاء اللي عليهم فلوس؟",
    en: "Which customers owe us money?",
    feature: "sales",
  },
  {
    ar: "مين الدكاترة اللي محدش زارهم آخر شهرين؟",
    en: "Which doctors were not visited in the last 2 months?",
    feature: "visits",
  },
  {
    ar: "مصروفات السنة دي حسب البند",
    en: "Expenses this year by category",
    feature: "hr",
  },
  { ar: "كام عميل نشط حسب التخصص؟", en: "How many customers by specialty?" },
];

const groupTitles: Record<Group, string> = {
  month: "Month",
  rep: "Representative",
  customer: "Customer",
  product: "Product",
  tier: "Customer class",
  specialty: "Specialty",
  type: "Kind of customer",
  territory: "Territory",
  category: "Category",
  method: "Payment method",
};
const kindTitles: Record<AccountKind, string> = {
  hcp: "Doctors only",
  pharmacy: "Pharmacies only",
  hospital: "Hospitals only",
  distributor: "Distributors only",
  organization: "Organizations only",
};
const methodTitles: Record<string, string> = {
  cash: "Cash",
  cheque: "Cheque",
  bank_transfer: "Bank transfer",
  other: "Other",
};
const typeTitles: Record<string, string> = {
  hcp: "HCP / Doctor",
  pharmacy: "Pharmacy",
  hospital: "Hospital",
  distributor: "Distributor",
  organization: "Organization",
};

type Answer = RouterOutputs["analytics"]["ask"];

function AnswerView({ answer }: { answer: Answer }) {
  const { tr } = useLanguage();
  const { plan, rows, totals, found, names, unused } = answer;
  const info = metricInfo[plan.metric];
  const show = (row: { value: number; currency?: string }) =>
    row.currency
      ? formatCurrency(row.value, row.currency)
      : info.value === "percent"
        ? `${formatNumber(row.value)}%`
        : formatNumber(row.value);
  const label = (value: string | null) => {
    if (value === null) return tr("Not recorded");
    switch (plan.groupBy) {
      case "month":
        return formatMonth(`${value}-01`);
      case "tier":
        return value === "unclassified"
          ? tr("Unclassified")
          : value.toUpperCase();
      case "type":
        return tr(typeTitles[value] ?? value);
      case "method":
        return tr(methodTitles[value] ?? value);
      case "category":
        return tr(value);
      default:
        return value;
    }
  };
  // Each row is one customer, so its number would always be 1.
  const namesOnly =
    plan.metric === "not_visited" && plan.groupBy === "customer";
  const longest = (currency?: string) =>
    Math.max(
      ...rows.filter(row => row.currency === currency).map(row => row.value)
    );
  const about = [
    plan.period &&
      `${tr("From")} ${formatDate(plan.period.from, { timeZone: "UTC" })} ${tr("to")} ${formatDate(plan.period.to, { timeZone: "UTC" })}`,
    !plan.period && tr("As of now"),
    plan.accountType && tr(kindTitles[plan.accountType]),
    ...names.reps,
    ...names.products,
  ].filter(Boolean);
  return (
    <div data-testid="answer" className="mt-6 border-t pt-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h4 className="text-base font-medium">{tr(info.title)}</h4>
          <p className="mt-1 text-sm text-muted-foreground" data-i18n-dynamic>
            {about.join(" · ")}
          </p>
        </div>
        <div className="text-end">
          {totals.map(total => (
            <p
              key={total.currency ?? ""}
              className="text-2xl font-medium tabular-nums"
            >
              {show(total)}
            </p>
          ))}
        </div>
      </div>
      {answer.readBy === "ai" && (
        <p className="mt-3 text-sm text-muted-foreground">
          {tr(
            "The AI provider read this question. Check that the title and dates are what you meant."
          )}
        </p>
      )}
      {unused.length > 0 && (
        <p className="mt-3 text-sm text-warning">
          {tr("These words did not change the answer:")}{" "}
          <Name>{unused.join(tr(", "))}</Name>
        </p>
      )}
      {rows.length ? (
        <table className="mt-4 w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pe-3 text-start font-medium">
                {tr(groupTitles[plan.groupBy])}
              </th>
              {!namesOnly && (
                <>
                  <th className="hidden w-2/5 sm:table-cell" />
                  <th className="py-2 text-end font-medium">
                    {tr(
                      info.value === "money"
                        ? "Amount"
                        : info.value === "percent"
                          ? "Completed"
                          : "How many"
                    )}
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row, index) => (
              <tr key={index}>
                <td className="py-2 pe-3">
                  <Name>{label(row.label)}</Name>
                </td>
                {!namesOnly && (
                  <>
                    <td className="hidden sm:table-cell" aria-hidden>
                      <div
                        className="h-2 rounded-sm bg-primary"
                        style={{
                          width: `${Math.max(0, (row.value / (info.value === "percent" ? 100 : longest(row.currency))) * 100) || 0}%`,
                        }}
                      />
                    </td>
                    <td className="py-2 text-end tabular-nums">
                      {show(row)}
                      {row.planned !== undefined && (
                        <span className="block text-xs text-muted-foreground">
                          {formatNumber(row.done)} {tr("of")}{" "}
                          {formatNumber(row.planned)}
                        </span>
                      )}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          {tr("No records match this question.")}
        </p>
      )}
      {found > rows.length && (
        <p className="mt-3 text-xs text-muted-foreground" data-i18n-dynamic>
          {tr("Showing {shown} of {found}. The total counts all of them.")
            .replace("{shown}", formatNumber(rows.length))
            .replace("{found}", formatNumber(found))}
        </p>
      )}
    </div>
  );
}

/** A question in the person's own words, answered by one of the fixed reports. */
export default function AskData() {
  const has = useFeatures();
  const { tr, language } = useLanguage();
  const [question, setQuestion] = useState("");
  const ask = trpc.analytics.ask.useMutation();
  const send = (text: string) => {
    setQuestion(text);
    if (text.trim().length >= 3 && !ask.isPending)
      ask.mutate({ question: text });
  };
  return (
    <Card>
      <CardContent className="p-5">
        <form
          className="flex gap-2"
          onSubmit={event => {
            event.preventDefault();
            send(question);
          }}
        >
          <Input
            dir="auto"
            required
            minLength={3}
            maxLength={500}
            aria-label={tr("Your question")}
            placeholder={tr("Write your question in Arabic or English")}
            value={question}
            onChange={event => setQuestion(event.target.value)}
          />
          <Button disabled={ask.isPending}>
            <Send className="h-4 w-4 rtl:-scale-x-100" />
            {tr("Ask")}
          </Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2" data-i18n-dynamic>
          {suggestions
            .filter(item => !item.feature || has(item.feature))
            .map(item => (
              <Button
                key={item.en}
                type="button"
                size="sm"
                variant="outline"
                className="h-auto whitespace-normal py-1.5 text-start font-normal"
                onClick={() => send(item[language])}
              >
                {item[language]}
              </Button>
            ))}
        </div>
        {ask.error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {tr(ask.error.message)}
          </p>
        )}
        {ask.data && !ask.isPending && <AnswerView answer={ask.data} />}
      </CardContent>
    </Card>
  );
}
