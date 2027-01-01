import { FormEvent, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Link, useParams } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { Cell, DataTable } from "@/components/DataTable";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { PageHeader, Stat } from "@/components/Page";
import { ReasonForm } from "@/components/ReasonForm";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { atNoon, isoDay } from "@/lib/days";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";
import { paymentMethods } from "./Sales";
import { AccessDenied } from "./Tenants";

const readers = ["admin", "manager", "accountant", "exec"];
const writers = ["admin", "manager", "accountant"];
const bookkeepers = ["admin", "accountant"];
type Supplier = RouterOutputs["suppliers"]["get"]["supplier"];
type Details = RouterOutputs["suppliers"]["get"];

function SupplierForm({
  supplier,
  onDone,
}: {
  supplier?: Supplier;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const options = saved("Supplier saved.", async () => {
    await utils.suppliers.invalidate();
    onDone();
  });
  const create = trpc.suppliers.create.useMutation(options);
  const update = trpc.suppliers.update.useMutation(options);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const fields = {
      name: text("name"),
      contactName: text("contactName"),
      phone: text("phone"),
      email: text("email"),
      address: text("address"),
      taxNumber: text("taxNumber"),
      paymentDays: Number(text("paymentDays")),
    };
    if (supplier)
      update.mutate({
        ...fields,
        id: supplier.id,
        status: text("status") as Supplier["status"],
      });
    else create.mutate(fields);
  };
  return (
    <Card>
      <CardContent className="p-5">
        <form
          onSubmit={submit}
          className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <Field label="Supplier name">
            <Input
              name="name"
              required
              minLength={2}
              defaultValue={supplier?.name}
            />
          </Field>
          <Field label="Contact person">
            <Input
              name="contactName"
              defaultValue={supplier?.contactName ?? ""}
            />
          </Field>
          <Field label="Phone">
            <Input
              name="phone"
              dir="ltr"
              defaultValue={supplier?.phone ?? ""}
            />
          </Field>
          <Field label="Email">
            <Input
              name="email"
              type="email"
              dir="ltr"
              defaultValue={supplier?.email ?? ""}
            />
          </Field>
          <Field label="Address">
            <Input name="address" defaultValue={supplier?.address ?? ""} />
          </Field>
          <Field label="Tax registration number">
            <Input
              name="taxNumber"
              dir="ltr"
              defaultValue={supplier?.taxNumber ?? ""}
            />
          </Field>
          <Field label="Days to pay">
            <Input
              name="paymentDays"
              required
              type="number"
              min="0"
              max="365"
              defaultValue={supplier?.paymentDays ?? 30}
            />
          </Field>
          {supplier && (
            <Field label="Status">
              <select
                name="status"
                className={selectClass}
                defaultValue={supplier.status}
              >
                <option value="active">{tr("Active")}</option>
                <option value="archived">{tr("Archived")}</option>
              </select>
            </Field>
          )}
          <div className="flex gap-2">
            <Button disabled={create.isPending || update.isPending}>
              {tr("Save supplier")}
            </Button>
            <Button type="button" variant="outline" onClick={onDone}>
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export default function SuppliersPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const allowed = !!user && readers.includes(user.role);
  const suppliers = trpc.suppliers.list.useQuery(undefined, {
    enabled: allowed,
  });
  const [adding, setAdding] = useState(false);
  if (!allowed) return <AccessDenied />;
  return (
    <section className="space-y-5">
      <PageHeader
        title={tr("Suppliers")}
        description={tr(
          "What the company buys, what it owes each supplier, and what was paid."
        )}
        actions={
          writers.includes(user.role) &&
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" />
              {tr("Add supplier")}
            </Button>
          )
        }
      />
      {adding && <SupplierForm onDone={() => setAdding(false)} />}
      <DataTable
        headers={["Supplier", "We owe", "Late amount", "Paid in advance", ""]}
        empty={
          suppliers.data?.length === 0 &&
          "No suppliers yet. A supplier is also added when you order from it."
        }
      >
        {suppliers.data?.map(row => (
          <tr key={row.id}>
            <Cell className="font-medium">
              <Name>{row.name}</Name>
              {row.status === "archived" && (
                <span className="ms-2 text-xs font-normal text-muted-foreground">
                  {tr("Archived")}
                </span>
              )}
              <p className="text-xs font-normal text-muted-foreground">
                <Name>
                  {[row.contactName, row.phone].filter(Boolean).join(" · ")}
                </Name>
              </p>
            </Cell>
            <Cell className="font-medium">
              {formatCurrency(row.owed, row.currency)}
            </Cell>
            <Cell className={Number(row.late) ? "text-destructive" : ""}>
              {formatCurrency(row.late, row.currency)}
            </Cell>
            <Cell>{formatCurrency(row.advance, row.currency)}</Cell>
            <Cell className="text-end">
              <Button size="sm" variant="outline" asChild>
                <Link href={`/suppliers/${row.id}`}>{tr("Open")}</Link>
              </Button>
            </Cell>
          </tr>
        ))}
      </DataTable>
    </section>
  );
}

