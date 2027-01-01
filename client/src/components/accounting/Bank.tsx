import { useState } from "react";
import { toast } from "sonner";
import {
  guessColumns,
  maxStatementRows,
  readStatement,
  statementFields,
  type StatementColumns,
  type StatementField,
} from "@shared/bankStatement";
import { Cell, DataTable } from "@/components/DataTable";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { Stat } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { atNoon } from "@/lib/days";
import { formatCurrency, formatDate, formatMoney } from "@/lib/locale";
import { readRows } from "@/lib/sheet";
import { RouterOutputs, trpc } from "@/lib/trpc";
import { entrySources } from "./sources";

type Open = RouterOutputs["accounting"]["bank"]["open"];

const fieldNames: Record<StatementField, string> = {
  date: "Date",
  description: "Description",
  reference: "Reference number",
  moneyIn: "Money in (credit)",
  moneyOut: "Money out (debit)",
  amount: "Amount, below zero when it goes out",
};

function Import({ accountId }: { accountId: string }) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const [file, setFile] = useState<{
    rows: string[][];
    headerRow: number;
    columns: StatementColumns;
  } | null>(null);
  const add = trpc.accounting.bank.import.useMutation({
    onSuccess: async result => {
      toast.success(
        `${tr("Added")}: ${result.added} · ${tr("Matched")}: ${result.matched}${
          result.repeated
            ? ` · ${result.repeated} ${tr("were already here")}`
            : ""
        }`
      );
      setFile(null);
      await utils.accounting.invalidate();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const choose = async (chosen: File | undefined) => {
    setFile(null);
    if (!chosen) return;
    try {
      const rows = await readRows(chosen);
      const guess = guessColumns(rows);
      if (guess) setFile({ rows, ...guess });
      else
        toast.error(
          tr("No date and amount columns were found on the first sheet.")
        );
    } catch {
      toast.error(tr("This file could not be read. Save it as Excel or CSV."));
    }
  };
  const result = file && readStatement(file.rows, file.headerRow, file.columns);
  const tooMany = !!result && result.lines.length > maxStatementRows;
  return (
    <Card>
      <CardContent className="grid gap-4 p-5">
        <Field label="Statement file">
          <Input
            type="file"
            accept=".xlsx,.csv"
            onClick={event => (event.currentTarget.value = "")}
            onChange={event => choose(event.target.files?.[0])}
          />
        </Field>
        <p className="text-sm text-muted-foreground">
          {tr(
            "Download the statement from the bank's website as Excel or CSV. Lines that are already here are not added twice."
          )}
        </p>
        {file && result && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              {statementFields.map(field => (
                <Field key={field} label={fieldNames[field]}>
                  <select
                    className={selectClass}
                    value={file.columns[field]}
                    onChange={event =>
                      setFile({
                        ...file,
                        columns: {
                          ...file.columns,
                          [field]: Number(event.target.value),
                        },
                      })
                    }
                  >
                    <option value={-1}>{tr("Not in the file")}</option>
                    {file.rows[file.headerRow].map((heading, index) => (
                      <option
                        key={index}
                        value={index}
                        data-i18n-dynamic="true"
                      >
                        {heading || index + 1}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <DataTable
              headers={["Date", "Description", "Amount"]}
              empty={!result.lines.length && "No movements were read."}
            >
              {result.lines.slice(0, 5).map((line, index) => (
                <tr key={index}>
                  <Cell>{formatDate(atNoon(line.date))}</Cell>
                  <Cell>
                    <Name>
                      {[line.description, line.reference]
                        .filter(Boolean)
                        .join(" · ")}
                    </Name>
                  </Cell>
                  <Cell>
                    <span dir="ltr">{formatMoney(line.amount)}</span>
                  </Cell>
                </tr>
              ))}
            </DataTable>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                disabled={!result.lines.length || tooMany || add.isPending}
                onClick={() => add.mutate({ accountId, lines: result.lines })}
              >
                {tr("Add")} {result.lines.length} {tr("lines")}
              </Button>
              <Button variant="outline" onClick={() => setFile(null)}>
                {tr("Cancel")}
              </Button>
              {!!result.skipped && (
                <p className="text-sm text-muted-foreground">
                  {tr("Rows without a date or amount, left out")}:{" "}
                  {result.skipped}
                </p>
              )}
              {tooMany && (
                <p className="text-sm text-destructive">
                  {tr("The file is too long. Import fewer days at a time.")}
                </p>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Ways to settle a bank line nobody matched: pick our lines, or enter it now. */
function Settle({
  line,
  book,
  currency,
  mode,
  onDone,
}: {
  line: Open["open"][number];
  book: Open["book"];
  currency: string;
  mode: "match" | "enter";
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const accounts = trpc.accounting.accounts.list.useQuery();
  const [chosen, setChosen] = useState<string[]>([]);
  const [accountId, setAccountId] = useState("");
  const [description, setDescription] = useState(line.description);
  const options = saved("Bank line settled.", async () => {
    await utils.accounting.invalidate();
    onDone();
  });
  const match = trpc.accounting.bank.match.useMutation(options);
  const enter = trpc.accounting.bank.enter.useMutation(options);
  const cancel = (
    <Button type="button" variant="outline" onClick={onDone}>
      {tr("Cancel")}
    </Button>
  );
  if (mode === "enter")
    return (
      <form
        className="flex flex-wrap items-end justify-end gap-2"
        onSubmit={event => {
          event.preventDefault();
          enter.mutate({ lineId: line.id, accountId, description });
        }}
      >
        <Field label="Account">
          <select
            required
            className={selectClass}
            value={accountId}
            onChange={event => setAccountId(event.target.value)}
          >
            <option value="">{tr("Choose an account")}</option>
            {accounts.data
              ?.filter(
                account =>
                  account.status === "active" && account.id !== line.accountId
              )
              .map(account => (
                <option
                  key={account.id}
                  value={account.id}
                  data-i18n-dynamic="true"
                >
                  {tr(account.name)}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Description">
          <Input
            required
            minLength={3}
            value={description}
            onChange={event => setDescription(event.target.value)}
          />
        </Field>
        <Button disabled={enter.isPending}>{tr("Save")}</Button>
        {cancel}
      </form>
    );
  // Only lines in the same direction can add up to it.
  const candidates = book.filter(
    row => Number(row.amount) * Number(line.amount) > 0
  );
  const total =
    candidates
      .filter(row => chosen.includes(row.id))
      .reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) /
    100;
  return (
    <div className="grid gap-2">
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {candidates.map(row => (
          <label key={row.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={chosen.includes(row.id)}
              onChange={() =>
                setChosen(current =>
                  current.includes(row.id)
                    ? current.filter(id => id !== row.id)
                    : [...current, row.id]
                )
              }
            />
            <span>
              {formatDate(atNoon(row.date))} · <Name>{row.description}</Name> ·{" "}
              {formatCurrency(row.amount, currency)}
            </span>
          </label>
        ))}
        {!candidates.length && (
          <p className="text-sm text-muted-foreground">
            {tr("Nothing in the books can match it.")}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          disabled={
            !chosen.length || total !== Number(line.amount) || match.isPending
          }
          onClick={() =>
            match.mutate({ lineId: line.id, journalLineIds: chosen })
          }
        >
          {tr("Match")}
        </Button>
        {cancel}
        <span className="text-sm text-muted-foreground">
          {tr("Chosen")}: {formatCurrency(total, currency)}
        </span>
      </div>
    </div>
  );
}

function OpenLines({
  accountId,
  canChange,
}: {
  accountId: string;
  canChange: boolean;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const query = trpc.accounting.bank.open.useQuery({ accountId });
  const [settling, setSettling] = useState<{
    id: string;
    mode: "match" | "enter";
  } | null>(null);
  const unmatch = trpc.accounting.bank.unmatch.useMutation(
    saved("The match was removed.", () => utils.accounting.invalidate())
  );
  const again = trpc.accounting.bank.autoMatch.useMutation(
    saved("Matching finished.", () => utils.accounting.invalidate())
  );
  const data = query.data;
  if (!data) return null;
  const money = (value: string | number) =>
    formatCurrency(value, data.currency);
  const total = (rows: { amount: string }[]) =>
    rows.reduce((sum, row) => sum + Number(row.amount), 0);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={tr("Balance in our books")} value={money(data.balance)} />
        <Stat
          label={tr("On the statement, not in our books")}
          value={money(total(data.open))}
        />
        <Stat
          label={tr("In our books, not on the statement")}
          value={money(total(data.book))}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-medium">
          {tr("Bank lines that need you")}
        </h2>
        {canChange && !!data.open.length && (
          <Button
            variant="outline"
            disabled={again.isPending}
            onClick={() => again.mutate({ accountId })}
          >
            {tr("Match again")}
          </Button>
        )}
      </div>
      <DataTable
        headers={["Date", "Description", "Amount", ""]}
        empty={
          !data.open.length && "Every line on the statement is in our books."
        }
      >
        {data.open.map(line => (
          <tr key={line.id} className="align-top">
            <Cell>{formatDate(atNoon(line.lineDate))}</Cell>
            <Cell>
              <Name>{line.description}</Name>
              <p className="text-xs text-muted-foreground">
                <Name>{line.reference}</Name>
              </p>
            </Cell>
            <Cell className="font-medium">{money(line.amount)}</Cell>
            <Cell>
              {settling?.id === line.id ? (
                <Settle
                  line={line}
                  book={data.book}
                  currency={data.currency}
                  mode={settling.mode}
                  onDone={() => setSettling(null)}
                />
              ) : (
                canChange && (
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setSettling({ id: line.id, mode: "match" })
                      }
                    >
                      {tr("Choose the match")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setSettling({ id: line.id, mode: "enter" })
                      }
                    >
                      {tr("Enter in the books")}
                    </Button>
                  </div>
                )
              )}
            </Cell>
          </tr>
        ))}
      </DataTable>
      <h2 className="text-base font-medium">
        {tr("In our books, not on the statement")}
      </h2>
      <DataTable
        headers={["Date", "What happened", "Amount"]}
        empty={!data.book.length && "Nothing is waiting for the bank."}
      >
        {data.book.map(line => (
          <tr key={line.id}>
            <Cell>{formatDate(atNoon(line.date))}</Cell>
            <Cell>
              {tr(entrySources[line.sourceType] ?? line.sourceType)}
              <p className="text-xs text-muted-foreground">
                <Name>{line.description}</Name>
              </p>
            </Cell>
            <Cell className="font-medium">{money(line.amount)}</Cell>
          </tr>
        ))}
      </DataTable>
      {!!data.matched.length && (
        <>
          <h2 className="text-base font-medium">
            {tr("Latest matched lines")}
          </h2>
          <DataTable headers={["Date", "Description", "Amount", ""]}>
            {data.matched.map(line => (
              <tr key={line.id}>
                <Cell>{formatDate(atNoon(line.lineDate))}</Cell>
                <Cell>
                  <Name>{line.description}</Name>
                </Cell>
                <Cell>{money(line.amount)}</Cell>
                <Cell>
                  {canChange && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={unmatch.isPending}
                        onClick={() => unmatch.mutate({ lineId: line.id })}
                      >
                        {tr("Remove match")}
                      </Button>
                    </div>
                  )}
                </Cell>
              </tr>
            ))}
          </DataTable>
        </>
      )}
    </div>
  );
}

export function Bank({ role }: { role: string }) {
  const { tr } = useLanguage();
  const accounts = trpc.accounting.accounts.list.useQuery();
  const banks =
    accounts.data?.filter(
      account => account.moneyKind === "bank" && account.status === "active"
    ) ?? [];
  const [chosen, setChosen] = useState("");
  const accountId = chosen || banks[0]?.id;
  if (!accountId) return null;
  return (
    <div className="space-y-4">
      {banks.length > 1 && (
        <Field label="Bank account">
          <select
            className={`${selectClass} max-w-xs`}
            value={accountId}
            onChange={event => setChosen(event.target.value)}
          >
            {banks.map(account => (
              <option
                key={account.id}
                value={account.id}
                data-i18n-dynamic="true"
              >
                {tr(account.name)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {role !== "exec" && <Import key={accountId} accountId={accountId} />}
      <OpenLines
        key={`open-${accountId}`}
        accountId={accountId}
        canChange={role !== "exec"}
      />
    </div>
  );
}
