import { FormEvent, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Cell, DataTable } from "@/components/DataTable";
import { DayRange, thisMonth } from "@/components/DayRange";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { ReasonForm } from "@/components/ReasonForm";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { atNoon, isoDay } from "@/lib/days";
import { formatCurrency, formatDate, formatMoney } from "@/lib/locale";
import { downloadSheet } from "@/lib/sheet";
import { trpc } from "@/lib/trpc";
import { entrySources, entryText } from "./sources";

const newLine = () => ({
  key: crypto.randomUUID(),
  accountId: "",
  debit: "",
  credit: "",
});

function EntryForm({ onDone }: { onDone: () => void }) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const accounts = trpc.accounting.accounts.list.useQuery();
  const [date, setDate] = useState(isoDay());
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState(() => [newLine(), newLine()]);
  // Sending the same form twice repeats this id, so the server saves one entry.
  const requestId = useMemo(
    () => crypto.randomUUID(),
    [date, description, lines]
  );
  const create = trpc.accounting.entries.create.useMutation(
    saved("Saved in the accounts.", async () => {
      await utils.accounting.invalidate();
      onDone();
    })
  );
  const change = (key: string, patch: Partial<ReturnType<typeof newLine>>) =>
    setLines(current =>
      current.map(line => (line.key === key ? { ...line, ...patch } : line))
    );
  const total = (side: "debit" | "credit") =>
    lines.reduce((sum, line) => sum + Math.round(Number(line[side]) * 100), 0) /
    100;
  const balanced = total("debit") > 0 && total("debit") === total("credit");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({
      requestId,
      date,
      description,
      lines: lines.map(line => ({
        accountId: line.accountId,
        debit: Number(line.debit),
        credit: Number(line.credit),
      })),
    });
  };
  return (
    <Card>
      <CardContent className="p-5">
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
            <Field label="Date">
              <Input
                required
                type="date"
                value={date}
                onChange={event => setDate(event.target.value)}
              />
            </Field>
            <Field label="Description">
              <Input
                required
                minLength={3}
                value={description}
                onChange={event => setDescription(event.target.value)}
              />
            </Field>
          </div>
          {lines.map(line => (
            <div
              key={line.key}
              className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
            >
              <Field label="Account">
                <select
                  required
                  className={selectClass}
                  value={line.accountId}
                  onChange={event =>
                    change(line.key, { accountId: event.target.value })
                  }
                >
                  <option value="">{tr("Choose an account")}</option>
                  {accounts.data
                    ?.filter(account => account.status === "active")
                    .map(account => (
                      <option
                        key={account.id}
                        value={account.id}
                        data-i18n-dynamic="true"
                      >
                        {account.code} · {tr(account.name)}
                      </option>
                    ))}
                </select>
              </Field>
              {(["debit", "credit"] as const).map(side => (
                <Field key={side} label={side === "debit" ? "Debit" : "Credit"}>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line[side]}
                    onChange={event =>
                      change(line.key, {
                        debit: "",
                        credit: "",
                        [side]: event.target.value,
                      })
                    }
                  />
                </Field>
              ))}
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={tr("Remove line")}
                disabled={lines.length <= 2}
                onClick={() =>
                  setLines(current =>
                    current.filter(item => item.key !== line.key)
                  )
                }
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setLines(current => [...current, newLine()])}
            >
              {tr("Add a line")}
            </Button>
            <p className={balanced ? "" : "text-muted-foreground"}>
              {tr("Debit")} {formatMoney(total("debit"))} · {tr("Credit")}{" "}
              {formatMoney(total("credit"))}
            </p>
            <div className="flex gap-2">
              <Button disabled={!balanced || create.isPending}>
                {tr("Save entry")}
              </Button>
              <Button type="button" variant="outline" onClick={onDone}>
                {tr("Cancel")}
              </Button>
            </div>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function Journal({ role }: { role: string }) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const [range, setRange] = useState(thisMonth);
  const [adding, setAdding] = useState(false);
  const [reversing, setReversing] = useState<string | null>(null);
  const query = trpc.accounting.entries.list.useQuery(range, {
    placeholderData: previous => previous,
  });
  const reverse = trpc.accounting.entries.reverse.useMutation(
    saved("Correction recorded.", async () => {
      await utils.accounting.invalidate();
      setReversing(null);
    })
  );
  const data = query.data;
  return (
    <div className="space-y-4">
      {adding && <EntryForm onDone={() => setAdding(false)} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <DayRange value={range} onChange={setRange} />
        <div className="flex gap-2">
          {role !== "exec" && !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" />
              {tr("Write an entry")}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={!data?.entries.length}
            onClick={() =>
              downloadSheet(
                tr("Journal"),
                [
                  "Entry",
                  "Date",
                  "Source",
                  "Description",
                  "Account",
                  "Debit",
                  "Credit",
                ].map(tr),
                data!.entries.flatMap(entry =>
                  entry.lines.map(line => [
                    entry.entryNumber,
                    entry.entryDate,
                    tr(entrySources[entry.sourceType] ?? entry.sourceType),
                    entryText(tr, entry.description),
                    tr(line.accountName),
                    Number(line.debit),
                    Number(line.credit),
                  ])
                )
              )
            }
          >
            {tr("Download Excel")}
          </Button>
        </div>
      </div>
      {data?.more && (
        <p className="text-sm text-muted-foreground">
          {tr("Only the latest entries are shown. Choose fewer days.")}
        </p>
      )}
      <DataTable
        headers={["Entry", "What happened", "Account", "Debit", "Credit", ""]}
        empty={data?.entries.length === 0 && "No entries in these days."}
      >
        {data?.entries.map(entry => (
          <tr key={entry.id} className="align-top">
            <Cell className="font-medium">
              #{entry.entryNumber}
              <p className="text-xs font-normal text-muted-foreground">
                {formatDate(atNoon(entry.entryDate))}
              </p>
            </Cell>
            <Cell className="max-w-xs">
              {tr(entrySources[entry.sourceType] ?? entry.sourceType)}
              <p className="text-xs text-muted-foreground">
                <Name>{entryText(tr, entry.description)}</Name>
              </p>
            </Cell>
            <Cell>
              {entry.lines.map(line => (
                <p
                  key={line.id}
                  className={Number(line.credit) ? "ps-5" : undefined}
                >
                  <Name>{tr(line.accountName)}</Name>
                </p>
              ))}
            </Cell>
            {(["debit", "credit"] as const).map(side => (
              <Cell key={side} className="whitespace-nowrap">
                {entry.lines.map(line => (
                  <p key={line.id}>
                    {Number(line[side])
                      ? formatCurrency(line[side], data.currency)
                      : "\u00a0"}
                  </p>
                ))}
              </Cell>
            ))}
            <Cell>
              {reversing === entry.id ? (
                <ReasonForm
                  pending={reverse.isPending}
                  onCancel={() => setReversing(null)}
                  onConfirm={reason =>
                    reverse.mutate({ id: entry.id, date: isoDay(), reason })
                  }
                />
              ) : (
                entry.canReverse &&
                role !== "exec" && (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setReversing(entry.id)}
                    >
                      {tr("Reverse")}
                    </Button>
                  </div>
                )
              )}
            </Cell>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}