type InvoiceLine = {
  key: string;
  purchaseOrderId?: string;
  expenseAccountId: string;
  description: string;
  quantity: string;
  max?: number;
  unitCost: string;
  taxRate: string;
};

function InvoiceForm({
  details,
  onDone,
}: {
  details: Details;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const { supplier, currency } = details;
  const choices = trpc.suppliers.accounts.useQuery();
  const [reference, setReference] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(isoDay());
  const [dueDate, setDueDate] = useState(isoDay(supplier.paymentDays));
  // What arrived and was not invoiced is filled in, because that is the usual invoice.
  const [lines, setLines] = useState<InvoiceLine[]>(() =>
    details.awaitingInvoice.map(order => ({
      key: order.id,
      purchaseOrderId: order.id,
      expenseAccountId: "",
      description: order.productName,
      quantity: String(order.quantity),
      max: order.quantity,
      unitCost: order.unitCost,
      taxRate: "0",
    }))
  );
  // Sending the same form twice repeats this id, so the server saves one invoice.
  const requestId = useMemo(
    () => crypto.randomUUID(),
    [reference, invoiceDate, dueDate, lines]
  );
  const record = trpc.suppliers.invoices.record.useMutation(
    saved("Supplier invoice recorded.", async () => {
      await utils.suppliers.invalidate();
      onDone();
    })
  );
  const change = (key: string, patch: Partial<InvoiceLine>) =>
    setLines(current =>
      current.map(line => (line.key === key ? { ...line, ...patch } : line))
    );
  const total = lines.reduce(
    (sum, line) =>
      sum +
      Number(line.quantity) *
        Number(line.unitCost) *
        (1 + Number(line.taxRate) / 100),
    0
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    record.mutate({
      requestId,
      supplierId: supplier.id,
      reference,
      invoiceDate,
      dueDate,
      lines: lines.map(line => ({
        purchaseOrderId: line.purchaseOrderId,
        expenseAccountId: line.expenseAccountId || undefined,
        description: line.description,
        quantity: Number(line.quantity),
        unitCost: Number(line.unitCost),
        taxRate: Number(line.taxRate),
      })),
    });
  };
  const input = (
    line: InvoiceLine,
    field: "quantity" | "unitCost" | "taxRate",
    limits: { min: string; max?: number; step: string }
  ) => (
    <Input
      required
      type="number"
      {...limits}
      value={line[field]}
      onChange={event => change(line.key, { [field]: event.target.value })}
    />
  );
  return (
    <Card>
      <CardContent className="p-5">
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Number on the supplier's invoice">
              <Input
                required
                value={reference}
                onChange={event => setReference(event.target.value)}
              />
            </Field>
            <Field label="Invoice date">
              <Input
                required
                type="date"
                value={invoiceDate}
                onChange={event => setInvoiceDate(event.target.value)}
              />
            </Field>
            <Field label="Payment due">
              <Input
                required
                type="date"
                min={invoiceDate}
                value={dueDate}
                onChange={event => setDueDate(event.target.value)}
              />
            </Field>
          </div>
          {lines.map(line => (
            <div
              key={line.key}
              className="grid items-end gap-3 border-t pt-4 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
            >
              {line.purchaseOrderId ? (
                <div className="text-sm">
                  <p className="font-medium">
                    <Name>{line.description}</Name>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {tr("Received, not invoiced yet")}: {formatNumber(line.max)}
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Expense">
                    <select
                      required
                      className={selectClass}
                      value={line.expenseAccountId}
                      onChange={event =>
                        change(line.key, {
                          expenseAccountId: event.target.value,
                        })
                      }
                    >
                      <option value="">{tr("Choose an account")}</option>
                      {choices.data?.charge.map(account => (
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
                      value={line.description}
                      onChange={event =>
                        change(line.key, { description: event.target.value })
                      }
                    />
                  </Field>
                </div>
              )}
              <Field label="Quantity">
                {input(line, "quantity", {
                  min: "1",
                  max: line.max,
                  step: "1",
                })}
              </Field>
              <Field label="Unit cost">
                {input(line, "unitCost", { min: "0", step: "0.01" })}
              </Field>
              <Field label="Tax %">
                {input(line, "taxRate", { min: "0", max: 100, step: "0.01" })}
              </Field>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={tr("Remove line")}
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setLines(current => [
                  ...current,
                  {
                    key: crypto.randomUUID(),
                    expenseAccountId: "",
                    description: "",
                    quantity: "1",
                    unitCost: "",
                    taxRate: "0",
                  },
                ])
              }
            >
              {tr("Add a service or expense")}
            </Button>
            <p className="font-medium">
              {tr("Total with tax")}: {formatCurrency(total, currency)}
            </p>
            <div className="flex gap-2">
              <Button disabled={record.isPending || !lines.length}>
                {tr("Save invoice")}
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

function PaymentForm({
  supplierId,
  invoice,
  onDone,
}: {
  supplierId: string;
  invoice?: { id: string; left: string };
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const money = trpc.suppliers.accounts.useQuery().data?.money ?? [];
  const [form, setForm] = useState({
    amount: invoice?.left ?? "",
    method: "bank_transfer" as keyof typeof paymentMethods,
    moneyAccountId: "",
    reference: "",
    paidOn: isoDay(),
    dueDate: isoDay(),
    bankName: "",
  });
  const requestId = useMemo(() => crypto.randomUUID(), [form]);
  const set =
    (field: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  const record = trpc.suppliers.payments.record.useMutation(
    saved("Payment to the supplier saved.", async () => {
      await utils.suppliers.invalidate();
      onDone();
    })
  );
  const isCheque = form.method === "cheque";
  const kind = form.method === "cash" ? "cash" : "bank";
  const accounts = money.filter(account => account.moneyKind === kind);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={event => {
        event.preventDefault();
        record.mutate({
          requestId,
          supplierId,
          invoiceId: invoice?.id,
          amount: Number(form.amount),
          method: form.method,
          moneyAccountId:
            accounts.find(account => account.id === form.moneyAccountId)?.id ??
            accounts[0]?.id,
          reference: form.reference || undefined,
          paidOn: form.paidOn,
          cheque: isCheque
            ? { dueDate: form.dueDate, bankName: form.bankName || undefined }
            : undefined,
        });
      }}
    >
      <Field label="Amount">
        <Input
          required
          type="number"
          min="0.01"
          max={invoice?.left}
          step="0.01"
          value={form.amount}
          onChange={set("amount")}
        />
      </Field>
      <Field label="Payment method">
        <select
          className={selectClass}
          value={form.method}
          onChange={set("method")}
        >
          {Object.entries(paymentMethods).map(([value, label]) => (
            <option key={value} value={value}>
              {tr(label)}
            </option>
          ))}
        </select>
      </Field>
      {!isCheque && accounts.length > 1 && (
        <Field label="Paid from">
          <select
            className={selectClass}
            value={form.moneyAccountId}
            onChange={set("moneyAccountId")}
          >
            {accounts.map(account => (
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
      <Field label="Receipt or cheque number">
        <Input value={form.reference} onChange={set("reference")} />
      </Field>
      <Field label="Payment date">
        <Input
          required
          type="date"
          max={isoDay()}
          value={form.paidOn}
          onChange={set("paidOn")}
        />
      </Field>
      {isCheque && (
        <>
          <Field label="Cheque due date">
            <Input
              required
              type="date"
              value={form.dueDate}
              onChange={set("dueDate")}
            />
          </Field>
          <Field label="Bank on the cheque">
            <Input value={form.bankName} onChange={set("bankName")} />
          </Field>
        </>
      )}
      <Button disabled={record.isPending}>{tr("Save the payment")}</Button>
      <Button type="button" variant="outline" onClick={onDone}>
        {tr("Cancel")}
      </Button>
    </form>
  );
}

export function SupplierDetail() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const allowed = !!user && readers.includes(user.role);
  const query = trpc.suppliers.get.useQuery({ id }, { enabled: allowed });
  // What is open: "edit", "invoice", "advance", "pay:<invoice>" or "undo:<record>".
  const [open, setOpen] = useState<string | null>(null);
  const close = () => setOpen(null);
  const refresh = async () => {
    await utils.suppliers.invalidate();
    close();
  };
  const voidInvoice = trpc.suppliers.invoices.void.useMutation(
    saved("Correction recorded.", refresh)
  );
  const reverse = trpc.suppliers.payments.reverse.useMutation(
    saved("Correction recorded.", refresh)
  );
  const takeAdvance = trpc.suppliers.payments.useAdvance.useMutation(
    saved("The advance was used.", refresh)
  );
  if (!allowed) return <AccessDenied />;
  if (!query.data)
    return (
      <p className="p-10 text-center text-muted-foreground">
        {tr(query.error ? query.error.message : "Loading…")}
      </p>
    );
  const { supplier, currency, invoices, payments, advance, awaitingInvoice } =
    query.data;
  const keepsBooks = bookkeepers.includes(user.role);
  const today = isoDay();
  const owed = invoices
    .filter(invoice => invoice.currency === currency)
    .reduce((sum, invoice) => sum + Number(invoice.left), 0);
  const reversed = new Set(payments.map(row => row.reversesPaymentId));
  const hasAdvance = Number(advance) > 0;
  return (
    <section className="space-y-5">
      <PageHeader
        title={<Name>{supplier.name}</Name>}
        description={
          <Name>
            {[
              supplier.contactName,
              supplier.phone,
              supplier.email,
              supplier.address,
              supplier.taxNumber,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Name>
        }
        actions={
          <>
            {keepsBooks && (
              <>
                <Button onClick={() => setOpen("invoice")}>
                  {tr("Record an invoice")}
                </Button>
                <Button variant="outline" onClick={() => setOpen("advance")}>
                  {tr("Pay in advance")}
                </Button>
              </>
            )}
            {writers.includes(user.role) && (
              <Button variant="outline" onClick={() => setOpen("edit")}>
                {tr("Edit details")}
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link href="/suppliers">{tr("All suppliers")}</Link>
            </Button>
          </>
        }
      />
      {open === "edit" && <SupplierForm supplier={supplier} onDone={close} />}
      {open === "invoice" && (
        <InvoiceForm details={query.data} onDone={close} />
      )}
      {open === "advance" && (
        <Card>
          <CardContent className="p-5">
            <PaymentForm supplierId={supplier.id} onDone={close} />
          </CardContent>
        </Card>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={tr("We owe")} value={formatCurrency(owed, currency)} />
        <Stat
          label={tr("Paid in advance")}
          value={formatCurrency(advance, currency)}
        />
        <Stat
          label={tr("Received, not invoiced yet")}
          value={formatCurrency(
            awaitingInvoice
              .filter(order => order.currency === currency)
              .reduce(
                (sum, order) => sum + order.quantity * Number(order.unitCost),
                0
              ),
            currency
          )}
        />
      </div>
      <h2 className="text-base font-medium">{tr("Invoices")}</h2>
      <DataTable
        headers={["Invoice", "Products", "Total", "Left to pay", "Due", ""]}
        empty={!invoices.length && "No invoices from this supplier yet."}
      >
        {invoices.map(invoice => {
          const isOpen = Number(invoice.left) > 0;
          const late = isOpen && invoice.dueDate < today;
          return (
            <tr key={invoice.id}>
              <Cell className="font-medium">
                <Name>{invoice.reference}</Name>
                <p className="text-xs font-normal text-muted-foreground">
                  {formatDate(atNoon(invoice.invoiceDate))}
                </p>
              </Cell>
              <Cell>
                {invoice.lines.map(line => (
                  <p key={line.id}>
                    <Name>{line.description}</Name> ×{" "}
                    {formatNumber(line.quantity)}{" "}
                    <span className="text-xs text-muted-foreground">
                      {formatCurrency(line.unitCost, invoice.currency)}
                    </span>
                  </p>
                ))}
              </Cell>
              <Cell>{formatCurrency(invoice.total, invoice.currency)}</Cell>
              <Cell className="font-medium">
                {invoice.status === "voided"
                  ? tr("Voided")
                  : isOpen
                    ? formatCurrency(invoice.left, invoice.currency)
                    : tr("Paid")}
              </Cell>
              <Cell className={late ? "font-medium text-destructive" : ""}>
                {formatDate(atNoon(invoice.dueDate))}
                {late && ` · ${tr("Late")}`}
              </Cell>
              <Cell>
                {open === `pay:${invoice.id}` ? (
                  <PaymentForm
                    supplierId={supplier.id}
                    invoice={invoice}
                    onDone={close}
                  />
                ) : open === `undo:${invoice.id}` ? (
                  <ReasonForm
                    pending={voidInvoice.isPending}
                    onCancel={close}
                    onConfirm={reason =>
                      voidInvoice.mutate({ id: invoice.id, reason })
                    }
                  />
                ) : (
                  keepsBooks &&
                  invoice.status === "recorded" && (
                    <div className="flex justify-end gap-2">
                      {isOpen && (
                        <Button
                          size="sm"
                          onClick={() => setOpen(`pay:${invoice.id}`)}
                        >
                          {tr("Pay")}
                        </Button>
                      )}
                      {isOpen && hasAdvance && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={takeAdvance.isPending}
                          onClick={() =>
                            takeAdvance.mutate({ invoiceId: invoice.id })
                          }
                        >
                          {tr("Use the advance")}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setOpen(`undo:${invoice.id}`)}
                      >
                        {tr("Void")}
                      </Button>
                    </div>
                  )
                )}
              </Cell>
            </tr>
          );
        })}
      </DataTable>
      <h2 className="text-base font-medium">{tr("Paid to the supplier")}</h2>
      <DataTable
        headers={["Date", "Payment method", "Amount", ""]}
        empty={!payments.length && "Nothing was paid to this supplier yet."}
      >
        {payments.map(payment => (
          <tr key={payment.id}>
            <Cell>{formatDate(atNoon(payment.paidOn))}</Cell>
            <Cell>
              {payment.method !== "advance" &&
                tr(paymentMethods[payment.method])}
              {payment.reference && (
                <>
                  {" · "}
                  <Name>{payment.reference}</Name>
                </>
              )}
              <p className="text-xs text-muted-foreground">
                {payment.reversesPaymentId
                  ? tr("Taken back")
                  : payment.invoiceId
                    ? `${tr("Invoice")} ${invoices.find(row => row.id === payment.invoiceId)?.reference}`
                    : tr("Paid in advance")}
              </p>
            </Cell>
            <Cell className="font-medium">
              {formatCurrency(payment.amount, payment.currency)}
            </Cell>
            <Cell>
              {open === `undo:${payment.id}` ? (
                <ReasonForm
                  pending={reverse.isPending}
                  onCancel={close}
                  onConfirm={reason =>
                    reverse.mutate({ id: payment.id, reason })
                  }
                />
              ) : (
                keepsBooks &&
                !payment.reversesPaymentId &&
                !reversed.has(payment.id) && (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setOpen(`undo:${payment.id}`)}
                    >
                      {tr("Take back the payment")}
                    </Button>
                  </div>
                )
              )}
            </Cell>
          </tr>
        ))}
      </DataTable>
    </section>
  );
}
