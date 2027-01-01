import { FormEvent, useMemo, useState } from "react";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { Stat } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { atNoon, isoDay } from "@/lib/days";
import { formatCurrency, formatDate } from "@/lib/locale";
import { trpc } from "@/lib/trpc";

type Kind = "paid" | "received" | "moved";
const kinds: Record<Kind, { button: string; other: string }> = {
  paid: { button: "Money paid", other: "What it was for" },
  received: { button: "Money received", other: "Where it came from" },
  moved: { button: "Move between accounts", other: "To account" },
};
/** These follow sales, purchases and stock, so they are not offered for everyday money. */
const followed = [
  "receivable",
  "payable",
  "inventory",
  "transit",
  "notInvoiced",
  "chequesReceived",
  "chequesIssued",
  "inputTax",
  "sales",
  "salesReturns",
  "costOfSales",
  "priceDifference",
];

function MoneyForm({ kind, onDone }: { kind: Kind; onDone: () => void }) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const accounts = (trpc.accounting.accounts.list.useQuery().data ?? []).filter(
    account => account.status === "active"
  );
  const money = accounts.filter(account => account.moneyKind);
  const others =
    kind === "moved"
      ? money
      : accounts
          .filter(
            account =>
              !account.moneyKind && !followed.includes(account.systemKey ?? "")
          )
          // The usual choice comes first: expenses for a payment, income for a receipt.
          .sort((a, b) => {
            const usual = kind === "paid" ? "expense" : "income";
            return Number(b.type === usual) - Number(a.type === usual);
          });
  const [form, setForm] = useState({
    moneyAccountId: "",
    accountId: "",
    amount: "",
    taxRate: "0",
    date: isoDay(),
    description: "",
  });
  // Sending the same form twice repeats this id, so the server saves one entry.
  const requestId = useMemo(() => crypto.randomUUID(), [form]);
  const set =
    (field: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  const record = trpc.accounting.money.record.useMutation(
    saved("Saved in the accounts.", async () => {
      await utils.accounting.invalidate();
      onDone();
    })
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    record.mutate({
      ...form,
      requestId,
      kind,
      amount: Number(form.amount),
      taxRate: kind === "paid" ? Number(form.taxRate) : 0,
    });
  };
  const choose = (
    field: "moneyAccountId" | "accountId",
    options: typeof accounts
  ) => (
    <select
      required
      className={selectClass}
      value={form[field]}
      onChange={set(field)}
    >
      <option value="">{tr("Choose an account")}</option>
      {options.map(account => (
        <option key={account.id} value={account.id} data-i18n-dynamic="true">
          {tr(account.name)}
        </option>
      ))}
    </select>
  );
  return (
    <Card>
      <CardContent className="p-5">
        <form
          onSubmit={submit}
          className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <Field label={kind === "received" ? "Into account" : "From account"}>
            {choose("moneyAccountId", money)}
          </Field>
          <Field label={kinds[kind].other}>
            {choose("accountId", others)}
          </Field>
          <Field label={kind === "paid" ? "Amount with tax" : "Amount"}>
            <Input
              required
              type="number"
              min="0.01"
              step="0.01"
              value={form.amount}
              onChange={set("amount")}
            />
          </Field>
          {kind === "paid" && (
            <Field label="Tax % on a tax invoice">
              <Input
                required
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={form.taxRate}
                onChange={set("taxRate")}
              />
            </Field>
          )}
          <Field label="Date">
            <Input
              required
              type="date"
              value={form.date}
              onChange={set("date")}
            />
          </Field>
          <Field label="Description">
            <Input
              required
              minLength={3}
              value={form.description}
              onChange={set("description")}
            />
          </Field>
          <div className="flex gap-2">
            <Button disabled={record.isPending}>{tr("Save")}</Button>
            <Button type="button" variant="outline" onClick={onDone}>
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function ClosedDays({
  closedThrough,
  isAdmin,
}: {
  closedThrough: string | null;
  isAdmin: boolean;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const [day, setDay] = useState("");
  const close = trpc.accounting.period.close.useMutation(
    saved("Closed days saved.", () => utils.accounting.invalidate())
  );
  return (
    <Card>
      <CardContent className="p-5">
        <h2 className="text-base font-medium">{tr("Close a period")}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {closedThrough
            ? `${tr("Closed up to")} ${formatDate(atNoon(closedThrough))}`
            : tr("No days are closed.")}{" "}
          {tr(
            "Reports for closed days no longer change. Anything recorded late is entered on the first open day."
          )}
        </p>
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={event => {
            event.preventDefault();
            close.mutate({ through: day });
          }}
        >
          <Field label="Close up to">
            <Input
              required
              type="date"
              max={isoDay(-1)}
              value={day}
              onChange={event => setDay(event.target.value)}
            />
          </Field>
          <Button disabled={close.isPending}>{tr("Close")}</Button>
          {closedThrough && isAdmin && (
            <Button
              type="button"
              variant="outline"
              disabled={close.isPending}
              onClick={() => close.mutate({ through: null })}
            >
              {tr("Open all days")}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

export function AccountingOverview({ role }: { role: string }) {
  const { tr } = useLanguage();
  const query = trpc.accounting.overview.useQuery();
  const [recording, setRecording] = useState<Kind | null>(null);
  const keepsBooks = role !== "exec";
  if (!query.data)
    return (
      <p className="p-10 text-center text-muted-foreground">
        {tr(query.error?.message ?? "Loading…")}
      </p>
    );
  const data = query.data;
  const money = (value: string) => formatCurrency(value, data.currency);
  return (
    <div className="space-y-5">
      {!!data.waiting.length && (
        <p className="rounded-lg bg-warning-soft p-4 text-sm text-warning">
          {tr(
            "Some stock has no known cost, so it is not in the accounts yet. Set its cost on the Cost & Profit Margin screen:"
          )}{" "}
          <Name>{data.waiting.join("، ")}</Name>
        </p>
      )}
      {!!data.otherCurrencyInvoices && (
        <p className="rounded-lg bg-warning-soft p-4 text-sm text-warning">
          {tr(
            "Records in another currency are not in the accounts. Sales invoices left out:"
          )}{" "}
          {data.otherCurrencyInvoices}
        </p>
      )}
      {keepsBooks &&
        (recording ? (
          <MoneyForm
            key={recording}
            kind={recording}
            onDone={() => setRecording(null)}
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            {(Object.keys(kinds) as Kind[]).map(kind => (
              <Button
                key={kind}
                variant={kind === "paid" ? "default" : "outline"}
                onClick={() => setRecording(kind)}
              >
                {tr(kinds[kind].button)}
              </Button>
            ))}
          </div>
        ))}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.money.map(account => (
          <Stat
            key={account.id}
            label={<Name>{tr(account.name)}</Name>}
            value={money(account.balance)}
          />
        ))}
        <Stat label={tr("Customers owe us")} value={money(data.receivable)} />
        <Stat label={tr("We owe suppliers")} value={money(data.payable)} />
        <Stat
          label={tr("Cheques under collection")}
          value={money(data.chequesReceived)}
        />
        <Stat
          label={tr("Cheques not cashed yet")}
          value={money(data.chequesIssued)}
        />
        <Stat label={tr("Stock value")} value={money(data.stock)} />
        <Stat
          label={tr("Net profit this month")}
          value={money(data.month.net)}
        />
      </div>
      {keepsBooks && (
        <ClosedDays
          closedThrough={data.closedThrough}
          isAdmin={role === "admin"}
        />
      )}
    </div>
  );
}
