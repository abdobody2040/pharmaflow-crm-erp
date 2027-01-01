import { FormEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { readCode } from "@shared/gs1";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { ScanInput, useMessage } from "@/components/traceability/parts";
import { DataTable, Name, useSalesRefresh } from "@/components/sales/parts";
import { Field, selectClass } from "@/components/FormField";
import { badgeTone } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";

/** Six months, the time a pharmacy usually still accepts a batch before it expires. */
export const expiryAlertDays = 180;
const ranges = [30, 90, expiryAlertDays, 365];

export function ExpiryAlerts({
  siteNames,
}: {
  siteNames: Map<string, string>;
}) {
  const { tr } = useLanguage();
  const [days, setDays] = useState(expiryAlertDays);
  const lots = trpc.inventory.expiry.useQuery({ days });
  return (
    <div className="space-y-4">
      <div className="max-w-xs">
        <Field label="Expires within">
          <select
            className={selectClass}
            value={days}
            onChange={event => setDays(Number(event.target.value))}
          >
            {ranges.map(range => (
              <option key={range} value={range}>
                {range} {tr("days")}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <DataTable
        headers={[
          "Product",
          "Batch",
          "Site",
          "Quantity",
          "Expiry date",
          "Left",
        ]}
        empty={
          lots.data?.length === 0 && "No batch expires within this period."
        }
      >
        {lots.data?.map(lot => (
          <tr
            key={`${lot.siteId}|${lot.productName}|${lot.lotNumber}|${lot.expiryDate}`}
          >
            <td className="px-4 py-3 font-medium">
              <Name>{lot.productName}</Name>
            </td>
            <td className="px-4 py-3">
              <Name>{lot.lotNumber ?? "—"}</Name>
            </td>
            <td className="px-4 py-3">
              <Name>{siteNames.get(lot.siteId) ?? "—"}</Name>
            </td>
            <td className="px-4 py-3">{formatNumber(lot.quantity)}</td>
            <td className="px-4 py-3">{formatDate(lot.expiryDate)}</td>
            <td className="px-4 py-3">
              <Badge
                className={badgeTone(
                  lot.expired || lot.daysLeft <= 30
                    ? "critical"
                    : lot.daysLeft <= 90
                      ? "pending"
                      : ""
                )}
              >
                {lot.expired
                  ? tr("Expired")
                  : `${formatNumber(lot.daysLeft)} ${tr("days")}`}
              </Badge>
            </td>
          </tr>
        ))}
      </DataTable>
      <p className="text-xs text-muted-foreground">
        {tr(
          "Invoices take the batch that expires first and never an expired one. To take expired goods out of stock, count them as zero in a stock count."
        )}
      </p>
    </div>
  );
}

type Count = RouterOutputs["inventory"]["counts"]["list"][number];
const countStatuses = {
  open: "Being counted",
  approved: "Approved",
  cancelled: "Cancelled",
} as const;

function CountSheet({
  count,
  canManage,
}: {
  count: Count;
  canManage: boolean;
}) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const lines = trpc.inventory.counts.get.useQuery({ id: count.id });
  const [typed, setTyped] = useState<Record<string, string>>({});
  const saved = refresh("Count saved.");
  const save = trpc.inventory.counts.saveLines.useMutation({
    ...saved,
    onSuccess: async () => {
      await saved.onSuccess();
      setTyped({});
    },
  });
  const add = trpc.inventory.counts.addLine.useMutation(saved);
  const close = trpc.inventory.counts.close.useMutation(
    refresh("Stock count closed.")
  );
  const editable = canManage && count.status === "open";
  const translate = useMessage();
  const canScan = useFeatures()("traceability");
  const products = trpc.traceability.products.useQuery(undefined, {
    enabled: editable && canScan,
  });
  const counted = useRef(new Set<string>());
  /** Each scan adds one pack to the line of its product and batch. */
  const scan = (text: string) => {
    try {
      const code = readCode(text);
      if (code.type === "container")
        throw new Error("Scan the packs one by one, not the carton");
      const name = products.data?.find(
        row => row.gtin === code.gtin
      )?.productName;
      if (!name) throw new Error(`No product has this code: ${code.gtin}`);
      const serial = code.type === "pack" && `${code.gtin} ${code.serial}`;
      if (serial && counted.current.has(serial))
        throw new Error("This pack was already counted");
      const matches = (lines.data ?? []).filter(
        line =>
          line.productName.toLowerCase() === name.toLowerCase() &&
          (!code.lotNumber ||
            line.lotNumber?.toLowerCase() === code.lotNumber.toLowerCase())
      );
      if (!matches.length)
        throw new Error(
          "This product and batch is not on the list. Add it below"
        );
      if (matches.length > 1)
        throw new Error(
          "This product has several batches. Type the quantity of each batch"
        );
      if (serial) counted.current.add(serial);
      const [line] = matches;
      setTyped(current => ({
        ...current,
        [line.id]: String(
          Number(current[line.id] ?? line.countedQuantity ?? 0) + 1
        ),
      }));
    } catch (error) {
      toast.error(translate((error as Error).message));
    }
  };
  const unsaved = Object.keys(typed).length > 0;
  const addFound = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    add.mutate(
      {
        id: count.id,
        productName: String(form.get("product")),
        lotNumber: String(form.get("lot")) || undefined,
        expiryDate: String(form.get("expiry")) || undefined,
        countedQuantity: Number(form.get("quantity")),
      },
      { onSuccess: () => target.reset() }
    );
  };
  return (
    <div className="space-y-4">
      {editable && !!products.data?.length && (
        <div className="max-w-xl">
          <ScanInput label="Scan each pack to count it" onScan={scan} />
        </div>
      )}
      <DataTable
        headers={["Product", "Batch", "In the books", "Counted", "Difference"]}
        empty={lines.data?.length === 0 && "This warehouse has no stock."}
      >
        {lines.data?.map(line => {
          const counted = typed[line.id] ?? line.countedQuantity ?? "";
          const difference =
            counted === ""
              ? null
              : Number(counted) - Number(line.expectedQuantity);
          return (
            <tr key={line.id}>
              <td className="px-4 py-3 font-medium">
                <Name>{line.productName}</Name>
              </td>
              <td className="px-4 py-3">
                <Name>{line.lotNumber ?? "—"}</Name>
                {line.expiryDate && ` · ${formatDate(line.expiryDate)}`}
              </td>
              <td className="px-4 py-3">
                {formatNumber(line.expectedQuantity)}
              </td>
              <td className="px-4 py-3">
                {editable ? (
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    className="max-w-32"
                    aria-label={`${tr("Counted")} ${line.productName} ${line.lotNumber ?? ""}`}
                    value={counted}
                    onChange={event =>
                      setTyped(current => ({
                        ...current,
                        [line.id]: event.target.value,
                      }))
                    }
                  />
                ) : counted === "" ? (
                  tr("Not counted")
                ) : (
                  formatNumber(counted)
                )}
              </td>
              <td
                className={`px-4 py-3 font-medium ${difference ? "text-destructive" : ""}`}
              >
                {difference === null
                  ? "—"
                  : formatNumber(difference, { signDisplay: "exceptZero" })}
              </td>
            </tr>
          );
        })}
      </DataTable>
      {editable && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={!unsaved || save.isPending}
              onClick={() =>
                save.mutate({
                  id: count.id,
                  lines: Object.entries(typed).map(([id, value]) => ({
                    id,
                    countedQuantity: value === "" ? null : Number(value),
                  })),
                })
              }
            >
              {tr("Save count")}
            </Button>
            <Button
              variant="outline"
              disabled={unsaved || close.isPending}
              onClick={() => close.mutate({ id: count.id, approve: true })}
            >
              {tr("Approve and correct the stock")}
            </Button>
            <Button
              variant="outline"
              disabled={close.isPending}
              onClick={() => close.mutate({ id: count.id, approve: false })}
            >
              {tr("Cancel the count")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {tr("Products left empty are not changed.")}
          </p>
          <Card>
            <CardContent className="p-5">
              <h4 className="text-sm font-medium">
                {tr("Found goods that are not on the list")}
              </h4>
              <form
                onSubmit={addFound}
                className="mt-3 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5"
              >
                <Field label="Product name">
                  <Input name="product" required />
                </Field>
                <Field label="Batch number">
                  <Input name="lot" />
                </Field>
                <Field label="Expiry date">
                  <Input name="expiry" type="date" />
                </Field>
                <Field label="Counted">
                  <Input
                    name="quantity"
                    type="number"
                    required
                    min="0"
                    step="0.01"
                  />
                </Field>
                <Button variant="outline" disabled={add.isPending}>
                  {tr("Add to the count")}
                </Button>
              </form>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export function StockCounts({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const counts = trpc.inventory.counts.list.useQuery();
  const sites = trpc.inventory.sites.list.useQuery();
  const [siteId, setSiteId] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const started = refresh("Stock count started.");
  const start = trpc.inventory.counts.start.useMutation({
    ...started,
    onSuccess: async ({ id }) => {
      await started.onSuccess();
      setSiteId("");
      setOpen(id);
    },
  });
  const chosen = counts.data?.find(count => count.id === open);
  return (
    <div className="space-y-4">
      {canManage && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={event => {
            event.preventDefault();
            start.mutate({ siteId });
          }}
        >
          <Field label="Warehouse">
            <select
              required
              className={selectClass}
              value={siteId}
              onChange={event => setSiteId(event.target.value)}
            >
              <option value="">{tr("Choose a warehouse")}</option>
              {sites.data
                ?.filter(site => site.status === "active")
                .map(site => (
                  <option
                    key={site.id}
                    value={site.id}
                    data-i18n-dynamic="true"
                  >
                    {site.name}
                  </option>
                ))}
            </select>
          </Field>
          <Button disabled={start.isPending}>
            {tr("Start a stock count")}
          </Button>
        </form>
      )}
      <DataTable
        headers={["Count", "Warehouse", "Counted", "Differences", "Status", ""]}
        empty={counts.data?.length === 0 && "No stock counts yet."}
      >
        {counts.data?.map(count => (
          <tr key={count.id}>
            <td className="px-4 py-3 font-medium">
              #{count.countNumber}
              <p className="text-xs font-normal text-muted-foreground">
                {formatDate(count.createdAt)} ·{" "}
                <Name>{count.createdByName}</Name>
              </p>
            </td>
            <td className="px-4 py-3">
              <Name>{count.siteName}</Name>
            </td>
            <td className="px-4 py-3">
              {formatNumber(count.counted)} / {formatNumber(count.lines)}
            </td>
            <td className="px-4 py-3">{formatNumber(count.different)}</td>
            <td className="px-4 py-3">{tr(countStatuses[count.status])}</td>
            <td className="px-4 py-3 text-end">
              <Button
                size="sm"
                variant="outline"
                aria-expanded={open === count.id}
                onClick={() => setOpen(open === count.id ? null : count.id)}
              >
                {tr(open === count.id ? "Close" : "Open")}
              </Button>
            </td>
          </tr>
        ))}
      </DataTable>
      {chosen && (
        <CountSheet key={chosen.id} count={chosen} canManage={canManage} />
      )}
    </div>
  );
}
