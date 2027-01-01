import { useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Cell, DataTable } from "@/components/DataTable";
import { DayRange, thisMonth } from "@/components/DayRange";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { PageHeader, Stat } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatNumber } from "@/lib/locale";
import { downloadSheet } from "@/lib/sheet";
import { trpc } from "@/lib/trpc";
import { AccessDenied } from "./Tenants";

const readers = ["admin", "manager", "accountant", "exec"];
const bookkeepers = ["admin", "accountant"];

/** Profit as a share of the selling price. */
const share = (profit: number, price: number) =>
  price > 0
    ? `${formatNumber((profit / price) * 100, { maximumFractionDigits: 1 })}%`
    : "—";

function SetCost({
  productName,
  unitCost,
  onDone,
}: {
  productName: string;
  unitCost: string | null;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const [value, setValue] = useState(unitCost ? String(Number(unitCost)) : "");
  const save = trpc.costing.setCost.useMutation(
    saved("Cost saved.", async () => {
      await utils.costing.invalidate();
      onDone();
    })
  );
  return (
    <form
      className="flex items-end justify-end gap-2"
      onSubmit={event => {
        event.preventDefault();
        save.mutate({ productName, unitCost: Number(value) });
      }}
    >
      <Field label="Unit cost">
        <Input
          required
          className="w-32"
          type="number"
          min="0"
          step="0.0001"
          value={value}
          onChange={event => setValue(event.target.value)}
        />
      </Field>
      <Button disabled={save.isPending}>{tr("Save")}</Button>
      <Button type="button" variant="outline" onClick={onDone}>
        {tr("Cancel")}
      </Button>
    </form>
  );
}

function StockCosts({ role }: { role: string }) {
  const { tr } = useLanguage();
  const stock = trpc.costing.stock.useQuery();
  const [editing, setEditing] = useState<string | null>(null);
  if (!stock.data) return null;
  const { currency, rows, waiting, total } = stock.data;
  return (
    <div className="space-y-4">
      {!!waiting.length && (
        <p className="rounded-lg bg-warning-soft p-4 text-sm text-warning">
          {tr(
            "Some stock has no known cost, so its sales show no cost and no profit yet. Set the cost of the products marked below."
          )}
        </p>
      )}
      <DataTable
        headers={[
          "Product",
          "In stock",
          "Unit cost",
          "Stock value",
          "Selling price",
          "Margin",
          "",
        ]}
        empty={!rows.length && "No products in stock yet."}
        footer={
          <tr>
            <Cell colSpan={3}>{tr("Total")}</Cell>
            <Cell colSpan={4}>{formatCurrency(total, currency)}</Cell>
          </tr>
        }
      >
        {rows.map(row => (
          <tr key={row.productName}>
            <Cell className="font-medium">
              <Name>{row.productName}</Name>
              {waiting.includes(row.productName) && (
                <p className="text-xs font-normal text-warning">
                  {tr("Needs a cost")}
                </p>
              )}
            </Cell>
            <Cell>{formatNumber(row.quantity ?? 0)}</Cell>
            <Cell>
              {row.unitCost === null
                ? "—"
                : formatCurrency(row.unitCost, currency)}
            </Cell>
            <Cell>
              {row.value === null ? "—" : formatCurrency(row.value, currency)}
            </Cell>
            <Cell>
              {row.unitPrice === null
                ? "—"
                : formatCurrency(row.unitPrice, currency)}
            </Cell>
            <Cell>
              {row.unitCost === null || row.unitPrice === null
                ? "—"
                : share(
                    Number(row.unitPrice) - Number(row.unitCost),
                    Number(row.unitPrice)
                  )}
            </Cell>
            <Cell>
              {editing === row.productName ? (
                <SetCost
                  productName={row.productName}
                  unitCost={row.unitCost}
                  onDone={() => setEditing(null)}
                />
              ) : (
                bookkeepers.includes(role) && (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(row.productName)}
                    >
                      {tr(row.unitCost === null ? "Set cost" : "Correct cost")}
                    </Button>
                  </div>
                )
              )}
            </Cell>
          </tr>
        ))}
      </DataTable>
      <p className="text-sm leading-6 text-muted-foreground">
        {tr(
          "The unit cost is the average of what the stock on hand was bought for. Correcting it changes the value of that stock and records the difference in the accounts."
        )}
      </p>
    </div>
  );
}

