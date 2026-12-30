import { FormEvent, ReactNode, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { badgeTone, PageHeader } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
} from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import {
  itemTypes,
  receiverTypes,
  taxSubtypes,
  unitTypes,
  type TaxSubtype,
  type UnitType,
} from "@shared/eInvoicing";
import { AccessDenied } from "./Tenants";

const readers = ["admin", "manager", "exec"];
const managers = ["admin", "manager"];

const statuses = {
  awaiting_signature: { label: "Waiting for the signature", tone: "pending" },
  signed: { label: "Being sent", tone: "pending" },
  submitted: { label: "Being checked", tone: "pending" },
  valid: { label: "Accepted", tone: "approved" },
  invalid: { label: "Not accepted", tone: "failed" },
  rejected: { label: "Refused by the customer", tone: "failed" },
  cancelled: { label: "Cancelled", tone: "cancelled" },
  failed: { label: "Not sent", tone: "failed" },
  withdrawn: { label: "Withdrawn", tone: "cancelled" },
} as const;
/** After these, the same invoice can be prepared again. */
const over = ["invalid", "rejected", "cancelled", "failed"];

const Name = ({ children }: { children: ReactNode }) => (
  <span data-i18n-dynamic="true">{children}</span>
);

function useOptions() {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  return (message?: string, onDone?: () => void) => ({
    onSuccess: async () => {
      if (message) toast.success(tr(message));
      await utils.eInvoicing.invalidate();
      onDone?.();
    },
    onError: (error: { message: string }) => {
      // Field checks arrive as a list; the first one is enough to act on.
      let text = error.message;
      try {
        text = JSON.parse(text)[0].message;
      } catch {
        // An ordinary message.
      }
      toast.error(tr(text));
    },
  });
}

