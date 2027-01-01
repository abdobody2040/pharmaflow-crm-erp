import { FormEvent, useState } from "react";
import { PackagePlus } from "lucide-react";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { Field, selectClass } from "@/components/FormField";
import {
  Name,
  Record,
  Records,
  Section,
  useSaved,
} from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";

const operators = ["admin", "manager", "hr"];
const stockManagers = ["admin", "manager"];
type Request = RouterOutputs["expansion"]["procurement"]["list"][number];
type Order = RouterOutputs["expansion"]["procurement"]["orders"][number];

const requestStatuses: { [status: string]: string } = {
  submitted: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  ordered: "Ordered from supplier",
  received: "Received",
  cancelled: "Cancelled",
};
const orderStatuses: { [status in Order["status"]]: string } = {
  issued: "Waiting for delivery",
  partially_received: "Partly received",
  received: "Received",
  cancelled: "Cancelled",
};

function useRefresh() {
  const utils = trpc.useUtils();
  return async () => {
    await utils.expansion.procurement.invalidate();
    await utils.inventory.ledger.invalidate();
  };
}

function Review({ request }: { request: Request }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const [note, setNote] = useState("");
  const review = trpc.expansion.procurement.review.useMutation(
    saved("Decision recorded", useRefresh())
  );
  const decide = (status: "approved" | "rejected") =>
    review.mutate({ id: request.id, status, note });
  const blocked = review.isPending || note.trim().length < 3;
  return (
    <div className="flex w-full flex-wrap items-end gap-2">
      <Field label="Decision note">
        <Input value={note} onChange={event => setNote(event.target.value)} />
      </Field>
      <Button size="sm" disabled={blocked} onClick={() => decide("approved")}>
        {tr("Approve")}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={blocked}
        onClick={() => decide("rejected")}
      >
        {tr("Reject")}
      </Button>
    </div>
  );
}

function OrderForm({ request }: { request: Request }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const create = trpc.expansion.procurement.createOrder.useMutation(
    saved("Purchase order issued", useRefresh())
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const expected = String(form.get("expected"));
    create.mutate({
      requestId: request.id,
      supplierName: String(form.get("supplier")),
      orderedQuantity: Number(form.get("quantity")),
      unitCost: Number(form.get("unitCost")),
      expectedDeliveryDate: expected ? new Date(expected) : undefined,
    });
  };
  return (
    <form
      onSubmit={submit}
      className="grid w-full items-end gap-2 sm:grid-cols-2"
    >
      <Field label="Supplier">
        <Input
          name="supplier"
          required
          minLength={2}
          list="known-suppliers"
        />
      </Field>
      <Field label="Quantity">
        <Input
          name="quantity"
          required
          type="number"
          min="1"
          defaultValue={request.requestedQuantity}
        />
      </Field>
      <Field label="Unit cost">
        <Input name="unitCost" required type="number" min="0" step="0.01" />
      </Field>
      <Field label="Expected delivery">
        <Input name="expected" type="date" />
      </Field>
      <Button size="sm" disabled={create.isPending}>
        {tr("Issue purchase order")}
      </Button>
    </form>
  );
}

