import { PageHeader } from "@/components/Page";
import { FormEvent, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { CustomerBalances } from "@/components/sales/CustomerBalances";
import {
  DataTable,
  isoDay,
  Name,
  useSalesRefresh,
} from "@/components/sales/parts";
import { PriceLists } from "@/components/sales/PriceLists";
import { SalesSummary } from "@/components/sales/SalesSummary";
import { Field, selectClass } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { AccessDenied } from "./Tenants";

const readers = ["admin", "manager", "rep", "exec", "accountant"];
const sellers = ["admin", "manager", "rep"];
const managers = ["admin", "manager"];
const collectors = [...sellers, "accountant"];
const refunders = [...managers, "accountant"];
export const paymentMethods = {
  cash: "Cash",
  cheque: "Cheque",
  bank_transfer: "Bank transfer",
  other: "Other",
} as const;
const orderStatuses = {
  submitted: "Waiting for invoice",
  invoiced: "Invoiced",
  cancelled: "Cancelled",
} as const;

const newLine = () => ({
  key: crypto.randomUUID(),
  productId: "",
  quantity: "1",
  discount: "0",
  /** Empty until someone changes what the offer gives. */
  bonus: "",
});

function NewOrder({ role, onDone }: { role: string; onDone: () => void }) {
  const has = useFeatures();
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const accounts = trpc.crm.accounts.list.useQuery();
  const products = trpc.sales.products.list.useQuery();
  const currency = trpc.company.settings.useQuery().data?.currency;
  const [accountId, setAccountId] = useState("");
  const prices = trpc.sales.orders.pricesFor.useQuery(
    { accountId },
    { enabled: !!accountId }
  );
  const [note, setNote] = useState("");
  const [lines, setLines] = useState([newLine()]);
  // Sending the same form twice repeats this id, so the server saves one order.
  const requestId = useMemo(
    () => crypto.randomUUID(),
    [accountId, note, lines]
  );
  const options = refresh("Order sent.");
  const create = trpc.sales.orders.create.useMutation({
    ...options,
    onSuccess: async () => {
      await options.onSuccess();
      onDone();
    },
  });
  // Until a customer is chosen these are the usual prices.
  const active = (
    products.data?.filter(item => item.status === "active") ?? []
  ).map(product => ({
    ...product,
    offer: null as { buyQuantity: number; freeQuantity: number } | null,
    ...prices.data?.find(price => price.productId === product.id),
  }));
  const change = (key: string, patch: Partial<ReturnType<typeof newLine>>) =>
    setLines(current =>
      current.map(line => (line.key === key ? { ...line, ...patch } : line))
    );
  // A preview only: the server calculates the saved amounts.
  const total = lines.reduce((sum, line) => {
    const product = active.find(item => item.id === line.productId);
    if (!product) return sum;
    return (
      sum +
      Number(product.unitPrice) *
        Number(line.quantity) *
        (1 - Number(line.discount) / 100) *
        (1 + Number(product.taxRate) / 100)
    );
  }, 0);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({
      requestId,
      accountId,
      note: note || undefined,
      lines: lines.map(line => ({
        productId: line.productId,
        quantity: Number(line.quantity),
        discountPercent: Number(line.discount),
        bonusQuantity: line.bonus === "" ? undefined : Number(line.bonus),
      })),
    });
  };
  return (
    <Card>
      <CardContent className="p-5">
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Customer">
              <select
                required
                className={selectClass}
                value={accountId}
                onChange={event => setAccountId(event.target.value)}
              >
                <option value="">{tr("Choose an account")}</option>
                {accounts.data?.map(account => (
                  <option
                    key={account.id}
                    value={account.id}
                    data-i18n-dynamic="true"
                  >
                    {account.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Note">
              <Input
                value={note}
                onChange={event => setNote(event.target.value)}
              />
            </Field>
          </div>
          {lines.map(line => {
            const offer = active.find(
              item => item.id === line.productId
            )?.offer;
            const free = offer
              ? Math.floor(Number(line.quantity) / offer.buyQuantity) *
                offer.freeQuantity
              : 0;
            return (
              <div key={line.key} className="grid gap-1.5">
                <div className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                  <Field label="Product">
                    <select
                      required
                      className={selectClass}
                      value={line.productId}
                      onChange={event =>
                        change(line.key, { productId: event.target.value })
                      }
                    >
                      <option value="">{tr("Choose a product")}</option>
                      {active.map(product => (
                        <option
                          key={product.id}
                          value={product.id}
                          data-i18n-dynamic="true"
                        >
                          {product.name} (
                          {formatCurrency(product.unitPrice, product.currency)})
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Quantity">
                    <Input
                      required
                      type="number"
                      min="1"
                      step="1"
                      value={line.quantity}
                      onChange={event =>
                        change(line.key, { quantity: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="Discount %">
                    <Input
                      required
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={line.discount}
                      onChange={event =>
                        change(line.key, { discount: event.target.value })
                      }
                    />
                  </Field>
                  {has("priceLists") && (
                    <Field label="Free units">
                      <Input
                        type="number"
                        min="0"
                        max={managers.includes(role) ? undefined : free}
                        step="1"
                        placeholder={String(free)}
                        value={line.bonus}
                        onChange={event =>
                          change(line.key, { bonus: event.target.value })
                        }
                      />
                    </Field>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={tr("Remove line")}
                    disabled={lines.length === 1}
                    onClick={() =>
                      setLines(current =>
                        current.filter(item => item.key !== line.key)
                      )
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {offer && (
                  <p className="text-xs text-muted-foreground">
                    {tr("Offer")}: {tr("buy")} {formatNumber(offer.buyQuantity)}{" "}
                    {tr("and get free")} {formatNumber(offer.freeQuantity)}
                  </p>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setLines(current => [...current, newLine()])}
            >
              {tr("Add another product")}
            </Button>
            <p className="font-medium">
              {tr("Total with tax")}:{" "}
              {currency && formatCurrency(total, currency)}
            </p>
            <div className="flex gap-2">
              <Button disabled={create.isPending}>{tr("Send order")}</Button>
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

function IssueInvoice({
  orderId,
  overCredit,
  paymentDays,
  onDone,
}: {
  orderId: string;
  overCredit: boolean;
  paymentDays: number | null;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const sites = trpc.inventory.sites.list.useQuery();
  const [siteId, setSiteId] = useState("");
  const [dueDate, setDueDate] = useState(isoDay(paymentDays ?? 30));
  const [creditReason, setCreditReason] = useState("");
  const options = refresh("Invoice issued and stock deducted.");
  const issue = trpc.sales.invoices.issue.useMutation({
    ...options,
    onSuccess: async () => {
      await options.onSuccess();
      onDone();
    },
  });
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={event => {
        event.preventDefault();
        issue.mutate({
          orderId,
          siteId,
          dueDate,
          creditReason: creditReason || undefined,
        });
      }}
    >
      <Field label="Take stock from">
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
              <option key={site.id} value={site.id} data-i18n-dynamic="true">
                {site.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Payment due">
        <Input
          required
          type="date"
          value={dueDate}
          onChange={event => setDueDate(event.target.value)}
        />
      </Field>
      {overCredit && (
        <Field label="Reason to go over the credit limit">
          <Input
            required
            minLength={5}
            value={creditReason}
            onChange={event => setCreditReason(event.target.value)}
          />
        </Field>
      )}
      <Button disabled={issue.isPending}>{tr("Issue invoice")}</Button>
      <Button type="button" variant="outline" onClick={onDone}>
        {tr("Cancel")}
      </Button>
    </form>
  );
}

function Orders({ role }: { role: string }) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const orders = trpc.sales.orders.list.useQuery();
  const [adding, setAdding] = useState(false);
  const [invoicing, setInvoicing] = useState<string | null>(null);
  const cancel = trpc.sales.orders.cancel.useMutation(
    refresh("Order cancelled.")
  );
  return (
    <div className="space-y-4">
      {adding ? (
        <NewOrder role={role} onDone={() => setAdding(false)} />
      ) : (
        sellers.includes(role) && (
          <Button onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            {tr("New order")}
          </Button>
        )
      )}
      <DataTable
        headers={["Order", "Customer", "Products", "Total", "Status", ""]}
        empty={orders.data?.length === 0 && "No orders yet."}
      >
        {orders.data?.map(order => (
          <tr key={order.id}>
            <td className="px-4 py-3 font-medium">
              #{order.orderNumber}
              <p className="text-xs font-normal text-muted-foreground">
                {formatDate(order.createdAt)}
              </p>
            </td>
            <td className="px-4 py-3">
              <Link
                href={`/crm/accounts/${order.accountId}`}
                className="hover:underline"
              >
                <Name>{order.accountName}</Name>
              </Link>
              <p className="text-xs text-muted-foreground">
                <Name>{order.sellerName}</Name>
              </p>
            </td>
            <td className="px-4 py-3">
              {order.lines.map(line => (
                <p key={line.id}>
                  <Name>{line.productName}</Name> ×{" "}
                  {formatNumber(line.quantity)}
                  {line.bonusQuantity > 0 &&
                    ` + ${formatNumber(line.bonusQuantity)} ${tr("free")}`}
                  {Number(line.discountPercent) > 0 &&
                    ` (−${formatNumber(line.discountPercent)}%)`}
                </p>
              ))}
              {order.note && (
                <p className="text-xs text-muted-foreground">
                  <Name>{order.note}</Name>
                </p>
              )}
            </td>
            <td className="px-4 py-3 font-medium">
              {formatCurrency(order.total, order.currency)}
            </td>
            <td className="px-4 py-3">
              {tr(orderStatuses[order.status])}
              {order.overCredit && (
                <p className="text-xs text-destructive">
                  {tr("Over the credit limit")}
                </p>
              )}
            </td>
            <td className="px-4 py-3">
              {order.status === "submitted" &&
                (invoicing === order.id ? (
                  <IssueInvoice
                    orderId={order.id}
                    overCredit={order.overCredit}
                    paymentDays={order.paymentDays}
                    onDone={() => setInvoicing(null)}
                  />
                ) : (
                  <div className="flex justify-end gap-2">
                    {managers.includes(role) && (
                      <Button size="sm" onClick={() => setInvoicing(order.id)}>
                        {tr("Create invoice")}
                      </Button>
                    )}
                    {sellers.includes(role) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={cancel.isPending}
                        onClick={() => cancel.mutate({ id: order.id })}
                      >
                        {tr("Cancel order")}
                      </Button>
                    )}
                  </div>
                ))}
            </td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

/** Money received from the customer or, when `refund` is set, given back to them. */
function Collect({
  invoiceId,
  outstanding,
  refund = false,
  onDone,
}: {
  invoiceId: string;
  outstanding: string;
  refund?: boolean;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const [amount, setAmount] = useState(outstanding);
  const [method, setMethod] = useState<keyof typeof paymentMethods>("cash");
  const [reference, setReference] = useState("");
  const [dueDate, setDueDate] = useState(isoDay(0));
  const [bankName, setBankName] = useState("");
  const [moneyAccountId, setMoneyAccountId] = useState("");
  const { user } = useAuth();
  const has = useFeatures();
  // A representative's money goes to the main cash box or bank account.
  const choosesAccount = has("accounting") && user?.role !== "rep";
  const isCheque = method === "cheque";
  const accounts = (
    trpc.accounting.accounts.money.useQuery(undefined, {
      enabled: choosesAccount,
    }).data ?? []
  ).filter(
    account => account.moneyKind === (method === "cash" ? "cash" : "bank")
  );
  // Sending the same form twice repeats this id, so the server saves one payment.
  const requestId = useMemo(
    () => crypto.randomUUID(),
    [amount, method, reference, dueDate, bankName, moneyAccountId]
  );
  const options = refresh(refund ? "Refund recorded." : "Payment recorded.");
  const saved = {
    ...options,
    onSuccess: async () => {
      await options.onSuccess();
      onDone();
    },
  };
  const record = trpc.sales.payments.record.useMutation(saved);
  const giveBack = trpc.sales.payments.refund.useMutation(saved);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={event => {
        event.preventDefault();
        (refund ? giveBack : record).mutate({
          requestId,
          invoiceId,
          amount: Number(amount),
          method,
          reference: reference || undefined,
          cheque: isCheque
            ? { dueDate, bankName: bankName || undefined }
            : undefined,
          moneyAccountId: isCheque
            ? undefined
            : (accounts.find(account => account.id === moneyAccountId)?.id ??
              accounts[0]?.id),
        });
      }}
    >
      <Field label="Amount">
        <Input
          required
          type="number"
          min="0.01"
          max={outstanding}
          step="0.01"
          value={amount}
          onChange={event => setAmount(event.target.value)}
        />
      </Field>
      <Field label="Payment method">
        <select
          className={selectClass}
          value={method}
          onChange={event =>
            setMethod(event.target.value as keyof typeof paymentMethods)
          }
        >
          {Object.entries(paymentMethods).map(([value, label]) => (
            <option key={value} value={value}>
              {tr(label)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Receipt or cheque number">
        <Input
          value={reference}
          onChange={event => setReference(event.target.value)}
        />
      </Field>
      {isCheque && (
        <>
          <Field label="Cheque due date">
            <Input
              required
              type="date"
              value={dueDate}
              onChange={event => setDueDate(event.target.value)}
            />
          </Field>
          <Field label="Bank on the cheque">
            <Input
              value={bankName}
              onChange={event => setBankName(event.target.value)}
            />
          </Field>
        </>
      )}
      {!isCheque && accounts.length > 1 && (
        <Field label={refund ? "Paid from" : "Into account"}>
          <select
            className={selectClass}
            value={moneyAccountId}
            onChange={event => setMoneyAccountId(event.target.value)}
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
      <Button disabled={record.isPending || giveBack.isPending}>
        {tr(refund ? "Save refund" : "Save payment")}
      </Button>
      <Button type="button" variant="outline" onClick={onDone}>
        {tr("Cancel")}
      </Button>
    </form>
  );
}

function Invoices({ role }: { role: string }) {
  const { tr } = useLanguage();
  const invoices = trpc.sales.invoices.list.useQuery();
  const [collecting, setCollecting] = useState<string | null>(null);
  const today = isoDay(0);
  return (
    <DataTable
      headers={["Invoice", "Customer", "Total", "Left to pay", "Due", ""]}
      empty={invoices.data?.length === 0 && "No invoices yet."}
    >
      {invoices.data?.map(invoice => {
        const open = Number(invoice.outstanding) > 0;
        const credit = -Number(invoice.outstanding);
        const late = open && invoice.dueDate < today;
        return (
          <tr key={invoice.id}>
            <td className="px-4 py-3 font-medium">
              #{invoice.invoiceNumber}
              <p className="text-xs font-normal text-muted-foreground">
                {formatDate(invoice.createdAt)}
              </p>
            </td>
            <td className="px-4 py-3">
              <Link
                href={`/crm/accounts/${invoice.accountId}`}
                className="hover:underline"
              >
                <Name>{invoice.accountName}</Name>
              </Link>
            </td>
            <td className="px-4 py-3">
              {formatCurrency(invoice.total, invoice.currency)}
            </td>
            <td className="px-4 py-3 font-medium">
              {invoice.status === "voided"
                ? tr("Voided")
                : open
                  ? formatCurrency(invoice.outstanding, invoice.currency)
                  : credit > 0
                    ? `${tr("Owed to the customer")} ${formatCurrency(credit, invoice.currency)}`
                    : tr("Paid")}
            </td>
            <td
              className={`px-4 py-3 ${late ? "font-medium text-destructive" : ""}`}
            >
              {formatDate(`${invoice.dueDate}T12:00:00`)}
              {late && ` · ${tr("Late")}`}
            </td>
            <td className="px-4 py-3">
              {collecting === invoice.id ? (
                <Collect
                  invoiceId={invoice.id}
                  outstanding={
                    credit > 0 ? credit.toFixed(2) : invoice.outstanding
                  }
                  refund={credit > 0}
                  onDone={() => setCollecting(null)}
                />
              ) : (
                <div className="flex justify-end gap-2">
                  {open && collectors.includes(role) && (
                    <Button size="sm" onClick={() => setCollecting(invoice.id)}>
                      {tr("Collect")}
                    </Button>
                  )}
                  {credit > 0 && refunders.includes(role) && (
                    <Button size="sm" onClick={() => setCollecting(invoice.id)}>
                      {tr("Refund")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/sales/invoices/${invoice.id}`}>
                      {tr("Open")}
                    </Link>
                  </Button>
                </div>
              )}
            </td>
          </tr>
        );
      })}
    </DataTable>
  );
}

const emptyProduct = { code: "", name: "", unitPrice: "", taxRate: "0" };

function Products({ role }: { role: string }) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const products = trpc.sales.products.list.useQuery();
  const currency = trpc.company.settings.useQuery().data?.currency;
  const [form, setForm] = useState(emptyProduct);
  const [editing, setEditing] = useState<{
    id: string;
    unitPrice: string;
    taxRate: string;
  } | null>(null);
  const added = refresh("Product added.");
  const create = trpc.sales.products.create.useMutation({
    ...added,
    onSuccess: async () => {
      setForm(emptyProduct);
      await added.onSuccess();
    },
  });
  const saved = refresh("Product updated.");
  const update = trpc.sales.products.update.useMutation({
    ...saved,
    onSuccess: async () => {
      setEditing(null);
      await saved.onSuccess();
    },
  });
  const canManage = managers.includes(role);
  const set =
    (field: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  return (
    <div className="space-y-4">
      {canManage && (
        <Card>
          <CardContent className="p-5">
            <form
              className="grid items-end gap-3 sm:grid-cols-5"
              onSubmit={event => {
                event.preventDefault();
                create.mutate({
                  code: form.code,
                  name: form.name,
                  unitPrice: Number(form.unitPrice),
                  taxRate: Number(form.taxRate),
                });
              }}
            >
              <Field label="Product code">
                <Input required value={form.code} onChange={set("code")} />
              </Field>
              <Field label="Product name">
                <Input
                  required
                  minLength={2}
                  value={form.name}
                  onChange={set("name")}
                />
              </Field>
              <Field label="Unit price">
                <Input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={currency}
                  value={form.unitPrice}
                  onChange={set("unitPrice")}
                />
              </Field>
              <Field label="Tax %">
                <Input
                  required
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={form.taxRate}
                  onChange={set("taxRate")}
                />
              </Field>
              <Button disabled={create.isPending}>{tr("Add product")}</Button>
            </form>
            <p className="mt-3 text-xs text-muted-foreground">
              {tr(
                "Use the same product name in Warehouse Inventory, so invoices can deduct its stock."
              )}
            </p>
          </CardContent>
        </Card>
      )}
      <DataTable
        headers={["Code", "Product", "Unit price", "Tax %", "Status", ""]}
        empty={products.data?.length === 0 && "No products yet."}
      >
        {products.data?.map(product => {
          const edit = editing?.id === product.id ? editing : null;
          const save = (patch: { status?: "active" | "archived" }) =>
            update.mutate({
              id: product.id,
              unitPrice: edit ? Number(edit.unitPrice) : undefined,
              taxRate: Number(edit?.taxRate ?? product.taxRate),
              status: patch.status ?? product.status,
            });
          return (
            <tr key={product.id}>
              <td className="px-4 py-3">
                <Name>{product.code}</Name>
              </td>
              <td className="px-4 py-3 font-medium">
                <Name>{product.name}</Name>
              </td>
              <td className="px-4 py-3">
                {edit ? (
                  <span className="flex items-center gap-2">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      aria-label={tr("Unit price")}
                      value={edit.unitPrice}
                      onChange={event =>
                        setEditing({ ...edit, unitPrice: event.target.value })
                      }
                    />
                    {currency}
                  </span>
                ) : (
                  formatCurrency(product.unitPrice, product.currency)
                )}
              </td>
              <td className="px-4 py-3">
                {edit ? (
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    aria-label={tr("Tax %")}
                    value={edit.taxRate}
                    onChange={event =>
                      setEditing({ ...edit, taxRate: event.target.value })
                    }
                  />
                ) : (
                  formatNumber(product.taxRate)
                )}
              </td>
              <td className="px-4 py-3">
                {tr(product.status === "active" ? "On sale" : "Stopped")}
              </td>
              <td className="px-4 py-3">
                {canManage && (
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={update.isPending}
                      onClick={() =>
                        edit
                          ? save({})
                          : setEditing({
                              id: product.id,
                              unitPrice: product.unitPrice,
                              taxRate: product.taxRate,
                            })
                      }
                    >
                      {tr(edit ? "Save" : "Change price")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={update.isPending}
                      onClick={() =>
                        save({
                          status:
                            product.status === "active" ? "archived" : "active",
                        })
                      }
                    >
                      {tr(
                        product.status === "active"
                          ? "Stop selling"
                          : "Sell again"
                      )}
                    </Button>
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </DataTable>
    </div>
  );
}

export default function SalesPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const has = useFeatures();
  if (!user || !readers.includes(user.role)) return <AccessDenied />;
  return (
    <section className="space-y-5">
      <PageHeader title={tr("Sales & Collections")} />
      <Tabs defaultValue="orders">
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="orders">{tr("Orders")}</TabsTrigger>
          <TabsTrigger value="invoices">{tr("Invoices")}</TabsTrigger>
          <TabsTrigger value="balances">{tr("Customer balances")}</TabsTrigger>
          <TabsTrigger value="products">{tr("Products & prices")}</TabsTrigger>
          {has("priceLists") && user.role !== "rep" && (
            <TabsTrigger value="lists">
              {tr("Price lists & offers")}
            </TabsTrigger>
          )}
          <TabsTrigger value="summary">{tr("Sales summary")}</TabsTrigger>
        </TabsList>
        <TabsContent value="orders">
          <Orders role={user.role} />
        </TabsContent>
        <TabsContent value="invoices">
          <Invoices role={user.role} />
        </TabsContent>
        <TabsContent value="balances">
          <CustomerBalances role={user.role} />
        </TabsContent>
        <TabsContent value="products">
          <Products role={user.role} />
        </TabsContent>
        <TabsContent value="lists">
          <PriceLists role={user.role} />
        </TabsContent>
        <TabsContent value="summary">
          <SalesSummary />
        </TabsContent>
      </Tabs>
    </section>
  );
}