const groups = {
  product: "Product",
  customer: "Customer",
  seller: "Seller",
} as const;

function Margins() {
  const { tr } = useLanguage();
  const [range, setRange] = useState(thisMonth);
  const [by, setBy] = useState<keyof typeof groups>("product");
  const query = trpc.costing.margins.useQuery(
    { ...range, by },
    { placeholderData: previous => previous }
  );
  const headers = [groups[by], "Quantity", "Sales", "Cost", "Profit", "Margin"];
  const data = query.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Show by">
            <select
              className={selectClass}
              value={by}
              onChange={event => setBy(event.target.value as typeof by)}
            >
              {Object.entries(groups).map(([value, label]) => (
                <option key={value} value={value}>
                  {tr(label)}
                </option>
              ))}
            </select>
          </Field>
          <DayRange value={range} onChange={setRange} />
        </div>
        <Button
          variant="outline"
          disabled={!data?.rows.length}
          onClick={() =>
            downloadSheet(
              tr("Profit margin"),
              headers.slice(0, 5).map(tr),
              data!.rows.map(row => [
                row.name,
                row.quantity,
                Number(row.revenue),
                Number(row.cost),
                Number(row.profit),
              ])
            )
          }
        >
          {tr("Download Excel")}
        </Button>
      </div>
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat
              label={tr("Sales after returns, before tax")}
              value={formatCurrency(data.revenue, data.currency)}
            />
            <Stat
              label={tr("Cost of goods sold")}
              value={formatCurrency(data.cost, data.currency)}
            />
            <Stat
              label={`${tr("Profit on goods")} · ${share(Number(data.profit), Number(data.revenue))}`}
              value={formatCurrency(data.profit, data.currency)}
            />
          </div>
          <DataTable
            headers={headers}
            empty={!data.rows.length && "No sales in these days."}
          >
            {data.rows.map(row => (
              <tr key={row.key}>
                <Cell className="font-medium">
                  <Name>{row.name}</Name>
                  {row.uncosted && (
                    <p className="text-xs font-normal text-warning">
                      {tr("Part of the cost is not known yet")}
                    </p>
                  )}
                </Cell>
                <Cell>{formatNumber(row.quantity)}</Cell>
                <Cell>{formatCurrency(row.revenue, data.currency)}</Cell>
                <Cell>{formatCurrency(row.cost, data.currency)}</Cell>
                <Cell
                  className={`font-medium ${Number(row.profit) < 0 ? "text-destructive" : ""}`}
                >
                  {formatCurrency(row.profit, data.currency)}
                </Cell>
                <Cell>
                  {row.uncosted
                    ? "—"
                    : share(Number(row.profit), Number(row.revenue))}
                </Cell>
              </tr>
            ))}
          </DataTable>
        </>
      )}
    </div>
  );
}

export default function CostsPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  if (!user || !readers.includes(user.role)) return <AccessDenied />;
  return (
    <section className="space-y-5">
      <PageHeader title={tr("Cost & Profit Margin")} />
      <Tabs defaultValue="costs">
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="costs">{tr("Product costs")}</TabsTrigger>
          <TabsTrigger value="margins">{tr("Profit margin")}</TabsTrigger>
        </TabsList>
        <TabsContent value="costs">
          <StockCosts role={user.role} />
        </TabsContent>
        <TabsContent value="margins">
          <Margins />
        </TabsContent>
      </Tabs>
    </section>
  );
}
