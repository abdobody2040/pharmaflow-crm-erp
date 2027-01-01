import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field } from "@/components/FormField";
import { badgeTone } from "@/components/Page";
import { DataTable, Name } from "@/components/sales/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { Choice, Code, useTraceSaved } from "./parts";

type Batch = { productId: string; lotNumber: string };

function WhereItWent({ batch }: { batch: Batch }) {
  const { tr } = useLanguage();
  const report = trpc.traceability.recalls.report.useQuery(batch).data;
  if (!report) return null;
  const withCustomers = report.customers.reduce(
    (total, row) => total + row.sold - row.returned,
    0
  );
  return (
    <div className="space-y-3">
      <h3 className="text-base font-medium">
        {tr("Where the batch went")}: <Name>{report.productName}</Name> ·{" "}
        <Code>{batch.lotNumber}</Code>
      </h3>
      <p className="text-sm">
        {tr("Still with customers")}:{" "}
        <b className="font-medium">{formatNumber(withCustomers)}</b>
        {report.sites.map(site => (
          <span key={site.siteName}>
            {" "}
            · <Name>{site.siteName}</Name>:{" "}
            <b className="font-medium">{formatNumber(site.quantity)}</b>
          </span>
        ))}
      </p>
      <DataTable
        headers={[
          "Customer",
          "Phone",
          "Invoice",
          "Sold",
          "Returned",
          "Not returned",
        ]}
        empty={
          !report.customers.length && "No customer bought from this batch."
        }
      >
        {report.customers.map(row => (
          <tr key={row.invoiceId}>
            <td className="px-4 py-3 font-medium">
              <Link
                className="hover:underline"
                href={`/crm/accounts/${row.accountId}`}
              >
                <Name>{row.accountName}</Name>
              </Link>
            </td>
            <td className="px-4 py-3">
              <Code>{row.phone ?? "—"}</Code>
            </td>
            <td className="px-4 py-3">
              #{row.invoiceNumber} · {formatDate(row.soldAt)}
            </td>
            <td className="px-4 py-3">{formatNumber(row.sold)}</td>
            <td className="px-4 py-3">{formatNumber(row.returned)}</td>
            <td className="px-4 py-3 font-medium">
              {formatNumber(row.sold - row.returned)}
            </td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

export function Recalls({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const { user } = useAuth();
  const saved = useTraceSaved();
  const recalls = trpc.traceability.recalls.list.useQuery();
  const setup = trpc.traceability.setup.get.useQuery();
  const [productId, setProductId] = useState("");
  const [shown, setShown] = useState<Batch | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const open = trpc.traceability.recalls.open.useMutation(
    saved("The batch is recalled. It can't be sold or sent out any more.")
  );
  const close = trpc.traceability.recalls.close.useMutation(
    saved("The recall is closed.")
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const batch = { productId, lotNumber: String(form.get("lot")).trim() };
    const button = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    setShown(batch);
    if (button?.value !== "recall") return;
    const why = String(form.get("reason")).trim();
    if (why.length < 5) {
      toast.error(tr("Write the reason for the recall"));
      return;
    }
    open.mutate(
      { ...batch, reason: why },
      { onSuccess: () => element.reset() }
    );
  };
  return (
    <div className="space-y-5">
      <Card>
        <CardContent className="p-5">
          <form
            aria-label={tr("Find or recall a batch")}
            onSubmit={submit}
            className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <Field label="Product">
              <Choice
                value={productId}
                onChange={setProductId}
                empty="Choose a product"
                items={setup.data?.products.map(row => ({
                  id: row.productId,
                  name: row.productName,
                }))}
              />
            </Field>
            <Field label="Batch number">
              <Input name="lot" required />
            </Field>
            {canManage && (
              <Field label="Reason for the recall">
                <Input name="reason" minLength={5} />
              </Field>
            )}
            <div className="flex gap-2">
              <Button variant="outline" disabled={!productId}>
                {tr("Show where it went")}
              </Button>
              {canManage && (
                <Button value="recall" disabled={!productId || open.isPending}>
                  {tr("Recall the batch")}
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>
      {shown && <WhereItWent batch={shown} />}
      <DataTable
        headers={["Batch", "Reason", "Since", "Status", ""]}
        empty={recalls.data?.length === 0 && "No batch was recalled."}
      >
        {recalls.data?.map(recall => (
          <tr key={recall.id}>
            <td className="px-4 py-3 font-medium">
              <Name>{recall.productName}</Name> ·{" "}
              <Code>{recall.lotNumber}</Code>
            </td>
            <td className="px-4 py-3">
              <Name>{recall.reason}</Name>
            </td>
            <td className="px-4 py-3">{formatDate(recall.createdAt)}</td>
            <td className="px-4 py-3">
              <Badge className={badgeTone(recall.closedAt ? "" : "critical")}>
                {tr(recall.closedAt ? "Closed" : "Recalled")}
              </Badge>
            </td>
            <td className="px-4 py-3">
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShown(recall)}
                >
                  {tr("Show where it went")}
                </Button>
                {user?.role === "admin" &&
                  !recall.closedAt &&
                  (closing === recall.id ? (
                    <form
                      className="flex gap-2"
                      onSubmit={event => {
                        event.preventDefault();
                        close.mutate(
                          { id: recall.id, reason },
                          {
                            onSuccess: () => {
                              setClosing(null);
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
                        aria-label={tr("Reason")}
                        placeholder={tr("Reason")}
                        value={reason}
                        onChange={event => setReason(event.target.value)}
                      />
                      <Button size="sm" disabled={close.isPending}>
                        {tr("Confirm")}
                      </Button>
                    </form>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setClosing(recall.id)}
                    >
                      {tr("Close the recall")}
                    </Button>
                  ))}
              </div>
            </td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}
