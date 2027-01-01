import { FormEvent, ReactNode, useState } from "react";
import { lotKey } from "@shared/samples";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { PageHeader } from "@/components/Page";
import { SignatureImage } from "@/components/Signature";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { SampleTable } from "./ComplianceRegistry";
import { AccessDenied } from "./Tenants";

const readers = ["admin", "manager", "exec"];
const periods = { 30: "30 days", 90: "90 days", 365: "Year" } as const;
type Period = keyof typeof periods;
type HeldLot = RouterOutputs["samples"]["held"][number];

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

function useSampleSaved() {
  const saved = useSaved();
  const utils = trpc.useUtils();
  return (message: string) =>
    saved(message, () =>
      Promise.all([
        utils.samples.invalidate(),
        utils.compliance.samples.invalidate(),
        utils.inventory.ledger.invalidate(),
      ])
    );
}

/** Text in a list option cannot hold other elements, so the option itself is left alone. */
const Choice = ({
  value,
  children,
}: {
  value: string | number;
  children: ReactNode;
}) => (
  <option value={value} data-i18n-dynamic="true">
    {children}
  </option>
);

function useWarehouses() {
  const sites = trpc.inventory.sites.list.useQuery();
  return sites.data?.filter(site => site.status === "active") ?? [];
}