function ReceiveForm({ order, onDone }: { order: Order; onDone: () => void }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const sites = trpc.inventory.sites.list.useQuery();
  const options = saved("Added to stock", useRefresh());
  const receive = trpc.expansion.procurement.receive.useMutation({
    ...options,
    onSuccess: async () => {
      onDone();
      await options.onSuccess();
    },
  });
  const left = order.orderedQuantity - order.receivedQuantity;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    receive.mutate({
      orderId: order.id,
      siteId: String(form.get("siteId")),
      quantity: Number(form.get("quantity")),
      lotNumber: String(form.get("lotNumber")),
      expiryDate: new Date(String(form.get("expiryDate"))),
    });
  };
  return (
    <form
      onSubmit={submit}
      className="grid w-full items-end gap-2 sm:grid-cols-2"
    >
      <Field label="Warehouse">
        <select name="siteId" required className={selectClass}>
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
      <Field label="Quantity received">
        <Input
          name="quantity"
          required
          type="number"
          min="1"
          max={left}
          defaultValue={left}
        />
      </Field>
      <Field label="Batch number">
        <Input name="lotNumber" required />
      </Field>
      <Field label="Expiry">
        <Input name="expiryDate" required type="date" />
      </Field>
      <div className="flex gap-2">
        <Button size="sm" disabled={receive.isPending}>
          {tr("Add to stock")}
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

export function PurchasingSection({ role }: { role: string }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const canReview = operators.includes(role);
  const has = useFeatures();
  const suppliers = trpc.suppliers.list.useQuery(undefined, {
    enabled: has("suppliers") && stockManagers.includes(role),
  });
  const [receiving, setReceiving] = useState<string | null>(null);
  const requests = trpc.expansion.procurement.list.useQuery();
  const orders = trpc.expansion.procurement.orders.useQuery(undefined, {
    enabled: canReview,
  });
  const submitRequest = trpc.expansion.procurement.submit.useMutation(
    saved("Purchase request submitted", useRefresh())
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    submitRequest.mutate(
      {
        productName: String(form.get("productName")),
        requestedQuantity: Number(form.get("quantity")),
        rationale: String(form.get("rationale")),
      },
      { onSuccess: () => element.reset() }
    );
  };
  return (
    <Section
      eyebrow="Procurement"
      title="Purchase requests & orders"
      icon={PackagePlus}
    >
      <form
        onSubmit={submit}
        className="mt-5 grid items-end gap-3 border-t pt-5 sm:grid-cols-2"
      >
        <Field label="Product name">
          <Input name="productName" required minLength={2} />
        </Field>
        <Field label="Requested quantity">
          <Input name="quantity" required type="number" min="1" step="1" />
        </Field>
        <Field label="Reason for the request">
          <Input name="rationale" required minLength={3} />
        </Field>
        <Button disabled={submitRequest.isPending}>
          {tr("Submit purchase request")}
        </Button>
      </form>
      <datalist id="known-suppliers">
        {suppliers.data
          ?.filter(supplier => supplier.status === "active")
          .map(supplier => (
            <option key={supplier.id} value={supplier.name} />
          ))}
      </datalist>
      <Records
        items={requests.data}
        empty="No procurement requests for this tenant yet."
      >
        {request => (
          <Record key={request.id}>
            <span>
              <Name>{request.productName}</Name> ×{" "}
              {formatNumber(request.requestedQuantity)}
              <Name>
                <span className="block text-xs text-muted-foreground">
                  {request.reviewNote ?? request.rationale}
                </span>
              </Name>
            </span>
            <b>{tr(requestStatuses[request.status])}</b>
            {canReview && request.status === "submitted" && (
              <Review request={request} />
            )}
            {canReview && request.status === "approved" && (
              <OrderForm request={request} />
            )}
          </Record>
        )}
      </Records>
      {canReview && !!orders.data?.length && (
        <p className="mt-5 text-sm font-medium">{tr("Purchase orders")}</p>
      )}
      <Records items={orders.data}>
        {order => (
          <Record key={order.id}>
            <span>
              <Name>
                {order.productName} · {order.supplierName}
              </Name>
              <span className="block text-xs text-muted-foreground">
                {tr("Received")} {formatNumber(order.receivedQuantity)} /{" "}
                {formatNumber(order.orderedQuantity)} · {tr("Unit cost")}{" "}
                {formatCurrency(order.unitCost, order.currency)}
                {order.expectedDeliveryDate &&
                  ` · ${tr("Expected delivery")} ${formatDate(order.expectedDeliveryDate)}`}
              </span>
            </span>
            <b>{tr(orderStatuses[order.status])}</b>
            {stockManagers.includes(role) &&
              ["issued", "partially_received"].includes(order.status) &&
              (receiving === order.id ? (
                <ReceiveForm order={order} onDone={() => setReceiving(null)} />
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReceiving(order.id)}
                >
                  {tr("Receive")}
                </Button>
              ))}
          </Record>
        )}
      </Records>
    </Section>
  );
}
