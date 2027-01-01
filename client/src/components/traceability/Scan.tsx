import { useRef, useState } from "react";
import { X } from "lucide-react";
import { Link } from "wouter";
import { Field } from "@/components/FormField";
import { badgeTone } from "@/components/Page";
import { DataTable, Name } from "@/components/sales/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";
import {
  Choice,
  Code,
  packStatuses,
  ScanInput,
  useMessage,
  useTraceSaved,
} from "./parts";

type Checked = RouterOutputs["traceability"]["check"];
type Row = { code: string; found: Checked };
type Status = keyof typeof packStatuses;

const steps = {
  receive: "Receive goods",
  ship: "Send out an invoice",
  transfer: "Send to another warehouse",
  takeBack: "Take back a return",
  pack: "Pack a carton or pallet",
  remove: "Take out of stock",
} as const;
type Step = keyof typeof steps;

/** Where a pack may be when each step starts; anything else is shown as a warning. */
const fits: Record<Step, readonly Status[]> = {
  receive: ["expected", "in_transit"],
  ship: ["in_stock"],
  transfer: ["in_stock"],
  takeBack: ["shipped"],
  pack: ["in_stock"],
  remove: ["in_stock", "damaged"],
};

function ScannedRows({
  rows,
  step,
  onRemove,
}: {
  rows: Row[];
  step: Step;
  onRemove: (key: string) => void;
}) {
  const { tr } = useLanguage();
  return (
    <DataTable
      headers={["Code", "Product", "Batch", "Packs", "Status", ""]}
      empty={!rows.length && "Scan the first pack or carton."}
    >
      {rows.map(({ found }) => {
        const wrong = found.statuses.some(
          status => !fits[step].includes(status)
        );
        return (
          <tr key={found.key}>
            <td className="px-4 py-3 font-medium">
              <Code>{found.label}</Code>
              {found.isCarton && (
                <p className="text-xs font-normal text-muted-foreground">
                  {tr("Carton or pallet")}
                </p>
              )}
            </td>
            <td className="px-4 py-3">
              {found.lots.map((lot, index) => (
                <p key={index}>
                  <Name>{lot.productName}</Name>
                </p>
              ))}
            </td>
            <td className="px-4 py-3">
              {found.lots.map((lot, index) => (
                <p key={index}>
                  <Code>{lot.lotNumber || "—"}</Code>
                  {lot.expiryDate && ` · ${formatDate(lot.expiryDate)}`}
                </p>
              ))}
            </td>
            <td className="px-4 py-3">{formatNumber(found.packs)}</td>
            <td className="px-4 py-3">
              <div className="flex flex-wrap gap-1">
                {found.isNew && (
                  <Badge className={badgeTone("")}>{tr("New here")}</Badge>
                )}
                {found.statuses.map(status => (
                  <Badge
                    key={status}
                    className={badgeTone(wrong ? "critical" : "")}
                  >
                    {tr(packStatuses[status])}
                  </Badge>
                ))}
                {found.lots.some(lot => lot.expired) && (
                  <Badge className={badgeTone("critical")}>
                    {tr("Expired")}
                  </Badge>
                )}
                {found.lots.some(lot => lot.recalled) && (
                  <Badge className={badgeTone("critical")}>
                    {tr("Recalled")}
                  </Badge>
                )}
              </div>
            </td>
            <td className="px-4 py-3 text-end">
              <Button
                size="icon"
                variant="ghost"
                aria-label={`${tr("Remove")} ${found.label}`}
                onClick={() => onRemove(found.key)}
              >
                <X className="h-4 w-4" />
              </Button>
            </td>
          </tr>
        );
      })}
    </DataTable>
  );
}