function GiveToRep() {
  const { tr } = useLanguage();
  const people = trpc.directory.list.useQuery();
  const balances = trpc.inventory.ledger.balances.useQuery();
  const warehouses = useWarehouses();
  const [siteId, setSiteId] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const saved = useSampleSaved()("Samples moved to the representative.");
  const allocate = trpc.samples.allocate.useMutation(saved);
  const today = new Date();
  const stock = new Map<string, number>();
  for (const row of balances.data ?? []) {
    if (row.siteId !== siteId || !row.lotNumber || !row.expiryDate) continue;
    if (row.expiryDate <= today) continue;
    stock.set(
      row.productName,
      (stock.get(row.productName) ?? 0) + row.quantity
    );
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    allocate.mutate(
      {
        requestId,
        repUserId: Number(data.get("rep")),
        siteId,
        productName: String(data.get("product")),
        quantity: Number(data.get("quantity")),
      },
      {
        onSuccess: () => {
          form.reset();
          setSiteId("");
          setRequestId(crypto.randomUUID());
        },
      }
    );
  };
  return (
    <Card>
      <CardContent className="p-5">
        <h2 className="text-base font-medium">
          {tr("Give samples to a representative")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr(
            "They are deducted from the warehouse, nearest expiry first. Only stock with a batch number and expiry date is listed."
          )}
        </p>
        <form
          onSubmit={submit}
          // Changing anything makes it a new request, so only an exact repeat is ignored.
          onChange={() => setRequestId(crypto.randomUUID())}
          className="mt-4 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          <Field label="Representative">
            <select name="rep" required className={selectClass}>
              <option value="">{tr("Choose a representative")}</option>
              {people.data
                ?.filter(
                  person =>
                    person.status === "active" &&
                    ["rep", "manager", "admin"].includes(person.role)
                )
                .map(person => (
                  <Choice key={person.id} value={person.id}>
                    {person.name ?? person.email}
                  </Choice>
                ))}
            </select>
          </Field>
          <Field label="Take stock from">
            <select
              required
              className={selectClass}
              value={siteId}
              onChange={event => setSiteId(event.target.value)}
            >
              <option value="">{tr("Choose a warehouse")}</option>
              {warehouses.map(site => (
                <Choice key={site.id} value={site.id}>
                  {site.name}
                </Choice>
              ))}
            </select>
          </Field>
          <Field label="Product">
            <select name="product" required className={selectClass}>
              <option value="">{tr("Choose a product")}</option>
              {Array.from(stock)
                .filter(([, quantity]) => quantity >= 1)
                .map(([name, quantity]) => (
                  <Choice key={name} value={name}>
                    {name} ({formatNumber(quantity)})
                  </Choice>
                ))}
            </select>
          </Field>
          <Field label="Quantity">
            <Input name="quantity" type="number" min={1} step={1} required />
          </Field>
          <Button disabled={allocate.isPending}>{tr("Give samples")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}

function TakeBack({ lot, onDone }: { lot: HeldLot; onDone: () => void }) {
  const { tr } = useLanguage();
  const warehouses = useWarehouses();
  const [requestId] = useState(() => crypto.randomUUID());
  const saved = useSampleSaved()("Samples taken from the representative.");
  const takeBack = trpc.samples.takeBack.useMutation({
    ...saved,
    onSuccess: async () => {
      await saved.onSuccess();
      onDone();
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const { userId, productName, lotNumber, expiryDate } = lot;
    const to = String(data.get("to"));
    takeBack.mutate({
      requestId,
      repUserId: userId,
      productName,
      lotNumber,
      expiryDate,
      quantity: Number(data.get("quantity")),
      siteId: to === "none" ? null : to,
      reason: String(data.get("reason")),
    });
  };
  return (
    <form onSubmit={submit} className="grid min-w-64 gap-3">
      <Field label="Where do they go?">
        <select name="to" required className={selectClass}>
          <option value="">{tr("Choose")}</option>
          {warehouses.map(site => (
            <Choice key={site.id} value={site.id}>
              {site.name}
            </Choice>
          ))}
          <option value="none">
            {tr("Nowhere: damaged, expired or lost")}
          </option>
        </select>
      </Field>
      <Field label="Quantity">
        <Input
          name="quantity"
          type="number"
          min={1}
          max={lot.quantity}
          step={1}
          defaultValue={lot.quantity}
          required
        />
      </Field>
      <Field label="Reason">
        <Input name="reason" minLength={5} maxLength={500} required />
      </Field>
      <div className="flex gap-2">
        <Button size="sm" disabled={takeBack.isPending}>
          {tr("Confirm")}
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function Held({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const held = trpc.samples.held.useQuery();
  const [open, setOpen] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-5">
      {canManage && <GiveToRep />}
      <Table
        headers={[
          "Representative",
          "Product",
          "Batch",
          "Expiry",
          "Quantity",
          "",
        ]}
        empty={
          !!held.data && !held.data.length && "No representative holds samples."
        }
      >
        {held.data?.map(lot => {
          const key = `${lot.userId}${lotKey(lot)}`;
          return (
            <tr key={key} className="align-top">
              <td className="px-4 py-3 font-medium">
                <Name>{lot.repName}</Name>
              </td>
              <td className="px-4 py-3">
                <Name>{lot.productName}</Name>
              </td>
              <td className="px-4 py-3">
                <Name>{lot.lotNumber}</Name>
              </td>
              <td className="px-4 py-3">
                {formatDate(lot.expiryDate)}
                {lot.expiryDate <= today && (
                  <span className="block text-xs text-destructive">
                    {tr("Expired")}
                  </span>
                )}
              </td>
              <td className="px-4 py-3 tabular-nums">
                {formatNumber(lot.quantity)}
              </td>
              <td className="px-4 py-3">
                {canManage &&
                  (open === key ? (
                    <TakeBack lot={lot} onDone={() => setOpen("")} />
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setOpen(key)}
                    >
                      {tr("Take back")}
                    </Button>
                  ))}
              </td>
            </tr>
          );
        })}
      </Table>
    </div>
  );
}

function Receipt({ visitId }: { visitId: string }) {
  const { tr } = useLanguage();
  const receipt = trpc.samples.receipt.useQuery({ visitId });
  if (!receipt.data) return null;
  const { strokes, statement, signerName, signedAt } = receipt.data;
  return (
    <div className="mt-2 w-64 space-y-1">
      <SignatureImage
        strokes={strokes}
        label={`${tr("Signature")} ${signerName}`}
      />
      <p className="text-xs text-muted-foreground">
        <Name>{statement}</Name> {formatDateTime(signedAt)}
      </p>
    </div>
  );
}

function CancelHandover({ id, onDone }: { id: string; onDone: () => void }) {
  const { tr } = useLanguage();
  const saved = useSampleSaved()(
    "Hand-over cancelled. The samples are back with the representative."
  );
  const cancel = trpc.samples.cancelHandover.useMutation({
    ...saved,
    onSuccess: async () => {
      await saved.onSuccess();
      onDone();
    },
  });
  return (
    <form
      className="grid min-w-56 gap-3"
      onSubmit={event => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason"));
        cancel.mutate({ id, reason });
      }}
    >
      <Field label="Reason">
        <Input name="reason" minLength={5} maxLength={500} required />
      </Field>
      <div className="flex gap-2">
        <Button size="sm" disabled={cancel.isPending}>
          {tr("Confirm")}
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onDone}>
          {tr("Back")}
        </Button>
      </div>
    </form>
  );
}

function Given({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const [attention, setAttention] = useState(false);
  const given = trpc.samples.given.useQuery({ attention });
  const [shown, setShown] = useState("");
  const [cancelling, setCancelling] = useState("");
  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={attention}
          onChange={event => setAttention(event.target.checked)}
        />
        {tr("Only what needs review: above the limit or not signed")}
      </label>
      <Table
        headers={[
          "Customer",
          "Product",
          "Quantity",
          "Representative",
          "Signature",
          "",
        ]}
        empty={
          !!given.data &&
          !given.data.length &&
          (attention
            ? "Nothing needs review."
            : "No samples were given to customers yet.")
        }
      >
        {given.data?.map(row => (
          <tr key={row.id} className="align-top">
            <td className="px-4 py-3">
              <span className="font-medium">
                <Name>{row.accountName}</Name>
              </span>
              <span className="block text-xs text-muted-foreground">
                {formatDateTime(row.occurredAt)}
              </span>
            </td>
            <td className="px-4 py-3">
              <Name>{row.productName}</Name>
              <span className="block text-xs text-muted-foreground">
                {tr("Batch")} <Name>{row.lotNumber}</Name>
              </span>
            </td>
            <td className="px-4 py-3 tabular-nums">
              {formatNumber(row.quantity)}
              {row.overLimit && row.cancelReason === null && (
                <span className="block text-xs text-destructive">
                  {tr("Above the limit")}
                </span>
              )}
            </td>
            <td className="px-4 py-3">
              <Name>{row.repName}</Name>
            </td>
            <td className="px-4 py-3">
              {row.signerName ? (
                <>
                  <Name>{row.signerName}</Name>
                  {shown === row.id ? (
                    <Receipt visitId={row.visitId!} />
                  ) : (
                    <Button
                      size="sm"
                      variant="link"
                      className="block h-auto p-0"
                      onClick={() => setShown(row.id)}
                    >
                      {tr("Show signature")}
                    </Button>
                  )}
                </>
              ) : (
                <span className="text-warning">{tr("Not signed")}</span>
              )}
            </td>
            <td className="px-4 py-3">
              {row.cancelReason !== null ? (
                <span className="text-xs text-muted-foreground">
                  {tr("Cancelled")}: <Name>{row.cancelReason}</Name>
                </span>
              ) : (
                canManage &&
                (cancelling === row.id ? (
                  <CancelHandover
                    id={row.id}
                    onDone={() => setCancelling("")}
                  />
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCancelling(row.id)}
                  >
                    {tr("Cancel hand-over")}
                  </Button>
                ))
              )}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function Rules({
  canManage,
  isAdmin,
}: {
  canManage: boolean;
  isAdmin: boolean;
}) {
  const { tr } = useLanguage();
  const rules = trpc.samples.rules.useQuery();
  const balances = trpc.inventory.ledger.balances.useQuery();
  const saved = useSampleSaved();
  const setLimit = trpc.samples.setLimit.useMutation(saved("Limit saved."));
  const dropLimit = trpc.samples.dropLimit.useMutation(saved("Limit removed."));
  const setRequired = trpc.samples.setSignatureRequired.useMutation(
    saved("Setting saved.")
  );
  const products = Array.from(
    new Set((balances.data ?? []).map(row => row.productName))
  ).sort();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setLimit.mutate(
      {
        productName: String(data.get("product")),
        maxQuantity: Number(data.get("max")),
        periodDays: Number(data.get("period")) as Period,
      },
      { onSuccess: () => form.reset() }
    );
  };
  return (
    <div className="space-y-5">
      <Card>
        <CardContent className="space-y-1 p-5">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              disabled={!isAdmin || !rules.data || setRequired.isPending}
              checked={rules.data?.signatureRequired ?? true}
              onChange={event =>
                setRequired.mutate({ required: event.target.checked })
              }
            />
            {tr("The doctor must sign before receiving samples")}
          </label>
        </CardContent>
      </Card>
      {canManage && (
        <Card>
          <CardContent className="p-5">
            <h2 className="text-base font-medium">
              {tr("Most samples for one customer")}
            </h2>
            <form
              onSubmit={submit}
              className="mt-4 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              <Field label="Product">
                <select name="product" className={selectClass}>
                  <option value="">{tr("Every other product")}</option>
                  {products.map(name => (
                    <Choice key={name} value={name}>
                      {name}
                    </Choice>
                  ))}
                </select>
              </Field>
              <Field label="Most units">
                <Input name="max" type="number" min={0} step={1} required />
              </Field>
              <Field label="In every">
                <select name="period" className={selectClass}>
                  {Object.entries(periods).map(([days, label]) => (
                    <option key={days} value={days}>
                      {tr(label)}
                    </option>
                  ))}
                </select>
              </Field>
              <Button disabled={setLimit.isPending}>{tr("Save limit")}</Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Table
        headers={["Product", "Most units", "In every", ""]}
        empty={
          !!rules.data &&
          !rules.data.limits.length &&
          "There are no limits. Representatives can give any quantity they hold."
        }
      >
        {rules.data?.limits.map(limit => (
          <tr key={limit.id}>
            <td className="px-4 py-3 font-medium">
              {limit.productName ? (
                <Name>{limit.productName}</Name>
              ) : (
                tr("Every other product")
              )}
            </td>
            <td className="px-4 py-3 tabular-nums">
              {formatNumber(limit.maxQuantity)}
            </td>
            <td className="px-4 py-3">
              {tr(periods[limit.periodDays as Period])}
            </td>
            <td className="px-4 py-3">
              {canManage && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={dropLimit.isPending}
                  onClick={() => dropLimit.mutate({ id: limit.id })}
                >
                  {tr("Remove limit")}
                </Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function Movements() {
  const movements = trpc.compliance.samples.list.useQuery();
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <SampleTable records={movements.data} loading={movements.isLoading} />
      </CardContent>
    </Card>
  );
}

export default function SamplesPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  if (!user || !readers.includes(user.role)) return <AccessDenied />;
  const canManage = user.role !== "exec";
  const tabs = {
    "With representatives": <Held canManage={canManage} />,
    "Given to customers": <Given canManage={canManage} />,
    "Limits and signature": (
      <Rules canManage={canManage} isAdmin={user.role === "admin"} />
    ),
    "All movements": <Movements />,
  };
  return (
    <section className="space-y-6">
      <PageHeader
        title={tr("Medical samples")}
        description={tr(
          "Follow samples from the warehouse to the representative to the doctor who signed for them."
        )}
      />
      <Tabs defaultValue="With representatives">
        <TabsList className="h-auto flex-wrap">
          {Object.keys(tabs).map(name => (
            <TabsTrigger key={name} value={name}>
              {tr(name)}
            </TabsTrigger>
          ))}
        </TabsList>
        {Object.entries(tabs).map(([name, content]) => (
          <TabsContent key={name} value={name} className="mt-5">
            {content}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
