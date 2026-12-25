import { useState } from "react";
import { Link, useParams } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatMoney, formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { paymentMethods } from "./Sales";

/** Rendered without the app menu, so the browser prints only the invoice. */
export default function SalesInvoicePage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const query = trpc.sales.invoices.get.useQuery({ id }, { enabled: !!user });
  // The invoice itself ("void") or the payment ID that the reason form is open for.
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

  if (!query.data)
    return (
      <p className="p-10 text-center text-slate-500">
        {tr(query.error ? "Invoice not found" : "Loading…")}
      </p>
    );
  const { invoice, company, account, lines, lots, payments } = query.data;
  const paid = payments.reduce((sum, row) => sum + Number(row.amount), 0);
  const reversed = new Set(payments.map(row => row.reversesPaymentId));
  const isAdmin = user?.role === "admin";
  const reasonForm = (target: string) =>
    correcting === target && (
      <form
        className="flex gap-2 print:hidden"
        onSubmit={event => {
          event.preventDefault();
          if (target === "void") voidInvoice.mutate({ id, reason });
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
        <Button disabled={voidInvoice.isPending || reverse.isPending}>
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
    <main className="mx-auto max-w-4xl space-y-6 bg-white p-8 text-sm text-slate-800">
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button onClick={() => window.print()}>{tr("Print invoice")}</Button>
        <Button variant="outline" asChild>
          <Link href="/sales">{tr("Back to sales")}</Link>
        </Button>
        {isAdmin && invoice.status === "issued" && correcting !== "void" && (
          <Button variant="outline" onClick={() => setCorrecting("void")}>
            {tr("Void invoice")}
          </Button>
        )}
        {reasonForm("void")}
      </div>
      <header className="flex justify-between gap-6 border-b pb-5">
        <div data-i18n-dynamic="true">
          <h1 className="text-xl font-bold">{company.legalName}</h1>
          <p className="mt-3 font-semibold">{account.name}</p>
          <p>{account.address}</p>
          <p dir="ltr" className="text-start">
            {account.phone}
          </p>
        </div>
        <div className="text-end">
          <h2 className="text-xl font-bold">
            {tr("Invoice")} #{invoice.invoiceNumber}
          </h2>
          <p>
            {tr("Date")}: {formatDate(invoice.createdAt)}
          </p>
          <p>
            {tr("Payment due")}: {formatDate(`${invoice.dueDate}T12:00:00`)}
          </p>
          {invoice.status === "voided" && (
            <p className="mt-2 text-lg font-bold text-red-700">
              {tr("Voided")}
            </p>
          )}
        </div>
      </header>
      <table className="w-full">
        <thead className="border-b text-xs text-slate-500">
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
              <td>{formatNumber(line.quantity)}</td>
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
        <dd>{formatMoney(invoice.netTotal)}</dd>
        <dt>{tr("Tax")}</dt>
        <dd>{formatMoney(invoice.taxTotal)}</dd>
        <dt className="font-bold">{tr("Total with tax")}</dt>
        <dd className="font-bold">{formatMoney(invoice.total)}</dd>
        <dt>{tr("Paid")}</dt>
        <dd>{formatMoney(paid)}</dd>
        {invoice.status === "issued" && (
          <>
            <dt className="font-bold">{tr("Left to pay")}</dt>
            <dd className="font-bold">
              {formatMoney(Number(invoice.total) - paid)}
            </dd>
          </>
        )}
      </dl>
      <section>
        <h3 className="font-bold">{tr("Batches supplied")}</h3>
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
      {payments.length > 0 && (
        <section>
          <h3 className="font-bold">{tr("Payments")}</h3>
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
                  {payment.reference && (
                    <span data-i18n-dynamic="true"> · {payment.reference}</span>
                  )}{" "}
                  · {formatMoney(payment.amount)}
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
