import { useState } from "react";
import { badgeTone } from "@/components/Page";
import { DataTable, Name } from "@/components/sales/parts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { Code, eventKinds, packStatuses, ScanInput, useMessage } from "./parts";

export function Lookup() {
  const { tr } = useLanguage();
  const translate = useMessage();
  const [code, setCode] = useState("");
  const query = trpc.traceability.lookup.useQuery(
    { code },
    { enabled: !!code, retry: false, staleTime: 0 }
  );
  const found = query.data;
  return (
    <div className="space-y-5">
      <div className="max-w-xl space-y-2">
        <ScanInput
          autoFocus
          label="Scan a pack, a carton or a product"
          onScan={setCode}
        />
        <p className="text-xs text-muted-foreground">
          {tr("You can also type the code and press Enter.")}
        </p>
      </div>
      {query.error && (
        <p role="alert" className="text-sm text-destructive">
          {translate(query.error.message)}
        </p>
      )}
      {found?.type === "product" && (
        <div className="space-y-3">
          <h3 className="text-base font-medium">
            <Name>{found.productName}</Name>{" "}
            <span className="text-sm font-normal text-muted-foreground">
              <Code>{found.gtin}</Code>
            </span>
          </h3>
          <DataTable
            headers={["Warehouse", "Batch", "Expiry date", "Quantity"]}
            empty={!found.stock.length && "This product is not in stock."}
          >
            {found.stock.map((lot, index) => (
              <tr key={index}>
                <td className="px-4 py-3">
                  <Name>{lot.siteName}</Name>
                </td>
                <td className="px-4 py-3">
                  <Code>{lot.lotNumber ?? "—"}</Code>
                </td>
                <td className="px-4 py-3">{formatDate(lot.expiryDate)}</td>
                <td className="px-4 py-3">{formatNumber(lot.quantity)}</td>
              </tr>
            ))}
          </DataTable>
        </div>
      )}
      {found && found.type !== "product" && (
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-3 p-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-medium">
                  {tr(found.type === "pack" ? "Pack" : "Carton or pallet")}{" "}
                  <Code>{found.label}</Code>
                </h3>
                {found.statuses.map(status => (
                  <Badge
                    key={status}
                    className={badgeTone(
                      status === "in_stock" ? "active" : ""
                    )}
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
              {found.lots.map((lot, index) => (
                <p key={index} className="text-sm">
                  <Name>{lot.productName}</Name> · {tr("Batch")}{" "}
                  <Code>{lot.lotNumber}</Code> · {tr("Expiry date")}{" "}
                  {formatDate(lot.expiryDate)}
                  {found.type === "container" &&
                    ` · ${formatNumber(lot.quantity)} ${tr("packs")}`}
                </p>
              ))}
              {!found.lots.length && (
                <p className="text-sm text-muted-foreground">
                  {tr("This carton is empty")}
                </p>
              )}
              {found.carton && (
                <p className="text-sm text-muted-foreground">
                  {tr("In carton")} <Code>{found.carton}</Code>
                </p>
              )}
            </CardContent>
          </Card>
          <DataTable
            headers={["When", "What happened", "Where", "Recorded by"]}
            empty={!found.history.length && "Nothing was recorded yet."}
          >
            {found.history.map(event => (
              <tr key={event.id}>
                <td className="px-4 py-3">
                  {formatDateTime(event.occurredAt)}
                </td>
                <td className="px-4 py-3 font-medium">
                  {tr(eventKinds[event.kind])}
                  {event.damaged && ` · ${tr("Came back damaged")}`}
                  {event.cancelledAt && ` · ${tr("Cancelled")}`}
                  {event.reason && (
                    <p className="text-xs font-normal text-muted-foreground">
                      <Name>{event.reason}</Name>
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <Name>{event.siteName}</Name>
                  {(event.toSiteName || event.accountName) && (
                    <p className="text-xs text-muted-foreground">
                      {tr(event.kind === "return" ? "From" : "To")}{" "}
                      <Name>{event.toSiteName ?? event.accountName}</Name>
                      {event.invoiceNumber &&
                        ` · ${tr("Invoice")} #${event.invoiceNumber}`}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <Name>{event.userName}</Name>
                </td>
              </tr>
            ))}
          </DataTable>
        </div>
      )}
    </div>
  );
}

/** Batches where the stock books and the scanned packs disagree. */
export function Differences() {
  const { tr } = useLanguage();
  const rows = trpc.traceability.differences.useQuery();
  return (
    <div className="space-y-3">
      <p className="max-w-2xl text-sm text-muted-foreground">
        {tr(
          "For batches with serial numbers, the stock books should match the packs that were scanned. A difference means something moved without a scan."
        )}
      </p>
      <DataTable
        headers={["Warehouse", "Product", "Batch", "In the books", "Scanned"]}
        empty={
          rows.data?.length === 0 &&
          "The stock books and the scanned packs match."
        }
      >
        {rows.data?.map((row, index) => (
          <tr key={index}>
            <td className="px-4 py-3">
              <Name>{row.siteName}</Name>
            </td>
            <td className="px-4 py-3 font-medium">
              <Name>{row.productName}</Name>
            </td>
            <td className="px-4 py-3">
              <Code>{row.lotNumber ?? "—"}</Code>
            </td>
            <td className="px-4 py-3">{formatNumber(row.expected)}</td>
            <td className="px-4 py-3 font-medium text-destructive">
              {formatNumber(row.scanned)}
            </td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}
