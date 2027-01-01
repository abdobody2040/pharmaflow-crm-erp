import { FormEvent, useState } from "react";
import { Plus } from "lucide-react";
import { ledgerAccountTypes, type LedgerAccountType } from "@shared/accounting";
import { Cell, DataTable } from "@/components/DataTable";
import { DayRange, thisMonth } from "@/components/DayRange";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { atNoon } from "@/lib/days";
import { formatCurrency, formatDate } from "@/lib/locale";
import { downloadSheet } from "@/lib/sheet";
import { RouterOutputs, trpc } from "@/lib/trpc";
import { entrySources, entryText } from "./sources";

type Account = RouterOutputs["accounting"]["accounts"]["list"][number];
export const typeNames: Record<LedgerAccountType, string> = {
  asset: "What we have",
  liability: "What we owe",
  equity: "Owners' money",
  income: "Income",
  expense: "Expenses",
};

function AccountForm({
  account,
  onDone,
}: {
  account?: Account;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  // Cash boxes and bank accounts are chosen here like any other kind of account.
  const [kind, setKind] = useState<string>(
    account?.moneyKind ?? account?.type ?? "expense"
  );
  const isMoney = kind === "cash" || kind === "bank";
  const save = trpc.accounting.accounts.save.useMutation(
    saved("Account saved.", async () => {
      await utils.accounting.invalidate();
      onDone();
    })
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name"));
    save.mutate({
      id: account?.id,
      code: String(form.get("code")),
      // An unchanged built-in name stays as it is stored, so it still follows the language.
      name: account && name === tr(account.name) ? account.name : name,
      type: isMoney ? "asset" : (kind as LedgerAccountType),
      moneyKind: isMoney ? kind : undefined,
      bankAccountNumber: String(form.get("number") ?? ""),
      status: (form.get("status") as Account["status"]) ?? "active",
    });
  };
  return (
    <Card>
      <CardContent className="p-5">
        <form
          onSubmit={submit}
          className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <Field label="Account kind">
            <select
              className={selectClass}
              value={kind}
              disabled={!!account}
              onChange={event => setKind(event.target.value)}
            >
              <option value="cash">{tr("Cash box")}</option>
              <option value="bank">{tr("Bank account")}</option>
              {ledgerAccountTypes.map(type => (
                <option key={type} value={type}>
                  {tr(typeNames[type])}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Account number">
            <Input
              name="code"
              required
              dir="ltr"
              maxLength={16}
              defaultValue={account?.code}
            />
          </Field>
          <Field label="Account name">
            <Input
              name="name"
              required
              minLength={2}
              defaultValue={account && tr(account.name)}
            />
          </Field>
          {kind === "bank" && (
            <Field label="Number at the bank">
              <Input
                name="number"
                dir="ltr"
                defaultValue={account?.bankAccountNumber ?? ""}
              />
            </Field>
          )}
          {account && !account.systemKey && (
            <Field label="Status">
              <select
                name="status"
                className={selectClass}
                defaultValue={account.status}
              >
                <option value="active">{tr("Active")}</option>
                <option value="archived">{tr("Archived")}</option>
              </select>
            </Field>
          )}
          <div className="flex gap-2">
            <Button disabled={save.isPending}>{tr("Save account")}</Button>
            <Button type="button" variant="outline" onClick={onDone}>
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Statement({
  accountId,
  onDone,
}: {
  accountId: string;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const [range, setRange] = useState(thisMonth);
  const query = trpc.accounting.accounts.statement.useQuery(
    { accountId, ...range },
    { placeholderData: previous => previous }
  );
  const data = query.data;
  if (!data) return null;
  const money = (value: string) => formatCurrency(value, data.currency);
  const balanceRow = (label: string, value: string) => (
    <tr className="font-medium">
      <Cell colSpan={4}>{tr(label)}</Cell>
      <Cell>{money(value)}</Cell>
    </tr>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-base font-medium">
          {tr("Account statement")}: <Name>{tr(data.account.name)}</Name>
        </h2>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() =>
              downloadSheet(
                tr("Account statement"),
                ["Date", "Description", "Debit", "Credit", "Balance"].map(tr),
                [
                  [
                    range.from,
                    tr("Opening balance"),
                    0,
                    0,
                    Number(data.opening),
                  ],
                  ...data.rows.map(row => [
                    row.date,
                    `${tr(entrySources[row.sourceType] ?? "")} ${entryText(tr, row.description)}`,
                    Number(row.debit),
                    Number(row.credit),
                    Number(row.balance),
                  ]),
                ]
              )
            }
          >
            {tr("Download Excel")}
          </Button>
          <Button variant="outline" onClick={onDone}>
            {tr("All accounts")}
          </Button>
        </div>
      </div>
      <DayRange value={range} onChange={setRange} />
      <DataTable
        headers={["Date", "What happened", "Debit", "Credit", "Balance"]}
      >
        {balanceRow("Opening balance", data.opening)}
        {data.rows.map(row => (
          <tr key={row.id}>
            <Cell>{formatDate(atNoon(row.date))}</Cell>
            <Cell>
              {tr(entrySources[row.sourceType] ?? row.sourceType)}
              <p className="text-xs text-muted-foreground">
                <Name>{entryText(tr, row.description)}</Name>
              </p>
            </Cell>
            <Cell>{Number(row.debit) ? money(row.debit) : ""}</Cell>
            <Cell>{Number(row.credit) ? money(row.credit) : ""}</Cell>
            <Cell className="font-medium">{money(row.balance)}</Cell>
          </tr>
        ))}
        {balanceRow("Closing balance", data.closing)}
      </DataTable>
    </div>
  );
}

export function Chart({ role, currency }: { role: string; currency: string }) {
  const { tr } = useLanguage();
  const accounts = trpc.accounting.accounts.list.useQuery();
  // "new", or the ID of the account being changed.
  const [editing, setEditing] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  if (reading)
    return <Statement accountId={reading} onDone={() => setReading(null)} />;
  return (
    <div className="space-y-4">
      {editing ? (
        <AccountForm
          key={editing}
          account={accounts.data?.find(account => account.id === editing)}
          onDone={() => setEditing(null)}
        />
      ) : (
        role !== "exec" && (
          <Button onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" />
            {tr("Add account")}
          </Button>
        )
      )}
      <DataTable headers={["Number", "Account name", "Kind", "Balance", ""]}>
        {accounts.data?.map(account => (
          <tr
            key={account.id}
            className={
              account.status === "archived" ? "text-muted-foreground" : ""
            }
          >
            <Cell>{account.code}</Cell>
            <Cell className="font-medium">
              <Name>{tr(account.name)}</Name>
              {account.bankAccountNumber && (
                <p
                  dir="ltr"
                  className="text-xs font-normal text-muted-foreground"
                >
                  {account.bankAccountNumber}
                </p>
              )}
            </Cell>
            <Cell>
              {tr(
                account.moneyKind === "cash"
                  ? "Cash box"
                  : account.moneyKind === "bank"
                    ? "Bank account"
                    : typeNames[account.type]
              )}
              {account.status === "archived" && ` · ${tr("Archived")}`}
            </Cell>
            <Cell>{formatCurrency(account.balance, currency)}</Cell>
            <Cell>
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReading(account.id)}
                >
                  {tr("Statement")}
                </Button>
                {role !== "exec" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing(account.id)}
                  >
                    {tr("Edit")}
                  </Button>
                )}
              </div>
            </Cell>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}