function Table({
  headers,
  empty,
  children,
}: {
  headers: string[];
  empty: string | false;
  children: ReactNode;
}) {
  const { tr } = useLanguage();
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[720px] text-start text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {headers.map((header, index) => (
                <th key={index} className="px-4 py-3 text-start">
                  {tr(header)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">{children}</tbody>
        </table>
        {empty && (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {tr(empty)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function TextField({
  label,
  value,
  onChange,
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<React.ComponentProps<"input">, "value" | "onChange">) {
  return (
    <Field label={label}>
      <Input
        required
        value={value}
        onChange={event => onChange(event.target.value)}
        {...input}
      />
    </Field>
  );
}

const emptyAddress = {
  governorate: "",
  city: "",
  street: "",
  buildingNumber: "",
};
type Address = typeof emptyAddress;
function AddressFields({
  value,
  onChange,
}: {
  value: Address;
  onChange: (change: Partial<Address>) => void;
}) {
  return (
    <>
      <TextField
        label="Governorate"
        maxLength={100}
        value={value.governorate}
        onChange={governorate => onChange({ governorate })}
      />
      <TextField
        label="City or district"
        maxLength={100}
        value={value.city}
        onChange={city => onChange({ city })}
      />
      <TextField
        label="Street"
        maxLength={200}
        value={value.street}
        onChange={street => onChange({ street })}
      />
      <TextField
        label="Building number"
        maxLength={100}
        value={value.buildingNumber}
        onChange={buildingNumber => onChange({ buildingNumber })}
      />
    </>
  );
}

type DocumentRow = import("@trpc/server").inferRouterOutputs<
  import("../../../server/routers").AppRouter
>["eInvoicing"]["documents"]["list"][number];

const isReady = (row: DocumentRow) =>
  row.status === "issued" &&
  !row.missing.customer &&
  !row.missing.products.length &&
  !row.waitsForInvoice &&
  (!row.document || over.includes(row.document.status));

function Documents({ role }: { role: string }) {
  const { tr } = useLanguage();
  const options = useOptions();
  const settings = trpc.eInvoicing.settings.get.useQuery();
  const documents = trpc.eInvoicing.documents.list.useQuery(undefined, {
    // The signing program and the tax authority change these in the background.
    refetchInterval: 15_000,
  });
  const prepare = trpc.eInvoicing.documents.prepare.useMutation();
  const withdraw = trpc.eInvoicing.documents.withdraw.useMutation(
    options("Document withdrawn.")
  );
  const refresh = trpc.eInvoicing.documents.refresh.useMutation(options());
  const cancel = trpc.eInvoicing.documents.cancel.useMutation(
    options("Cancellation sent to the tax authority.", () => setCancelling(""))
  );
  const [cancelling, setCancelling] = useState("");
  const [reason, setReason] = useState("");
  const [rate, setRate] = useState("");
  const [sending, setSending] = useState(false);
  const canSend = managers.includes(role) && Boolean(settings.data);
  const rows = documents.data ?? [];
  // A refused document is sent again one at a time, after someone corrected its problem.
  const ready = rows.filter(row => isReady(row) && !row.document);
  const needsRate = rows.some(row => row.currency !== "EGP" && !row.returnId);

  const send = async (chosen: DocumentRow[]) => {
    setSending(true);
    let sent = 0;
    const done = options();
    // Oldest first, and one at a time, because each one locks the company's records.
    for (const row of [...chosen].reverse()) {
      try {
        await prepare.mutateAsync({
          invoiceId: row.invoiceId,
          returnId: row.returnId ?? undefined,
          exchangeRate:
            row.currency !== "EGP" && !row.returnId && rate
              ? Number(rate)
              : undefined,
        });
        sent += 1;
      } catch (error) {
        done.onError(error as Error);
        break;
      }
    }
    await done.onSuccess();
    if (sent)
      toast.success(
        `${tr("Waiting for the signature")}: ${formatNumber(sent)}`
      );
    setSending(false);
  };

  return (
    <div className="space-y-4">
      {settings.isSuccess && !settings.data && (
        <p className="rounded-xl border bg-card p-5 text-sm">
          {tr(
            "Start with the Settings tab: enter the company's tax registration and connect the signing program."
          )}
        </p>
      )}
      {settings.data?.environment === "preprod" && (
        <p className="rounded-xl border bg-warning-soft p-4 text-sm text-warning">
          {tr(
            "Test environment: these documents have no legal effect. Switch to the real one in Settings."
          )}
        </p>
      )}
      {canSend && (
        <div className="flex flex-wrap items-end gap-3">
          <Button
            disabled={!ready.length || sending}
            onClick={() => send(ready)}
          >
            {tr("Send everything that is ready")} ({formatNumber(ready.length)})
          </Button>
          {needsRate && (
            <TextField
              label="Exchange rate: pounds for one dollar"
              type="number"
              min="0.00001"
              step="0.00001"
              value={rate}
              onChange={setRate}
            />
          )}
        </div>
      )}
      <Table
        headers={["Document", "Customer", "Total", "Status", ""]}
        empty={documents.data?.length === 0 && "No invoices yet."}
      >
        {rows.map(row => {
          const { document } = row;
          const key = row.returnId ?? row.invoiceId;
          return (
            <tr key={key}>
              <td className="px-4 py-3 font-medium">
                <Link
                  className="underline-offset-4 hover:underline"
                  href={`/sales/invoices/${row.invoiceId}${row.returnId ? `/returns/${row.returnId}` : ""}`}
                >
                  {tr(row.returnId ? "Credit note" : "Invoice")} #{row.number}
                </Link>
                <p className="text-xs font-normal text-muted-foreground">
                  {formatDate(row.createdAt)}
                </p>
              </td>
              <td className="px-4 py-3">
                <Name>{row.accountName}</Name>
              </td>
              <td className="px-4 py-3">
                {formatCurrency(row.total, row.currency)}
              </td>
              <td className="max-w-md px-4 py-3">
                <Badge
                  className={badgeTone(
                    document ? statuses[document.status].tone : "new"
                  )}
                >
                  {tr(
                    document ? statuses[document.status].label : "Not sent yet"
                  )}
                </Badge>
                {document?.cancelRequestedAt && document.status === "valid" && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tr(
                      "Cancellation requested. The customer may have to agree first."
                    )}
                  </p>
                )}
                {document?.problem && (
                  <p
                    data-i18n-dynamic="true"
                    className="mt-1 whitespace-pre-line text-xs text-destructive"
                  >
                    {tr(document.problem)}
                  </p>
                )}
                {(!document || over.includes(document.status)) &&
                  row.status === "issued" && (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                      {row.missing.customer && (
                        <li>{tr("The customer's tax details are missing.")}</li>
                      )}
                      {row.missing.products.map(product => (
                        <li key={product}>
                          {tr("No tax code")}: <Name>{product}</Name>
                        </li>
                      ))}
                      {row.waitsForInvoice && (
                        <li>
                          {tr(
                            "Can be sent once the tax authority accepts its invoice."
                          )}
                        </li>
                      )}
                    </ul>
                  )}
              </td>
              <td className="px-4 py-3">
                {cancelling === document?.id ? (
                  <form
                    className="flex justify-end gap-2"
                    onSubmit={event => {
                      event.preventDefault();
                      cancel.mutate({ id: document.id, reason });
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
                    <Button size="sm" disabled={cancel.isPending}>
                      {tr("Confirm")}
                    </Button>
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      onClick={() => setCancelling("")}
                    >
                      {tr("Back")}
                    </Button>
                  </form>
                ) : (
                  <div className="flex justify-end gap-2">
                    {canSend && isReady(row) && (
                      <Button
                        size="sm"
                        disabled={sending}
                        onClick={() => send([row])}
                      >
                        {tr(document ? "Send again" : "Send")}
                      </Button>
                    )}
                    {document?.link && (
                      <Button size="sm" variant="outline" asChild>
                        <a
                          href={document.link}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {tr("Open at the tax authority")}
                        </a>
                      </Button>
                    )}
                    {canSend && document?.status === "awaiting_signature" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={withdraw.isPending}
                        onClick={() => withdraw.mutate({ id: document.id })}
                      >
                        {tr("Withdraw")}
                      </Button>
                    )}
                    {canSend &&
                      document &&
                      ["signed", "submitted", "valid"].includes(
                        document.status
                      ) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={refresh.isPending}
                          onClick={() => refresh.mutate({ id: document.id })}
                        >
                          {tr("Check now")}
                        </Button>
                      )}
                    {role === "admin" &&
                      document?.status === "valid" &&
                      !document.cancelRequestedAt && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setReason("");
                            setCancelling(document.id);
                          }}
                        >
                          {tr("Cancel")}
                        </Button>
                      )}
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
    </div>
  );
}

type CustomerRow = { accountId: string; name: string };
type CustomerDetails = Address & {
  receiverType: keyof typeof receiverTypes;
  registrationId: string | null;
  legalName: string;
  country: string;
};
const registrationLabels = {
  B: "Tax registration number",
  P: "National ID",
  F: "Passport or foreign tax number",
} as const;

function CustomerForm({
  customer,
  saved,
  onDone,
}: {
  customer: CustomerRow;
  saved: CustomerDetails | null;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const save = trpc.eInvoicing.customers.save.useMutation(
    useOptions()("Tax details saved.", onDone)
  );
  const [form, setForm] = useState(() => ({
    receiverType: saved?.receiverType ?? ("B" as const),
    registrationId: saved?.registrationId ?? "",
    legalName: saved?.legalName ?? customer.name,
    country: saved?.country ?? "EG",
    governorate: saved?.governorate ?? "",
    city: saved?.city ?? "",
    street: saved?.street ?? "",
    buildingNumber: saved?.buildingNumber ?? "",
  }));
  const change = (patch: Partial<typeof form>) =>
    setForm(current => ({ ...current, ...patch }));
  const type = form.receiverType;
  return (
    <form
      aria-label={tr("Customer tax details")}
      className="grid gap-4 sm:grid-cols-3"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate({ accountId: customer.accountId, ...form });
      }}
    >
      <Field label="Customer type">
        <select
          className={selectClass}
          value={type}
          onChange={event => {
            const receiverType = event.target.value as typeof type;
            change({
              receiverType,
              country: receiverType === "F" ? "" : "EG",
            });
          }}
        >
          {Object.entries(receiverTypes).map(([value, label]) => (
            <option key={value} value={value}>
              {tr(label)}
            </option>
          ))}
        </select>
      </Field>
      <TextField
        label={registrationLabels[type]}
        required={type !== "P"}
        inputMode={type === "F" ? undefined : "numeric"}
        pattern={type === "B" ? "\\d{9}" : type === "P" ? "\\d{14}" : undefined}
        maxLength={30}
        value={form.registrationId}
        onChange={registrationId => change({ registrationId })}
      />
      <TextField
        label="Registered name"
        maxLength={200}
        value={form.legalName}
        onChange={legalName => change({ legalName })}
      />
      {type === "F" && (
        <TextField
          label="Country code, two letters"
          pattern="[A-Z]{2}"
          maxLength={2}
          value={form.country}
          onChange={country => change({ country: country.toUpperCase() })}
        />
      )}
      <AddressFields value={form} onChange={change} />
      <div className="flex items-end gap-2">
        <Button disabled={save.isPending}>{tr("Save")}</Button>
        <Button type="button" variant="outline" onClick={onDone}>
          {tr("Back")}
        </Button>
      </div>
    </form>
  );
}

function Customers({ role }: { role: string }) {
  const { tr } = useLanguage();
  const customers = trpc.eInvoicing.customers.list.useQuery();
  const [editing, setEditing] = useState("");
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const found = customers.data?.filter(row =>
    row.name.toLowerCase().includes(term)
  );
  return (
    <div className="space-y-4">
      <Input
        className="max-w-sm"
        aria-label={tr("Search customers")}
        placeholder={tr("Search customers")}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />
      <Table
        headers={["Customer", "Customer type", "Registration number", ""]}
        empty={found?.length === 0 && "No customers found."}
      >
        {found?.slice(0, 200).map(row => (
          <tr key={row.accountId}>
            {editing === row.accountId ? (
              <td colSpan={4} className="space-y-4 px-4 py-4">
                <p className="font-medium">
                  <Name>{row.name}</Name>
                </p>
                <CustomerForm
                  customer={row}
                  saved={row.details}
                  onDone={() => setEditing("")}
                />
              </td>
            ) : (
              <>
                <td className="px-4 py-3 font-medium">
                  <Name>{row.name}</Name>
                </td>
                <td className="px-4 py-3">
                  {row.details
                    ? tr(receiverTypes[row.details.receiverType])
                    : tr("Tax details missing")}
                </td>
                <td className="px-4 py-3" data-i18n-dynamic="true">
                  {row.details?.registrationId ?? "—"}
                </td>
                <td className="px-4 py-3 text-end">
                  {managers.includes(role) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(row.accountId)}
                    >
                      {tr(row.details ? "Edit" : "Enter tax details")}
                    </Button>
                  )}
                </td>
              </>
            )}
          </tr>
        ))}
      </Table>
      {found && found.length > 200 && (
        <p className="text-sm text-muted-foreground">
          {tr("Only the first 200 are shown. Search to find the others.")}
        </p>
      )}
    </div>
  );
}

function ProductForm({
  product,
  registrationNumber,
  onDone,
}: {
  product: {
    productId: string;
    code: string;
    taxRate: string;
    tax: {
      itemType: "GS1" | "EGS";
      itemCode: string;
      unitType: string;
      taxSubtype: string;
    } | null;
  };
  registrationNumber?: string;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const save = trpc.eInvoicing.products.save.useMutation(
    useOptions()("Tax code saved.", onDone)
  );
  const rate = Number(product.taxRate);
  const [form, setForm] = useState(() => ({
    itemType: product.tax?.itemType ?? ("GS1" as const),
    itemCode: product.tax?.itemCode ?? "",
    unitType: (product.tax?.unitType ?? "BOX") as UnitType,
    taxSubtype: (product.tax?.taxSubtype ??
      (rate === 14 ? "V009" : rate ? "V010" : "V003")) as TaxSubtype,
  }));
  const change = (patch: Partial<typeof form>) =>
    setForm(current => ({ ...current, ...patch }));
  return (
    <form
      aria-label={tr("Product tax code")}
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate({ productId: product.productId, ...form });
      }}
    >
      <Field label="Code type">
        <select
          className={selectClass}
          value={form.itemType}
          onChange={event => {
            const itemType = event.target.value as (typeof itemTypes)[number];
            change({
              itemType,
              // The usual form of a company's own code; it can still be changed.
              itemCode:
                itemType === "EGS" && registrationNumber && !form.itemCode
                  ? `EG-${registrationNumber}-${product.code}`
                  : form.itemCode,
            });
          }}
        >
          <option value="GS1">{tr("GS1 (international barcode)")}</option>
          <option value="EGS">{tr("EGS (the company's own code)")}</option>
        </select>
      </Field>
      <TextField
        label="Code registered at the tax authority"
        maxLength={100}
        value={form.itemCode}
        onChange={itemCode => change({ itemCode })}
      />
      <Field label="Unit">
        <select
          className={selectClass}
          value={form.unitType}
          onChange={event =>
            change({ unitType: event.target.value as UnitType })
          }
        >
          {Object.entries(unitTypes).map(([value, label]) => (
            <option key={value} value={value}>
              {tr(label)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Tax category">
        <select
          className={selectClass}
          value={form.taxSubtype}
          onChange={event =>
            change({ taxSubtype: event.target.value as TaxSubtype })
          }
        >
          {Object.entries(taxSubtypes)
            .filter(([, subtype]) => subtype.taxed === rate > 0)
            .map(([value, subtype]) => (
              <option key={value} value={value}>
                {tr(subtype.label)} ({value})
              </option>
            ))}
        </select>
      </Field>
      <div className="flex gap-2">
        <Button disabled={save.isPending}>{tr("Save")}</Button>
        <Button type="button" variant="outline" onClick={onDone}>
          {tr("Back")}
        </Button>
      </div>
    </form>
  );
}

function Products({ role }: { role: string }) {
  const { tr } = useLanguage();
  const products = trpc.eInvoicing.products.list.useQuery();
  const settings = trpc.eInvoicing.settings.get.useQuery();
  const [editing, setEditing] = useState("");
  return (
    <Table
      headers={["Product", "Tax %", "Tax category", "Tax code", ""]}
      empty={products.data?.length === 0 && "No products yet."}
    >
      {products.data?.map(row => (
        <tr key={row.productId}>
          {editing === row.productId ? (
            <td colSpan={5} className="space-y-4 px-4 py-4">
              <p className="font-medium">
                <Name>{row.name}</Name> · {tr("Tax %")}{" "}
                {formatNumber(row.taxRate)}
              </p>
              <ProductForm
                product={row}
                registrationNumber={settings.data?.registrationNumber}
                onDone={() => setEditing("")}
              />
            </td>
          ) : (
            <>
              <td className="px-4 py-3 font-medium">
                <Name>{row.name}</Name>
              </td>
              <td className="px-4 py-3">{formatNumber(row.taxRate)}</td>
              <td className="px-4 py-3">
                {row.tax
                  ? tr(taxSubtypes[row.tax.taxSubtype as TaxSubtype].label)
                  : "—"}
              </td>
              <td className="px-4 py-3">
                {row.tax ? (
                  <span dir="ltr" data-i18n-dynamic="true">
                    {row.tax.itemCode}
                  </span>
                ) : (
                  tr("No tax code")
                )}
              </td>
              <td className="px-4 py-3 text-end">
                {managers.includes(role) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing(row.productId)}
                  >
                    {tr(row.tax ? "Edit" : "Enter tax code")}
                  </Button>
                )}
              </td>
            </>
          )}
        </tr>
      ))}
    </Table>
  );
}

type SavedSettings = NonNullable<
  import("@trpc/server").inferRouterOutputs<
    import("../../../server/routers").AppRouter
  >["eInvoicing"]["settings"]["get"]
>;

function CompanyForm({ saved }: { saved: SavedSettings | null }) {
  const { tr } = useLanguage();
  const options = useOptions();
  const save = trpc.eInvoicing.settings.save.useMutation(
    options("Tax authority settings saved.", () => setSecret(""))
  );
  const check = trpc.eInvoicing.settings.checkConnection.useMutation(
    options("The tax authority accepted the client ID and secret.")
  );
  const [secret, setSecret] = useState("");
  const [form, setForm] = useState(() => ({
    environment: saved?.environment ?? ("preprod" as const),
    registrationNumber: saved?.registrationNumber ?? "",
    legalName: saved?.legalName ?? "",
    activityCode: saved?.activityCode ?? "",
    branchCode: saved?.branchCode ?? "0",
    governorate: saved?.governorate ?? "",
    city: saved?.city ?? "",
    street: saved?.street ?? "",
    buildingNumber: saved?.buildingNumber ?? "",
    clientId: saved?.clientId ?? "",
  }));
  const change = (patch: Partial<typeof form>) =>
    setForm(current => ({ ...current, ...patch }));
  return (
    <form
      aria-label={tr("Company tax details")}
      className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-3"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate({ ...form, clientSecret: secret || undefined });
      }}
    >
      <div className="sm:col-span-3">
        <h2 className="text-base font-medium">{tr("Company tax details")}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {tr(
            "Write these exactly as they are in the company's profile on the tax authority's e-invoicing portal. The client ID and secret come from the ERP systems page there."
          )}
        </p>
      </div>
      <Field label="Environment">
        <select
          className={selectClass}
          value={form.environment}
          onChange={event =>
            change({
              environment: event.target.value as typeof form.environment,
            })
          }
        >
          <option value="preprod">{tr("Test (no legal effect)")}</option>
          <option value="production">{tr("Real invoices")}</option>
        </select>
      </Field>
      <TextField
        label="Tax registration number"
        inputMode="numeric"
        pattern="\d{9}"
        maxLength={9}
        value={form.registrationNumber}
        onChange={registrationNumber => change({ registrationNumber })}
      />
      <TextField
        label="Registered name"
        maxLength={200}
        value={form.legalName}
        onChange={legalName => change({ legalName })}
      />
      <TextField
        label="Activity code"
        inputMode="numeric"
        pattern="\d{4}"
        maxLength={4}
        value={form.activityCode}
        onChange={activityCode => change({ activityCode })}
      />
      <TextField
        label="Branch code"
        maxLength={50}
        value={form.branchCode}
        onChange={branchCode => change({ branchCode })}
      />
      <AddressFields value={form} onChange={change} />
      <TextField
        label="Client ID"
        maxLength={128}
        autoComplete="off"
        value={form.clientId}
        onChange={clientId => change({ clientId })}
      />
      <TextField
        label="Client secret"
        type="password"
        maxLength={256}
        autoComplete="new-password"
        required={!saved}
        placeholder={saved ? tr("Saved. Leave empty to keep it.") : undefined}
        value={secret}
        onChange={setSecret}
      />
      <div className="flex flex-wrap items-end gap-2 sm:col-span-3">
        <Button disabled={save.isPending}>{tr("Save")}</Button>
        {saved && (
          <Button
            type="button"
            variant="outline"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            {tr("Test the connection")}
          </Button>
        )}
      </div>
    </form>
  );
}

function SignerCard({ saved }: { saved: SavedSettings }) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const [key, setKey] = useState("");
  const issue = trpc.eInvoicing.settings.issueSignerKey.useMutation({
    onSuccess: async result => {
      setKey(result.key);
      await utils.eInvoicing.settings.invalidate();
    },
    onError: error => toast.error(tr(error.message)),
  });
  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <div>
        <h2 className="text-base font-medium">{tr("Signing program")}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {tr(
            "The tax authority accepts only documents signed with the company's electronic seal. This small program runs on the Windows computer where the seal's USB token is plugged in, and signs waiting documents by itself."
          )}
        </p>
      </div>
      <p className="text-sm">
        {tr("Last contact")}:{" "}
        {saved.signerSeenAt ? formatDateTime(saved.signerSeenAt) : tr("Never")}
      </p>
      <ol className="list-decimal space-y-2 ps-5 text-sm leading-6">
        <li>
          <a
            className="text-primary underline underline-offset-4"
            href="/PharmaFlow-Signer.ps1"
            download
          >
            {tr("Download the signing program")}
          </a>
        </li>
        <li>{tr("Create a signing key here and copy it.")}</li>
        <li>
          {tr(
            "On that computer, open PowerShell in the download folder and run:"
          )}
          <code
            dir="ltr"
            className="mt-1 block overflow-x-auto rounded-md bg-muted p-2 text-start text-xs"
          >
            powershell -ExecutionPolicy Bypass -File PharmaFlow-Signer.ps1
          </code>
        </li>
        <li>
          {tr(
            "Enter this site's address and the key, choose the company's seal, and leave the window open."
          )}
        </li>
      </ol>
      {key && (
        <div className="rounded-md bg-warning-soft p-3 text-sm">
          <p>{tr("Copy this key now. It is not shown again.")}</p>
          <code
            dir="ltr"
            data-i18n-dynamic="true"
            data-testid="signer-key"
            className="mt-1 block break-all text-start"
          >
            {key}
          </code>
        </div>
      )}
      <Button
        variant="outline"
        disabled={issue.isPending}
        onClick={() => issue.mutate()}
      >
        {tr(
          saved.hasSignerKey
            ? "Create a new key and stop the old one"
            : "Create a signing key"
        )}
      </Button>
    </section>
  );
}

function SettingsTab() {
  const settings = trpc.eInvoicing.settings.get.useQuery();
  if (!settings.isSuccess) return null;
  return (
    <div className="space-y-6">
      <CompanyForm
        key={settings.data ? "saved" : "new"}
        saved={settings.data}
      />
      {settings.data && <SignerCard saved={settings.data} />}
    </div>
  );
}

export default function EInvoicingPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  if (!user || !readers.includes(user.role)) return <AccessDenied />;
  return (
    <section className="space-y-6">
      <PageHeader
        title={tr("E-invoicing")}
        description={tr(
          "Send invoices and credit notes to the Egyptian Tax Authority and follow what it answers."
        )}
      />
      <Tabs defaultValue="documents" className="space-y-4">
        <TabsList>
          <TabsTrigger value="documents">{tr("Documents")}</TabsTrigger>
          <TabsTrigger value="customers">{tr("Customers")}</TabsTrigger>
          <TabsTrigger value="products">{tr("Products")}</TabsTrigger>
          {user.role === "admin" && (
            <TabsTrigger value="settings">{tr("Settings")}</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="documents">
          <Documents role={user.role} />
        </TabsContent>
        <TabsContent value="customers">
          <Customers role={user.role} />
        </TabsContent>
        <TabsContent value="products">
          <Products role={user.role} />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsTab />
        </TabsContent>
      </Tabs>
    </section>
  );
}
