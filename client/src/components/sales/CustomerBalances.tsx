import { useState } from "react";
import { Link } from "wouter";
import { useFeatures } from "@/_core/hooks/useFeatures";
import {
  dayOf,
  DataTable,
  isoDay,
  Name,
  useSalesRefresh,
} from "@/components/sales/parts";
import { Field, selectClass } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";
import { whatsappNumber } from "@/lib/whatsapp";

type Balance = RouterOutputs["sales"]["balances"][number];

export const followUpChannels = {
  call: "Phone call",
  whatsapp: "WhatsApp",
  visit: "Visit",
  email: "Email",
  other: "Other",
} as const;
type Channel = keyof typeof followUpChannels;

export const ageLabels = [
  "Not due yet",
  "1–30 days late",
  "31–60 days late",
  "61–90 days late",
  "Over 90 days late",
];

function FollowUp({
  balance,
  onDone,
}: {
  balance: Balance;
  onDone: () => void;
}) {
  const { language, tr } = useLanguage();
  const refresh = useSalesRefresh();
  const [channel, setChannel] = useState<Channel>("call");
  const [note, setNote] = useState("");
  const [promisedDate, setPromisedDate] = useState("");
  const [nextFollowUpOn, setNext] = useState(isoDay(7));
  const options = refresh("Follow-up saved.");
  const save = trpc.sales.credit.followUp.useMutation({
    ...options,
    onSuccess: async () => {
      await options.onSuccess();
      onDone();
    },
  });
  const amount = formatCurrency(balance.late, balance.currency);
  const numbers = balance.lateInvoices.join("، ");
  const message =
    language === "ar"
      ? `السادة ${balance.name}، نذكركم بمبلغ ${amount} متأخر السداد عن فواتير رقم ${numbers}. برجاء السداد أو إبلاغنا بالموعد المناسب. شكراً لكم.`
      : `Dear ${balance.name}, this is a reminder that ${amount} is overdue on invoice(s) ${balance.lateInvoices.join(", ")}. Please pay, or tell us when you will. Thank you.`;
  const number = whatsappNumber(balance.phone);
  // Opening the message fills in the form; the person still sends it and saves the note.
  const opened = (used: Channel) => () => {
    setChannel(used);
    setNote(current => current || tr("Reminder message sent"));
  };
  return (
    <form
      className="grid gap-3 rounded-lg bg-muted p-4"
      onSubmit={event => {
        event.preventDefault();
        save.mutate({
          accountId: balance.accountId,
          channel,
          note,
          promisedDate: promisedDate || null,
          nextFollowUpOn,
        });
      }}
    >
      {Number(balance.late) > 0 && (
        <div className="space-y-2">
          <p className="text-sm" data-i18n-dynamic="true">
            {message}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {number ? (
              <Button size="sm" variant="outline" asChild>
                <a
                  href={`https://wa.me/${number}?text=${encodeURIComponent(message)}`}
                  target="_blank"
                  rel="noreferrer"
                  onClick={opened("whatsapp")}
                >
                  {tr("Open in WhatsApp")}
                </a>
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">
                {tr("The customer has no mobile number for WhatsApp.")}
              </span>
            )}
            {balance.email && (
              <Button size="sm" variant="outline" asChild>
                <a
                  href={`mailto:${encodeURIComponent(balance.email)}?subject=${encodeURIComponent(tr("Payment reminder"))}&body=${encodeURIComponent(message)}`}
                  onClick={opened("email")}
                >
                  {tr("Open in email")}
                </a>
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="How">
          <select
            className={selectClass}
            value={channel}
            onChange={event => setChannel(event.target.value as Channel)}
          >
            {Object.entries(followUpChannels).map(([value, label]) => (
              <option key={value} value={value}>
                {tr(label)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="What the customer said">
          <Input
            required
            minLength={2}
            value={note}
            onChange={event => setNote(event.target.value)}
          />
        </Field>
        <Field label="Promised to pay on">
          <Input
            type="date"
            value={promisedDate}
            onChange={event => {
              setPromisedDate(event.target.value);
              // The day after the promise is the time to check that it was kept.
              if (event.target.value >= isoDay(0)) {
                const next = new Date(dayOf(event.target.value));
                next.setDate(next.getDate() + 1);
                setNext(next.toLocaleDateString("en-CA"));
              }
            }}
          />
        </Field>
        <Field label="Remind me on">
          <Input
            required
            type="date"
            min={isoDay(1)}
            value={nextFollowUpOn}
            onChange={event => setNext(event.target.value)}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button disabled={save.isPending}>{tr("Save follow-up")}</Button>
        <Button type="button" variant="outline" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Who owes what, how late it is, and who should be asked for it today. */
export function CustomerBalances({ role }: { role: string }) {
  const { tr } = useLanguage();
  const withCredit = useFeatures()("creditControl");
  const balances = trpc.sales.balances.useQuery();
  const [onlyDue, setOnlyDue] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const due = balances.data?.filter(row => row.remindNow).length ?? 0;
  const rows = balances.data?.filter(row => !onlyDue || row.remindNow) ?? [];
  const canAsk = withCredit && role !== "exec";
  const headers = [
    "Customer",
    "Left to pay",
    ...ageLabels.slice(1),
    "Owed to the customer",
    ...(withCredit ? ["Next reminder"] : []),
  ];
  return (
    <div className="space-y-4">
      {withCredit && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={onlyDue}
            onChange={event => setOnlyDue(event.target.checked)}
          />
          {tr("Only customers to remind today")} ({formatNumber(due)})
        </label>
      )}
      <DataTable
        headers={headers}
        empty={
          !!balances.data &&
          !rows.length &&
          (onlyDue
            ? "No customer needs a reminder today."
            : "No customer owes anything.")
        }
      >
        {rows.map(row => {
          const key = `${row.accountId}:${row.currency}`;
          const over =
            row.creditLimit !== null &&
            Number(row.owed) - Number(row.credit) > Number(row.creditLimit);
          return [
            <tr key={key}>
              <td className="px-4 py-3 font-medium">
                <Link
                  href={`/crm/accounts/${row.accountId}`}
                  className="hover:underline"
                >
                  <Name>{row.name}</Name>
                </Link>
                <p className="text-xs font-normal text-muted-foreground">
                  {tr("Open invoices")}: {formatNumber(row.count)}
                </p>
              </td>
              <td className="px-4 py-3 font-medium">
                {formatCurrency(row.owed, row.currency)}
                {row.creditLimit !== null && (
                  <p
                    className={`text-xs font-normal ${over ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    {tr("Limit")}:{" "}
                    {formatCurrency(row.creditLimit, row.currency)}
                  </p>
                )}
              </td>
              {row.buckets.slice(1).map((amount, index) => (
                <td
                  key={index}
                  className={`px-4 py-3 ${Number(amount) ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {Number(amount) ? formatCurrency(amount, row.currency) : "—"}
                </td>
              ))}
              <td className="px-4 py-3">
                {Number(row.credit)
                  ? formatCurrency(row.credit, row.currency)
                  : "—"}
              </td>
              {withCredit && (
                <td className="px-4 py-3">
                  {row.remindNow ? (
                    <span className="block font-medium text-destructive">
                      {tr("Today")}
                    </span>
                  ) : row.nextFollowUpOn ? (
                    formatDate(dayOf(row.nextFollowUpOn))
                  ) : (
                    "—"
                  )}
                  {row.promisedDate && (
                    <p className="text-xs text-muted-foreground">
                      {tr("Promised")}: {formatDate(dayOf(row.promisedDate))}
                    </p>
                  )}
                  {canAsk && asking !== key && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      onClick={() => setAsking(key)}
                    >
                      {tr("Follow up")}
                    </Button>
                  )}
                </td>
              )}
            </tr>,
            asking === key && (
              <tr key={`${key}:form`}>
                <td colSpan={headers.length} className="p-3">
                  <FollowUp balance={row} onDone={() => setAsking(null)} />
                </td>
              </tr>
            ),
          ];
        })}
      </DataTable>
    </div>
  );
}