function Waiting({ onShip }: { onShip: (invoiceId: string) => void }) {
  const { tr } = useLanguage();
  const waiting = trpc.traceability.waiting.useQuery();
  const invoices = (waiting.data?.invoices ?? []).flatMap(invoice => {
    const out = invoice.lots.reduce(
      (total, lot) => total + lot.quantity - lot.shipped,
      0
    );
    return out > 0 ? [{ ...invoice, out }] : [];
  });
  const transfers = waiting.data?.transfers ?? [];
  if (!invoices.length && !transfers.length) return null;
  return (
    <Card>
      <CardContent className="space-y-2 p-5">
        <h3 className="text-base font-medium">{tr("Waiting for a scan")}</h3>
        {invoices.map(invoice => (
          <div
            key={invoice.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted p-3 text-sm"
          >
            <span>
              {tr("Invoice")} #{invoice.invoiceNumber} ·{" "}
              <Name>{invoice.accountName}</Name>
              <span className="block text-xs text-muted-foreground">
                {formatNumber(invoice.out)} {tr("packs to scan out of")}{" "}
                <Name>{invoice.siteName}</Name>
              </span>
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onShip(invoice.id)}
            >
              {tr("Scan now")}
            </Button>
          </div>
        ))}
        {transfers.map(transfer => (
          <div
            key={transfer.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted p-3 text-sm"
          >
            <span>
              {formatNumber(transfer.packs)} {tr("packs on their way from")}{" "}
              <Name>{transfer.siteName}</Name> {tr("to")}{" "}
              <Name>{transfer.toSiteName}</Name>
              <span className="block text-xs text-muted-foreground">
                {formatDateTime(transfer.occurredAt)}
              </span>
            </span>
            {transfer.late && (
              <Badge className={badgeTone("critical")}>
                {tr("More than 48 hours")}
              </Badge>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Shipments() {
  const { tr } = useLanguage();
  const saved = useTraceSaved();
  const shipments = trpc.traceability.shipments.useQuery();
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const cancel = trpc.traceability.cancelShipment.useMutation(
    saved("Shipment cancelled. The packs are back in stock.")
  );
  if (!shipments.data?.length) return null;
  return (
    <div className="space-y-3">
      <h3 className="text-base font-medium">{tr("Last shipments")}</h3>
      <DataTable
        headers={["Record", "From", "To", "Packs", ""]}
        empty={false}
      >
        {shipments.data.slice(0, 15).map(row => (
          <tr key={row.id}>
            <td className="px-4 py-3 font-medium">
              #{row.eventNumber}
              <p className="text-xs font-normal text-muted-foreground">
                {formatDateTime(row.occurredAt)}
              </p>
            </td>
            <td className="px-4 py-3">
              <Name>{row.siteName}</Name>
            </td>
            <td className="px-4 py-3">
              <Name>{row.accountName ?? row.toSiteName}</Name>
              {row.invoiceNumber && (
                <p className="text-xs text-muted-foreground">
                  {tr("Invoice")} #{row.invoiceNumber}
                </p>
              )}
            </td>
            <td className="px-4 py-3">{formatNumber(row.packCount)}</td>
            <td className="px-4 py-3 text-end">
              {row.cancelledAt ? (
                tr("Cancelled")
              ) : open === row.id ? (
                <form
                  className="flex justify-end gap-2"
                  onSubmit={event => {
                    event.preventDefault();
                    cancel.mutate(
                      { id: row.id, reason },
                      {
                        onSuccess: () => {
                          setOpen(null);
                          setReason("");
                        },
                      }
                    );
                  }}
                >
                  <Input
                    autoFocus
                    required
                    minLength={5}
                    className="max-w-56"
                    aria-label={tr("Reason")}
                    placeholder={tr("Reason")}
                    value={reason}
                    onChange={event => setReason(event.target.value)}
                  />
                  <Button size="sm" disabled={cancel.isPending}>
                    {tr("Confirm")}
                  </Button>
                </form>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setOpen(row.id)}
                >
                  {tr("Cancel shipment")}
                </Button>
              )}
              {open === row.id && row.reportedAt && (
                <p className="mt-2 text-xs text-destructive">
                  {tr(
                    "This shipment was sent to the drug authority. Cancel it on their system too."
                  )}
                </p>
              )}
            </td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

export function Scan() {
  const { tr } = useLanguage();
  const has = useFeatures();
  const translate = useMessage();
  const saved = useTraceSaved();
  const utils = trpc.useUtils();
  const sites = trpc.inventory.sites.list.useQuery();
  const waiting = trpc.traceability.waiting.useQuery();
  const [step, setStep] = useState<Step>("receive");
  const [siteId, setSiteId] = useState("");
  const [toSiteId, setToSiteId] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [inBooks, setInBooks] = useState(false);
  const [damaged, setDamaged] = useState(false);
  const [reason, setReason] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [problem, setProblem] = useState("");
  const [label, setLabel] = useState<{ id: string; sscc: string } | null>(null);
  const [checking, setChecking] = useState(0);
  // Scans can come faster than answers, so the list is also kept outside the state.
  const keys = useRef(new Set<string>());
  const orders = trpc.expansion.procurement.orders.useQuery(undefined, {
    enabled: step === "receive" && has("purchasing"),
  });

  const clear = () => {
    keys.current.clear();
    setRows([]);
    setProblem("");
  };
  const choose = (next: Step) => {
    setStep(next);
    setLabel(null);
    clear();
  };
  const scan = async (code: string) => {
    setProblem("");
    setLabel(null);
    setChecking(count => count + 1);
    try {
      const found = await utils.traceability.check.fetch(
        { code },
        { staleTime: 0 }
      );
      if (keys.current.has(found.key)) {
        setProblem(`${tr("Scanned twice")}: ${found.label}`);
        return;
      }
      keys.current.add(found.key);
      setRows(current => [{ code, found }, ...current]);
    } catch (error) {
      setProblem(translate((error as Error).message));
    } finally {
      setChecking(count => count - 1);
    }
  };

  const finished = (message: string) => {
    const options = saved(message);
    return {
      ...options,
      onSuccess: async () => {
        clear();
        setReason("");
        await options.onSuccess();
      },
    };
  };
  const receive = trpc.traceability.receive.useMutation(
    finished("Goods received.")
  );
  const ship = trpc.traceability.ship.useMutation(
    finished("Shipment recorded.")
  );
  const transfer = trpc.traceability.transfer.useMutation(
    finished("Shipment recorded.")
  );
  const takeBack = trpc.traceability.takeBack.useMutation(
    finished("Return recorded.")
  );
  const pack = trpc.traceability.pack.useMutation(finished("Carton packed."));
  const remove = trpc.traceability.remove.useMutation(
    finished("Taken out of stock.")
  );
  const pending = [receive, ship, transfer, takeBack, pack, remove].some(
    mutation => mutation.isPending
  );

  const needsSite = step !== "ship" && step !== "takeBack";
  const invoice = waiting.data?.invoices.find(row => row.id === invoiceId);
  const scannedOf = (productId: string, lotNumber: string) =>
    rows
      .flatMap(row => row.found.lots)
      .filter(
        lot =>
          lot.productId === productId &&
          lot.lotNumber.toLowerCase() === lotNumber.toLowerCase()
      )
      .reduce((total, lot) => total + lot.quantity, 0);
  const ready =
    rows.length > 0 &&
    !checking &&
    !pending &&
    (needsSite ? !!siteId : !!invoiceId) &&
    (step !== "transfer" || !!toSiteId) &&
    (step !== "remove" || reason.trim().length >= 5);
  const submit = () => {
    const codes = rows.map(row => row.code);
    if (step === "receive")
      receive.mutate({
        siteId,
        codes,
        orderId: orderId || undefined,
        addToStock: !inBooks,
      });
    else if (step === "ship") ship.mutate({ invoiceId, codes });
    else if (step === "transfer") transfer.mutate({ siteId, toSiteId, codes });
    else if (step === "takeBack")
      takeBack.mutate({ invoiceId, damaged, codes });
    else if (step === "pack")
      pack.mutate({ siteId, codes }, { onSuccess: setLabel });
    else remove.mutate({ siteId, reason, codes });
  };

  const active = sites.data?.filter(site => site.status === "active");
  const invoices = waiting.data?.invoices
    .filter(row =>
      row.lots.some(lot =>
        step === "ship"
          ? lot.quantity > lot.shipped
          : lot.sellable.due + lot.damaged.due >
            lot.sellable.scanned + lot.damaged.scanned
      )
    )
    .map(row => ({
      id: row.id,
      name: `#${row.invoiceNumber} · ${row.accountName}`,
    }));

  return (
    <div className="space-y-5">
      <Waiting
        onShip={id => {
          choose("ship");
          setInvoiceId(id);
        }}
      />
      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="What are you doing?">
              <select
                className="h-9 w-full rounded-md border bg-card px-3 text-sm font-normal"
                value={step}
                onChange={event => choose(event.target.value as Step)}
              >
                {Object.entries(steps).map(([key, name]) => (
                  <option key={key} value={key}>
                    {tr(name)}
                  </option>
                ))}
              </select>
            </Field>
            {needsSite && (
              <Field label="Warehouse">
                <Choice
                  value={siteId}
                  onChange={setSiteId}
                  empty="Choose a warehouse"
                  items={active}
                />
              </Field>
            )}
            {step === "transfer" && (
              <Field label="To warehouse">
                <Choice
                  value={toSiteId}
                  onChange={setToSiteId}
                  empty="Choose a warehouse"
                  items={active?.filter(site => site.id !== siteId)}
                />
              </Field>
            )}
            {!needsSite && (
              <Field label="Invoice">
                <Choice
                  value={invoiceId}
                  onChange={setInvoiceId}
                  empty="Choose an invoice"
                  items={invoices}
                />
              </Field>
            )}
            {step === "receive" && !!orders.data?.length && (
              <Field label="Purchase order (if there is one)">
                <Choice
                  value={orderId}
                  onChange={setOrderId}
                  empty="Without a purchase order"
                  items={orders.data
                    .filter(order =>
                      ["issued", "partially_received"].includes(order.status)
                    )
                    .map(order => ({
                      id: order.id,
                      name: `${order.productName} · ${order.supplierName}`,
                    }))}
                />
              </Field>
            )}
            {step === "takeBack" && (
              <Field label="Condition">
                <select
                  className="h-9 w-full rounded-md border bg-card px-3 text-sm font-normal"
                  value={damaged ? "damaged" : "sellable"}
                  onChange={event =>
                    setDamaged(event.target.value === "damaged")
                  }
                >
                  <option value="sellable">{tr("Back to stock")}</option>
                  <option value="damaged">
                    {tr("Damaged, not returned to stock")}
                  </option>
                </select>
              </Field>
            )}
            {step === "remove" && (
              <Field label="Reason">
                <Input
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                />
              </Field>
            )}
          </div>
          {step === "receive" && !orderId && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={inBooks}
                onChange={event => setInBooks(event.target.checked)}
              />
              {tr(
                "These goods are already in the stock books; only add their serial numbers"
              )}
            </label>
          )}
          {step === "takeBack" && (
            <p className="text-xs text-muted-foreground">
              {tr("Save the return on the invoice first, then scan the packs.")}
            </p>
          )}
          {step === "ship" && invoice && (
            <ul className="space-y-1 rounded-lg bg-muted p-3 text-sm">
              {invoice.lots.map(lot => {
                const done =
                  lot.shipped + scannedOf(lot.productId, lot.lotNumber);
                return (
                  <li
                    key={`${lot.productId}|${lot.lotNumber}`}
                    className="flex flex-wrap justify-between gap-2"
                  >
                    <span>
                      <Name>{lot.productName}</Name> · {tr("Batch")}{" "}
                      <Code>{lot.lotNumber}</Code>
                    </span>
                    <span
                      className={
                        done > lot.quantity
                          ? "font-medium text-destructive"
                          : "font-medium"
                      }
                    >
                      {formatNumber(done)} / {formatNumber(lot.quantity)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <div>
            <ScanInput
              autoFocus
              label="Scan a pack or carton"
              onScan={code => void scan(code)}
            />
            {problem && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {problem}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={!ready} onClick={submit}>
              {tr(steps[step])} (
              {formatNumber(
                rows.reduce((total, row) => total + row.found.packs, 0)
              )}
              )
            </Button>
            {rows.length > 0 && (
              <Button variant="outline" onClick={clear}>
                {tr("Clear the list")}
              </Button>
            )}
          </div>
          {label && (
            <p className="text-sm">
              {tr("New carton number")}: <Code>{label.sscc}</Code>{" "}
              <Link
                className="font-medium text-primary hover:underline"
                href={`/traceability/labels/${label.id}`}
              >
                {tr("Print label")}
              </Link>
            </p>
          )}
        </CardContent>
      </Card>
      <ScannedRows
        rows={rows}
        step={step}
        onRemove={key => {
          keys.current.delete(key);
          setRows(current => current.filter(row => row.found.key !== key));
        }}
      />
      <Shipments />
    </div>
  );
}
