import { ReactNode, useMemo, useState } from "react";
import { Upload } from "lucide-react";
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
import { readSheet } from "@/lib/distributorSheet";
import {
  formatCurrency,
  formatDate,
  formatMonth,
  formatNumber,
} from "@/lib/locale";
import { useResult } from "@/lib/mutationResult";
import { trpc } from "@/lib/trpc";
import {
  guessColumns,
  maxUploadRows,
  nameKinds,
  readSalesRows,
  sheetFieldNames,
  sheetFields,
  type ColumnChoice,
  type NameKind,
} from "@shared/distributorSales";
import { nextPeriod, periodAt } from "@shared/incentives";
import type { AppRouter } from "../../../server/routers";
import { AccessDenied } from "./Tenants";

type Outputs = inferRouterOutputs<AppRouter>["distributorSales"];
type Comparison = Outputs["compare"];
type Figures = Comparison["totals"];

const readers = ["admin", "manager", "exec", "rep"];
const managers = ["admin", "manager"];

const Name = ({ children }: { children: ReactNode }) => (
  <span data-i18n-dynamic="true">{children}</span>
);

const useSalesResult = () => {
  const utils = trpc.useUtils();
  return useResult(() => utils.distributorSales.invalidate());
};

const recentMonths = () => {
  const current = periodAt(new Date(), "month");
  return Array.from({ length: 24 }, (_, index) =>
    nextPeriod(current, "month", -index)
  );
};

function MonthSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (month: string) => void;
}) {
  return (
    <Field label="Month">
      <select
        className={selectClass}
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        {recentMonths().map(month => (
          <option key={month} value={month} data-i18n-dynamic="true">
            {formatMonth(month)}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Growth against last month, or nothing when the two months cannot be compared. */
function Change({ row }: { row: Figures }) {
  const { tr } = useLanguage();
  if (row.previousUnits === null) return <>—</>;
  if (row.previousUnits <= 0) return <>{tr(row.units > 0 ? "New" : "—")}</>;
  const change = ((row.units - row.previousUnits) / row.previousUnits) * 100;
  return (
    <span
      dir="ltr"
      data-i18n-dynamic="true"
      className={change < 0 ? "text-destructive" : undefined}
    >
      {change > 0 && "+"}
      {formatNumber(change, { maximumFractionDigits: 0 })}%
    </span>
  );
}

type TableRow = Figures & { key: string; first: ReactNode };

function FiguresTable({
  firstTitle,
  rows,
  currency,
  empty,
  visitsTitle = "Visits",
}: {
  firstTitle: string;
  rows: TableRow[];
  currency: string | null;
  empty: string;
  visitsTitle?: string;
}) {
  const { tr } = useLanguage();
  const [all, setAll] = useState(false);
  const withValue = currency !== null && rows.some(row => row.value);
  const shown = all ? rows : rows.slice(0, 50);
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        {rows.length > 0 && (
          <table className="w-full min-w-[640px] text-start text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                {[
                  firstTitle,
                  visitsTitle,
                  "Units sold",
                  "Change from last month",
                  "Free units",
                  ...(withValue ? ["Sales value"] : []),
                ].map(header => (
                  <th key={header} className="px-4 py-3 text-start font-medium">
                    {tr(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map(row => (
                <tr key={row.key} className="align-top">
                  <td className="px-4 py-3">{row.first}</td>
                  <td className="px-4 py-3 tabular-nums">
                    <Name>{formatNumber(row.visits)}</Name>
                  </td>
                  <td className="px-4 py-3 font-medium tabular-nums">
                    <Name>{formatNumber(row.units)}</Name>
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Change row={row} />
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <Name>{formatNumber(row.free)}</Name>
                  </td>
                  {withValue && (
                    <td className="px-4 py-3 tabular-nums">
                      <Name>{formatCurrency(row.value, currency!)}</Name>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!rows.length && (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {tr(empty)}
          </p>
        )}
        {shown.length < rows.length && (
          <div className="border-t p-3 text-center">
            <Button size="sm" variant="outline" onClick={() => setAll(true)}>
              {tr("Show all")} (<Name>{formatNumber(rows.length)}</Name>)
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const customerGroups = {
  soldNotVisited: "Bought but not visited",
  visitedNotSold: "Visited but did not buy",
  both: "Visited and bought",
} as const;
type CustomerGroup = keyof typeof customerGroups;

function Results({ data, isRep }: { data: Comparison; isRep: boolean }) {
  const { tr } = useLanguage();
  const [group, setGroup] = useState<CustomerGroup>("soldNotVisited");
  const { currency } = data;
  const people = (names: string[]) =>
    names.length ? (
      <Name>{names.join(tr(", "))}</Name>
    ) : (
      tr("No representative")
    );
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label={tr("Units sold")}
          value={<Name>{formatNumber(data.totals.units)}</Name>}
        />
        <Stat
          label={tr("Visits")}
          value={<Name>{formatNumber(data.totals.visits)}</Name>}
        />
        <Stat
          label={tr("Bought but not visited")}
          value={
            <Name>{formatNumber(data.customers.soldNotVisited.length)}</Name>
          }
        />
      </div>
      {!data.comparable && (
        <p className="text-sm text-muted-foreground">
          {tr(
            "The change from last month appears when the same distributors have a file in both months."
          )}
        </p>
      )}
      {!isRep && data.unlinkedUnits !== 0 && (
        <p className="rounded-lg bg-warning-soft p-3 text-sm text-warning">
          <Name>{formatNumber(data.unlinkedUnits)}</Name>{" "}
          {tr(
            "units were sold to customers who are not linked to your list. Link them in the Names tab so they are compared with their visits."
          )}
        </p>
      )}
      <section className="space-y-3">
        <h2 className="text-base font-medium">{tr("By territory")}</h2>
        <FiguresTable
          firstTitle="Territory"
          currency={currency}
          empty="Nothing in this month."
          rows={data.territories.map(row => ({
            ...row,
            key: row.id ?? "none",
            first: (
              <>
                <p className="font-medium">
                  {row.name ? (
                    <Name>{row.name}</Name>
                  ) : (
                    tr("Without a territory")
                  )}
                </p>
                {row.id && (
                  <p className="text-xs text-muted-foreground">
                    {people(row.reps)}
                  </p>
                )}
              </>
            ),
          }))}
        />
      </section>
      {!isRep && (
        <section className="space-y-3">
          <h2 className="text-base font-medium">{tr("By representative")}</h2>
          <FiguresTable
            firstTitle="Representative"
            currency={currency}
            empty="Nothing in this month."
            rows={data.reps.map(row => ({
              ...row,
              key: String(row.id),
              first: (
                <>
                  <p className="font-medium">
                    <Name>{row.name}</Name>
                  </p>
                  {row.territoryMissing && (
                    <p className="max-w-64 text-xs text-warning">
                      {tr(
                        "The territory in the employee record does not match any territory, so no sales are counted."
                      )}
                    </p>
                  )}
                </>
              ),
            }))}
          />
        </section>
      )}
      <section className="space-y-3">
        <h2 className="text-base font-medium">{tr("By customer")}</h2>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(customerGroups) as CustomerGroup[]).map(key => (
            <Button
              key={key}
              size="sm"
              variant={group === key ? "default" : "outline"}
              aria-pressed={group === key}
              onClick={() => setGroup(key)}
            >
              {tr(customerGroups[key])} (
              <Name>{formatNumber(data.customers[key].length)}</Name>)
            </Button>
          ))}
        </div>
        <FiguresTable
          key={group}
          firstTitle="Customer"
          currency={currency}
          empty="No customers in this group."
          rows={data.customers[group].map(row => ({
            ...row,
            key: row.id,
            first: (
              <>
                <Link
                  className="font-medium hover:underline"
                  href={`/crm/accounts/${row.id}`}
                >
                  <Name>{row.name}</Name>
                </Link>
                {row.territory && (
                  <p className="text-xs text-muted-foreground">
                    <Name>{row.territory}</Name>
                  </p>
                )}
              </>
            ),
          }))}
        />
        <p className="text-xs text-muted-foreground">
          {tr(
            "Doctors do not buy from distributors, so their visits are counted in the territory, not in this table."
          )}
        </p>
      </section>
      <section className="space-y-3">
        <h2 className="text-base font-medium">{tr("By product")}</h2>
        <FiguresTable
          firstTitle="Product"
          visitsTitle="Visits that discussed it"
          currency={currency}
          empty="Nothing in this month."
          rows={data.products.map(row => ({
            ...row,
            key: row.name,
            first: (
              <span className="font-medium">
                <Name>{row.name}</Name>
              </span>
            ),
          }))}
        />
      </section>
    </div>
  );
}

function Compare({ isRep }: { isRep: boolean }) {
  const { tr } = useLanguage();
  const [month, setMonth] = useState(() => recentMonths()[1]);
  const [distributorId, setDistributorId] = useState("");
  const distributors = trpc.distributorSales.distributors.useQuery(undefined, {
    enabled: !isRep,
  });
  const query = trpc.distributorSales.compare.useQuery({
    month,
    distributorId: distributorId || null,
  });
  return (
    <div className="space-y-6">
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <MonthSelect value={month} onChange={setMonth} />
        {!isRep && (
          <Field label="Distributor">
            <select
              className={selectClass}
              value={distributorId}
              onChange={event => setDistributorId(event.target.value)}
            >
              <option value="">{tr("All distributors")}</option>
              {distributors.data?.map(row => (
                <option key={row.id} value={row.id} data-i18n-dynamic="true">
                  {row.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {query.error && (
        <p className="text-sm text-destructive">{tr(query.error.message)}</p>
      )}
      {query.data &&
        (query.data.hasFiles ? (
          <Results key={month} data={query.data} isRep={isRep} />
        ) : (
          <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            {tr("No distributor file for this month yet.")}
          </p>
        ))}
    </div>
  );
}

type Sheet = { name: string; cells: string[][] };

function UploadForm({ onDone }: { onDone: () => void }) {
  const { tr } = useLanguage();
  const result = useSalesResult();
  const distributors = trpc.distributorSales.distributors.useQuery();
  const files = trpc.distributorSales.files.list.useQuery();
  const [id] = useState(() => crypto.randomUUID() as string);
  const [distributorId, setDistributorId] = useState("");
  const [month, setMonth] = useState(() => recentMonths()[1]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [titleRow, setTitleRow] = useState(0);
  const [columns, setColumns] = useState<ColumnChoice | null>(null);
  const [replace, setReplace] = useState(false);
  const upload = trpc.distributorSales.files.upload.useMutation(
    result("File saved.", onDone)
  );
  const read = useMemo(
    () =>
      sheet && columns ? readSalesRows(sheet.cells, titleRow, columns) : null,
    [sheet, titleRow, columns]
  );
  const existing = files.data?.find(
    file =>
      file.distributorId === distributorId &&
      file.month === month &&
      file.status === "active"
  );
  const choose = async (file: File | undefined) => {
    if (!file) return;
    try {
      const cells = await readSheet(file);
      const guess = guessColumns(cells);
      setSheet({ name: file.name, cells });
      setTitleRow(guess.titleRow);
      setColumns(guess.columns);
    } catch {
      setSheet(null);
      toast.error(
        tr(
          "The file could not be read. Use an Excel file (.xlsx) of up to 100,000 rows."
        )
      );
    }
  };
  if (distributors.data && !distributors.data.length)
    return (
      <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
        {tr(
          "Add the distributor to your customers first, with the type Distributor."
        )}{" "}
        <Link className="text-primary underline" href="/crm/accounts">
          {tr("Open customers")}
        </Link>
      </p>
    );
  const titles = sheet?.cells[titleRow] ?? [];
  const missing =
    columns &&
    (columns.quantity < 0 ||
      (columns.productName < 0 && columns.productCode < 0));
  const units = read?.rows.reduce((sum, row) => sum + row.quantity, 0) ?? 0;
  const ready =
    read &&
    !missing &&
    !read.problems.length &&
    read.rows.length > 0 &&
    read.rows.length <= maxUploadRows &&
    distributorId &&
    (!existing || replace);
  return (
    <Card>
      <CardContent className="space-y-5 p-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Distributor">
            <select
              className={selectClass}
              value={distributorId}
              onChange={event => setDistributorId(event.target.value)}
            >
              <option value="">{tr("Choose a distributor")}</option>
              {distributors.data?.map(row => (
                <option key={row.id} value={row.id} data-i18n-dynamic="true">
                  {row.name}
                </option>
              ))}
            </select>
          </Field>
          <MonthSelect value={month} onChange={setMonth} />
          <Field label="Excel file for this month only">
            <Input
              type="file"
              accept=".xlsx"
              onChange={event => void choose(event.target.files?.[0])}
            />
          </Field>
        </div>
        {sheet && columns && (
          <>
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {tr(
                  "Check which column holds what. Units and the product are required; the customer or the area is needed to compare with visits."
                )}
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Row with the column titles">
                  <Input
                    type="number"
                    min="1"
                    max={sheet.cells.length}
                    value={titleRow + 1}
                    onChange={event => {
                      const row = Number(event.target.value) - 1;
                      if (row >= 0 && row < sheet.cells.length)
                        setTitleRow(row);
                    }}
                  />
                </Field>
                {sheetFieldNames.map(field => (
                  <Field key={field} label={sheetFields[field].label}>
                    <select
                      className={selectClass}
                      value={columns[field]}
                      onChange={event =>
                        setColumns({
                          ...columns,
                          [field]: Number(event.target.value),
                        })
                      }
                    >
                      <option value={-1}>{tr("Not in the file")}</option>
                      {titles.map((title, index) => (
                        <option
                          key={index}
                          value={index}
                          data-i18n-dynamic="true"
                        >
                          {title.trim() || `${tr("Column")} ${index + 1}`}
                        </option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
            </div>
            {missing && (
              <p className="text-sm text-warning">
                {tr(
                  "Choose the column for units and the column for the product."
                )}
              </p>
            )}
            {read && !missing && (
              <div className="space-y-1 text-sm">
                <p>
                  {tr("Total units in the file")}:{" "}
                  <span className="font-medium">
                    <Name>{formatNumber(units)}</Name>
                  </span>
                  . {tr("Compare it with the distributor's total.")}
                </p>
                <p className="text-muted-foreground">
                  {tr(
                    "Lines left out because they are totals or have no product"
                  )}
                  : <Name>{formatNumber(read.skipped)}</Name>
                </p>
                {read.problems.length > 0 && (
                  <p className="text-destructive">
                    {tr("These rows have text where a number should be")}:{" "}
                    <Name>
                      {read.problems.slice(0, 15).join(", ")}
                      {read.problems.length > 15 && " …"}
                    </Name>
                  </p>
                )}
                {read.rows.length > maxUploadRows && (
                  <p className="text-destructive">
                    {tr(
                      "The file has more than 60,000 lines for different customers and products, which is too many."
                    )}
                  </p>
                )}
              </div>
            )}
          </>
        )}
        {existing && (
          <label className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning">
            <input
              type="checkbox"
              className="mt-1"
              checked={replace}
              onChange={event => setReplace(event.target.checked)}
            />
            <span>
              {tr(
                "This month already has a file from this distributor. Replace it"
              )}
              {": "}
              <Name>{existing.fileName}</Name>
            </span>
          </label>
        )}
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={!ready || upload.isPending}
            onClick={() =>
              upload.mutate({
                id,
                distributorId,
                month,
                fileName: sheet!.name.slice(-255),
                replace,
                rows: read!.rows,
              })
            }
          >
            {tr("Save file")}
          </Button>
          <Button size="sm" variant="outline" onClick={onDone}>
            {tr("Back")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const fileStatus = {
  active: ["approved", "In use"],
  replaced: ["archived", "Replaced by a newer file"],
  cancelled: ["rejected", "Cancelled"],
} as const;

function Files({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const result = useSalesResult();
  const files = trpc.distributorSales.files.list.useQuery();
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const cancel = trpc.distributorSales.files.cancel.useMutation(
    result("File cancelled.", () => {
      setCancelling(null);
      setReason("");
    })
  );
  if (adding) return <UploadForm onDone={() => setAdding(false)} />;
  return (
    <div className="space-y-4">
      {canManage && (
        <Button size="sm" onClick={() => setAdding(true)}>
          <Upload className="h-4 w-4" />
          {tr("Add a distributor file")}
        </Button>
      )}
      {files.data?.length === 0 && (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {tr("No files yet.")}
        </p>
      )}
      {!!files.data?.length && (
        <Card>
          <CardContent className="divide-y p-0">
            {files.data.map(file => {
              const [tone, label] = fileStatus[file.status];
              return (
                <div key={file.id} className="space-y-3 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-medium">
                        <Name>
                          {file.distributor} · {formatMonth(file.month)}
                        </Name>
                      </p>
                      <p className="text-muted-foreground">
                        <Name>
                          {file.fileName} · {formatNumber(file.units)}{" "}
                          {tr("units")} · {formatDate(file.createdAt)}
                        </Name>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge className={badgeTone(tone)}>{tr(label)}</Badge>
                      {canManage &&
                        file.status === "active" &&
                        cancelling !== file.id && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setCancelling(file.id)}
                          >
                            {tr("Cancel file")}
                          </Button>
                        )}
                    </div>
                  </div>
                  {cancelling === file.id && (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={event => {
                        event.preventDefault();
                        cancel.mutate({ id: file.id, reason });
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
                      <Button size="sm" disabled={cancel.isPending}>
                        {tr("Confirm")}
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => setCancelling(null)}
                      >
                        {tr("Back")}
                      </Button>
                    </form>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

const kindLabels: Record<NameKind, string> = {
  customer: "Customers",
  area: "Areas",
  product: "Products",
};

function LinkSearch({
  nameId,
  kind,
  start,
  onDone,
}: {
  nameId: string;
  kind: NameKind;
  start: string;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const result = useSalesResult();
  // The first word usually finds it, while the whole name is written differently.
  const [text, setText] = useState(start.split(" ").slice(0, 1).join(" "));
  const found = trpc.distributorSales.names.search.useQuery(
    { kind, text },
    { placeholderData: previous => previous }
  );
  const link = trpc.distributorSales.names.link.useMutation(
    result("Linked. It applies to all files.", onDone)
  );
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          autoFocus
          aria-label={tr("Search your list")}
          placeholder={tr("Search your list")}
          value={text}
          maxLength={100}
          onChange={event => setText(event.target.value)}
        />
        <Button size="sm" variant="outline" onClick={onDone}>
          {tr("Back")}
        </Button>
      </div>
      <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border">
        {found.data?.map(row => (
          <li key={row.id}>
            <button
              type="button"
              className="w-full px-3 py-2 text-start hover:bg-muted"
              disabled={link.isPending}
              onClick={() => link.mutate({ id: nameId, targetId: row.id })}
            >
              <Name>{row.name}</Name>
              {row.note && (
                <span className="block text-xs text-muted-foreground">
                  <Name>{row.note}</Name>
                </span>
              )}
            </button>
          </li>
        ))}
        {found.data?.length === 0 && (
          <li className="px-3 py-2 text-muted-foreground">
            {tr("Nothing found.")}
          </li>
        )}
      </ul>
    </div>
  );
}

function Names() {
  const { tr } = useLanguage();
  const result = useSalesResult();
  const [kind, setKind] = useState<NameKind>("customer");
  const [linked, setLinked] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const names = trpc.distributorSales.names.list.useQuery({ kind, linked });
  const unlink = trpc.distributorSales.names.link.useMutation(
    result("Link removed.")
  );
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-muted-foreground">
        {tr(
          "Names that match yours are linked by themselves. Link the rest once, and it applies to every file from that distributor."
        )}
      </p>
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Names of">
          <select
            className={selectClass}
            value={kind}
            onChange={event => setKind(event.target.value as NameKind)}
          >
            {nameKinds.map(value => (
              <option key={value} value={value}>
                {tr(kindLabels[value])}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Show">
          <select
            className={selectClass}
            value={linked ? "linked" : "open"}
            onChange={event => setLinked(event.target.value === "linked")}
          >
            <option value="open">{tr("Not linked yet")}</option>
            <option value="linked">{tr("Linked")}</option>
          </select>
        </Field>
      </div>
      <Card>
        <CardContent className="divide-y p-0 text-sm">
          {names.data?.rows.map(row => (
            <div key={row.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-medium">
                    <Name>
                      {row.name}
                      {row.code && ` · ${row.code}`}
                    </Name>
                  </p>
                  <p className="text-muted-foreground">
                    <Name>
                      {row.distributor} · {formatNumber(row.units)}{" "}
                      {tr("units")}
                      {row.linkedName &&
                        ` · ${tr("Linked to")} ${row.linkedName}`}
                    </Name>
                  </p>
                </div>
                {editing !== row.id && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(row.id)}
                    >
                      {tr(row.linkedName ? "Change" : "Link")}
                    </Button>
                    {row.linkedName && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={unlink.isPending}
                        onClick={() =>
                          unlink.mutate({ id: row.id, targetId: null })
                        }
                      >
                        {tr("Remove link")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {editing === row.id && (
                <LinkSearch
                  nameId={row.id}
                  kind={kind}
                  start={row.name}
                  onDone={() => setEditing(null)}
                />
              )}
            </div>
          ))}
          {names.data?.more && (
            <p className="p-4 text-muted-foreground">
              {tr(
                "The 200 best-selling names are shown. Link them to see the rest."
              )}
            </p>
          )}
          {names.data?.rows.length === 0 && (
            <p className="p-8 text-center text-muted-foreground">
              {tr(linked ? "No linked names yet." : "All names are linked.")}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function DistributorSalesPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  if (!user || !readers.includes(user.role)) return <AccessDenied />;
  const isRep = user.role === "rep";
  const canManage = managers.includes(user.role);
  const header = (
    <PageHeader
      title={tr("Distributor sales and visits")}
      description={tr(
        isRep
          ? "What distributors sold in your territory, beside your visits."
          : "What distributors sold each month, beside the representatives' visits."
      )}
    />
  );
  if (isRep)
    return (
      <div className="space-y-6">
        {header}
        <Compare isRep />
      </div>
    );
  return (
    <div className="space-y-6">
      {header}
      <Tabs defaultValue="compare" className="space-y-5">
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-muted p-1">
          <TabsTrigger value="compare">{tr("Comparison")}</TabsTrigger>
          <TabsTrigger value="files">{tr("Files")}</TabsTrigger>
          {canManage && <TabsTrigger value="names">{tr("Names")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="compare">
          <Compare isRep={false} />
        </TabsContent>
        <TabsContent value="files">
          <Files canManage={canManage} />
        </TabsContent>
        {canManage && (
          <TabsContent value="names">
            <Names />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
