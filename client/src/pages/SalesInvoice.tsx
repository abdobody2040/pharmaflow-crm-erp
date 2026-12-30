import { useState } from "react";
import { Link, useParams } from "wouter";
import { toast } from "sonner";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { useAuth } from "@/_core/hooks/useAuth";
import { SalesReturnForm } from "@/components/SalesReturnForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatCurrency,
  formatDate,
  formatMoney,
  formatNumber,
} from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { paymentMethods } from "./Sales";

const conditions = {
  sellable: "Back to stock",
  damaged: "Damaged, not returned to stock",
} as const;

/** Rendered without the app menu, so the browser prints only the invoice. */
export default function SalesInvoicePage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { tr } = useLanguage();
  const has = useFeatures();
  const utils = trpc.useUtils();
  const query = trpc.sales.invoices.get.useQuery({ id }, { enabled: !!user });
  const electronic = trpc.eInvoicing.documents.forInvoice
    .useQuery(
      { invoiceId: id },
      {
        enabled: !!user && user.role !== "rep" && has("eInvoicing"),
        retry: false,
      }
    )
    .data?.find(row => !row.returnId);
  // What the reason form is open for: "void" (the invoice), or a payment or return ID.
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const done = {
    onSuccess: async () => {
      setCorrecting(null);
      setReason("");
      toast.success(tr("Correction recorded."));
      await utils.sales.invalidate();
      await utils.inventory.ledger.invalidate();
    },
    onError: (error: { message: string }) => toast.error(tr(error.message)),
  };
  const voidInvoice = trpc.sales.invoices.void.useMutation(done);
  const reverse = trpc.sales.payments.reverse.useMutation(done);
  const voidReturn = trpc.sales.returns.void.useMutation(done);
  const [returning, setReturning] = useState(false);

  if (!query.data)
    return (
      <p className="p-10 text-center text-muted-foreground">
        {tr(query.error ? "Invoice not found" : "Loading…")}
      </p>
    );
  const { invoice, company, account, lines, lots, payments, returns } =
    query.data;
  const activeReturns = returns.filter(row => row.status === "issued");
  const returned = activeReturns.reduce(
    (sum, row) => sum + Number(row.total),
    0
  );
  const paid = payments.reduce((sum, row) => sum + Number(row.amount), 0);
  const reversed = new Set(payments.map(row => row.reversesPaymentId));
  const isAdmin = user?.role === "admin";
  const canReturn =
    invoice.status === "issued" &&
    (isAdmin || user?.role === "manager") &&
    returned < Number(invoice.total);
  // Rounded, because adding decimals can leave a tiny remainder.
  const left =
    Math.round((Number(invoice.total) - returned - paid) * 100) / 100;
  const reasonForm = (target: string) =>
    correcting === target && (
      <form
        className="flex gap-2 print:hidden"
        onSubmit={event => {
          event.preventDefault();
          if (target === "void") voidInvoice.mutate({ id, reason });
          else if (returns.some(row => row.id === target))
            voidReturn.mutate({ id: target, reason });
          else reverse.mutate({ id: target, reason });
        }}
      >
        <Input
          required
          minLength={5}
          aria-label={tr("Reason")}
          placeholder={tr("Reason")}
          value={reason}
          onChange={event => setReason(event.target.value)}
        />
        <Button
          disabled={
            voidInvoice.isPending || reverse.isPending || voidReturn.isPending
          }
        >
          {tr("Confirm")}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => setCorrecting(null)}
        >
          {tr("Cancel")}
        </Button>
      </form>
    );

  return (
    <main className="mx-auto max-w-4xl space-y-6 bg-card p-8 text-sm text-foreground">
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button onClick={() => window.print()}>{tr("Print invoice")}</Button>
        <Button variant="outline" asChild>
          <Link href="/sales">{tr("Back to sales")}</Link>
        </Button>
        {canReturn && !returning && (
          <Button variant="outline" onClick={() => setReturning(true)}>
            {tr("Record a return")}
          </Button>
        )}
        {isAdmin && invoice.status === "issued" && correcting !== "void" && (
          <Button variant="outline" onClick={() => setCorrecting("void")}>
            {tr("Void invoice")}
          </Button>
        )}
        {reasonForm("void")}
      </div>
      {returning && canReturn && (
        <SalesReturnForm
          invoiceId={invoice.id}
          lines={lines}
          lots={lots}
          returns={activeReturns}
          onDone={() => setReturning(false)}
        />
      )}
      <header className="flex justify-between gap-6 border-b pb-5">
        <div data-i18n-dynamic="true">
          <h1 className="text-xl font-medium">{company.legalName}</h1>
          <p className="mt-3 font-medium">{account.name}</p>
          <p>{account.address}</p>
          <p dir="ltr" className="text-start">
            {account.phone}
          </p>
        </div>
        <div className="text-end">
          <h2 className="text-xl font-medium">
            {tr("Invoice")} #{invoice.invoiceNumber}
          </h2>
          <p>
            {tr("Date")}: {formatDate(invoice.createdAt)}
          </p>
          <p>
            {tr("Payment due")}: {formatDate(`${invoice.dueDate}T12:00:00`)}
          </p>
          {electronic && (
            <p className="mt-2 text-xs">
              {tr("Electronic invoice number")}:{" "}
              <a
                dir="ltr"
                data-i18n-dynamic="true"
                href={electronic.link ?? undefined}
                target="_blank"
                rel="noreferrer"
              >
                {electronic.uuid}
              </a>
            </p>
          )}
          {invoice.status === "voided" && (
            <p className="mt-2 text-lg font-medium text-destructive">
              {tr("Voided")}
            </p>
          )}
        </div>
      </header>
      <table className="w-full">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            {[
              "Product",
              "Quantity",
              "Unit price",
              "Discount %",
              "Tax %",
              "Net",
            ].map(header => (
              <th key={header} className="py-2 text-start">
                {tr(header)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {lines.map(line => (
            <tr key={line.id}>
              <td className="py-2" data-i18n-dynamic="true">
                {line.productName}
              </td>
              <td>
                {formatNumber(line.quantity)}
                {line.bonusQuantity > 0 &&
                  ` + ${formatNumber(line.bonusQuantity)} ${tr("free")}`}
              </td>
              <td>{formatMoney(line.unitPrice)}</td>
              <td>{formatNumber(line.discountPercent)}</td>
              <td>{formatNumber(line.taxRate)}</td>
              <td>{formatMoney(line.netAmount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ms-auto grid w-64 grid-cols-2 gap-y-1 [&>dd]:text-end">
        <dt>{tr("Net")}</dt>
        <dd>{formatCurrency(invoice.netTotal, invoice.currency)}</dd>
        <dt>{tr("Tax")}</dt>
        <dd>{formatCurrency(invoice.taxTotal, invoice.currency)}</dd>
        <dt className="font-medium">{tr("Total with tax")}</dt>
        <dd className="font-medium">
          {formatCurrency(invoice.total, invoice.currency)}
        </dd>
        {returned > 0 && (
          <>
            <dt>{tr("Returned")}</dt>
            <dd>{formatCurrency(-returned, invoice.currency)}</dd>
          </>
        )}
        <dt>{tr("Paid")}</dt>
        <dd>{formatCurrency(paid, invoice.currency)}</dd>
        {invoice.status === "issued" && (
          <>
            <dt className="font-medium">
              {tr(left < 0 ? "Owed to the customer" : "Left to pay")}
            </dt>
            <dd className="font-medium">
              {formatCurrency(Math.abs(left), invoice.currency)}
            </dd>
          </>
        )}
      </dl>
      <section>
        <h3 className="text-base font-medium">{tr("Batches supplied")}</h3>
        <ul>
          {lots.map((lot, index) => (
            <li key={index}>
              <span data-i18n-dynamic="true">
                {lot.productName} · {lot.lotNumber ?? "—"}
              </span>{" "}
              · {tr("Expiry")}: {formatDate(lot.expiryDate)} ·{" "}
              {formatNumber(-Number(lot.quantity))}
            </li>
          ))}
        </ul>
      </section>
      {returns.length > 0 && (
        <section>
          <h3 className="text-base font-medium">{tr("Returns")}</h3>
          <ul className="divide-y">
            {returns.map(row => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2"
              >
                <div>
                  <p>
                    {tr("Credit note")} #{row.returnNumber} ·{" "}
                    {formatDate(row.createdAt)} ·{" "}
                    {formatCurrency(row.total, invoice.currency)}
                    {row.status === "voided" && ` · ${tr("Cancelled")}`}
                  </p>
                  {row.lines.map(line => (
                    <p key={line.id} className="text-xs text-muted-foreground">
                      <span data-i18n-dynamic="true">{line.productName}</span> ×{" "}
                      {formatNumber(line.quantity)} ·{" "}
                      {tr(conditions[line.condition])}
                    </p>
                  ))}
                </div>
                <div className="flex gap-2 print:hidden">
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/sales/invoices/${id}/returns/${row.id}`}>
                      {tr("Open")}
                    </Link>
                  </Button>
                  {isAdmin &&
                    row.status === "issued" &&
                    correcting !== row.id && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setCorrecting(row.id)}
                      >
                        {tr("Cancel return")}
                      </Button>
                    )}
                </div>
                {reasonForm(row.id)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {payments.length > 0 && (
        <section>
          <h3 className="text-base font-medium">{tr("Payments")}</h3>
          <ul className="divide-y">
            {payments.map(payment => (
              <li
                key={payment.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2"
              >
                <span>
                  {formatDate(payment.createdAt)} ·{" "}
                  {tr(
                    payment.reversesPaymentId
                      ? "Reversal"
                      : paymentMethods[payment.method]
                  )}
                  {!payment.reversesPaymentId &&
                    Number(payment.amount) < 0 &&
                    ` · ${tr("Refund")}`}
                  {payment.reference && (
                    <span data-i18n-dynamic="true"> · {payment.reference}</span>
                  )}{" "}
                  · {formatCurrency(payment.amount, invoice.currency)}
                </span>
                {isAdmin &&
                  !payment.reversesPaymentId &&
                  !reversed.has(payment.id) &&
                  correcting !== payment.id && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="print:hidden"
                      onClick={() => setCorrecting(payment.id)}
                    >
                      {tr("Reverse payment")}
                    </Button>
                  )}
                {reasonForm(payment.id)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

/** The customer's printed credit note for one return. */
export function SalesReturnPage() {
  const { id = "", returnId } = useParams<{ id: string; returnId: string }>();
  const { user } = useAuth();
  const { tr } = useLanguage();
  const has = useFeatures();
  const query = trpc.sales.invoices.get.useQuery({ id }, { enabled: !!user });
  const row = query.data?.returns.find(item => item.id === returnId);
  const electronic = trpc.eInvoicing.documents.forInvoice
    .useQuery(
      { invoiceId: id },
      {
        enabled: !!user && user.role !== "rep" && has("eInvoicing"),
        retry: false,
      }
    )
    .data?.find(item => item.returnId === returnId);
  if (!query.data || !row)
    return (
      <p className="p-10 text-center text-muted-foreground">
        {tr(query.isLoading ? "Loading…" : "Return not found")}
      </p>
    );
  const { invoice, company, account } = query.data;
  return (
    <main className="mx-auto max-w-4xl space-y-6 bg-card p-8 text-sm text-foreground">
      <div className="flex gap-2 print:hidden">
        <Button onClick={() => window.print()}>
          {tr("Print credit note")}
        </Button>
        <Button variant="outline" asChild>
          <Link href={`/sales/invoices/${id}`}>{tr("Back to invoice")}</Link>
        </Button>
      </div>
      <header className="flex justify-between gap-6 border-b pb-5">
        <div data-i18n-dynamic="true">
          <h1 className="text-xl font-medium">{company.legalName}</h1>
          <p className="mt-3 font-medium">{account.name}</p>
          <p>{account.address}</p>
        </div>
        <div className="text-end">
          <h2 className="text-xl font-medium">
            {tr("Credit note")} #{row.returnNumber}
          </h2>
          <p>
            {tr("Date")}: {formatDate(row.createdAt)}
          </p>
          <p>
            {tr("Invoice")} #{invoice.invoiceNumber}
          </p>
          {electronic && (
            <p className="mt-2 text-xs">
              {tr("Electronic invoice number")}:{" "}
              <span dir="ltr" data-i18n-dynamic="true">
                {electronic.uuid}
              </span>
            </p>
          )}
          {row.status === "voided" && (
            <p className="mt-2 text-lg font-medium text-destructive">
              {tr("Cancelled")}
            </p>
          )}
        </div>
      </header>
      <table className="w-full">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            {["Product", "Batch number", "Quantity", "Net", "Tax"].map(
              header => (
                <th key={header} className="py-2 text-start">
                  {tr(header)}
                </th>
              )
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {row.lines.map(line => (
            <tr key={line.id}>
              <td className="py-2" data-i18n-dynamic="true">
                {line.productName}
              </td>
              <td data-i18n-dynamic="true">{line.lotNumber ?? "—"}</td>
              <td>
                {formatNumber(line.quantity)}
                {line.bonusQuantity > 0 &&
                  ` + ${formatNumber(line.bonusQuantity)} ${tr("free")}`}
              </td>
              <td>{formatMoney(line.netAmount)}</td>
              <td>{formatMoney(line.taxAmount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-end text-base font-medium">
        {tr("Total with tax")}: {formatCurrency(row.total, invoice.currency)}
      </p>
      <p>
        {tr("Reason")}: <span data-i18n-dynamic="true">{row.reason}</span>
      </p>
    </main>
  );
}
