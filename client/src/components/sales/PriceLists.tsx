import { useState } from "react";
import {
  DataTable,
  dayOf,
  isoDay,
  Name,
  useSalesRefresh,
} from "@/components/sales/parts";
import { Field, selectClass } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";

type List = RouterOutputs["sales"]["pricing"]["lists"][number];

function ListPrices({ list, canManage }: { list: List; canManage: boolean }) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const products = trpc.sales.products.list.useQuery();
  const accounts = trpc.crm.accounts.list.useQuery(undefined, {
    enabled: canManage,
  });
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [accountId, setAccountId] = useState("");
  const setPrice = trpc.sales.pricing.setPrice.useMutation(
    refresh("Price saved.")
  );
  const assign = trpc.sales.pricing.assign.useMutation(
    refresh("Customer's price list saved.")
  );
  const editable = canManage && list.status === "active";
  const save = (productId: string, unitPrice: number | null) =>
    setPrice.mutate(
      { priceListId: list.id, productId, unitPrice },
      {
        onSuccess: () =>
          setPrices(({ [productId]: _saved, ...others }) => others),
      }
    );
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-5">
          <h3 className="text-base font-medium">
            {tr("Customers on this list")}
          </h3>
          <div className="flex flex-wrap gap-2 text-sm">
            {list.customers.map(customer => (
              <span
                key={customer.accountId}
                className="flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5"
              >
                <Name>{customer.name}</Name>
                {canManage && (
                  <button
                    type="button"
                    className="text-xs text-destructive hover:underline"
                    disabled={assign.isPending}
                    onClick={() =>
                      assign.mutate({
                        accountId: customer.accountId,
                        priceListId: null,
                      })
                    }
                  >
                    {tr("Remove")}
                  </button>
                )}
              </span>
            ))}
            {!list.customers.length && (
              <p className="text-muted-foreground">
                {tr("No customers on this list yet.")}
              </p>
            )}
          </div>
          {editable && (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={event => {
                event.preventDefault();
                assign.mutate(
                  { accountId, priceListId: list.id },
                  { onSuccess: () => setAccountId("") }
                );
              }}
            >
              <Field label="Add a customer to the list">
                <select
                  required
                  className={selectClass}
                  value={accountId}
                  onChange={event => setAccountId(event.target.value)}
                >
                  <option value="">{tr("Choose an account")}</option>
                  {accounts.data
                    ?.filter(
                      account =>
                        !list.customers.some(
                          row => row.accountId === account.id
                        )
                    )
                    .map(account => (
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
              <Button disabled={assign.isPending}>{tr("Add")}</Button>
            </form>
          )}
        </CardContent>
      </Card>
      <DataTable
        headers={["Product", "Usual price", "Price on this list", ""]}
        empty={products.data?.length === 0 && "No products yet."}
      >
        {products.data
          ?.filter(product => product.status === "active")
          .map(product => {
            const special = list.items.find(
              item => item.productId === product.id
            );
            const typed = prices[product.id];
            return (
              <tr key={product.id}>
                <td className="px-4 py-3 font-medium">
                  <Name>{product.name}</Name>
                </td>
                <td className="px-4 py-3">
                  {formatCurrency(product.unitPrice, product.currency)}
                </td>
                <td className="px-4 py-3">
                  {editable ? (
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="max-w-40"
                      aria-label={`${tr("Price on this list")} ${product.name}`}
                      placeholder={tr("Usual price")}
                      value={typed ?? special?.unitPrice ?? ""}
                      onChange={event =>
                        setPrices(current => ({
                          ...current,
                          [product.id]: event.target.value,
                        }))
                      }
                    />
                  ) : special ? (
                    formatCurrency(special.unitPrice, special.currency)
                  ) : (
                    tr("Usual price")
                  )}
                </td>
                <td className="px-4 py-3 text-end">
                  {editable && typed !== undefined && (
                    <Button
                      size="sm"
                      disabled={setPrice.isPending}
                      onClick={() =>
                        save(product.id, typed === "" ? null : Number(typed))
                      }
                    >
                      {tr("Save")}
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
      </DataTable>
    </div>
  );
}

function Offers({ lists, canManage }: { lists: List[]; canManage: boolean }) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const offers = trpc.sales.pricing.offers.useQuery();
  const products = trpc.sales.products.list.useQuery();
  const empty = {
    productId: "",
    priceListId: "",
    buy: "",
    free: "",
    startsOn: isoDay(0),
    endsOn: "",
  };
  const [form, setForm] = useState(empty);
  const added = refresh("Offer saved.");
  const create = trpc.sales.pricing.createOffer.useMutation({
    ...added,
    onSuccess: async () => {
      setForm(empty);
      await added.onSuccess();
    },
  });
  const stop = trpc.sales.pricing.stopOffer.useMutation(
    refresh("Offer stopped.")
  );
  const set =
    (field: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  const today = isoDay(0);
  return (
    <div className="space-y-4">
      {canManage && (
        <Card>
          <CardContent className="p-5">
            <form
              aria-label={tr("New bonus offer")}
              className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4"
              onSubmit={event => {
                event.preventDefault();
                create.mutate({
                  productId: form.productId,
                  priceListId: form.priceListId || null,
                  buyQuantity: Number(form.buy),
                  freeQuantity: Number(form.free),
                  startsOn: form.startsOn,
                  endsOn: form.endsOn || null,
                });
              }}
            >
              <Field label="Product">
                <select
                  required
                  className={selectClass}
                  value={form.productId}
                  onChange={set("productId")}
                >
                  <option value="">{tr("Choose a product")}</option>
                  {products.data
                    ?.filter(product => product.status === "active")
                    .map(product => (
                      <option
                        key={product.id}
                        value={product.id}
                        data-i18n-dynamic="true"
                      >
                        {product.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="For">
                <select
                  className={selectClass}
                  value={form.priceListId}
                  onChange={set("priceListId")}
                >
                  <option value="">{tr("All customers")}</option>
                  {lists
                    .filter(list => list.status === "active")
                    .map(list => (
                      <option
                        key={list.id}
                        value={list.id}
                        data-i18n-dynamic="true"
                      >
                        {list.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="For every (units bought)">
                <Input
                  required
                  type="number"
                  min="1"
                  step="1"
                  value={form.buy}
                  onChange={set("buy")}
                />
              </Field>
              <Field label="Free units">
                <Input
                  required
                  type="number"
                  min="1"
                  step="1"
                  value={form.free}
                  onChange={set("free")}
                />
              </Field>
              <Field label="Starts on">
                <Input
                  required
                  type="date"
                  value={form.startsOn}
                  onChange={set("startsOn")}
                />
              </Field>
              <Field label="Ends on (optional)">
                <Input
                  type="date"
                  min={form.startsOn}
                  value={form.endsOn}
                  onChange={set("endsOn")}
                />
              </Field>
              <Button disabled={create.isPending}>{tr("Add offer")}</Button>
            </form>
            <p className="mt-3 text-xs text-muted-foreground">
              {tr(
                "An offer for a price list replaces the offer for all customers. Free units leave the warehouse but are not charged."
              )}
            </p>
          </CardContent>
        </Card>
      )}
      <DataTable
        headers={["Product", "Offer", "For", "Period", "Status", ""]}
        empty={offers.data?.length === 0 && "No bonus offers yet."}
      >
        {offers.data?.map(offer => {
          const running = offer.status === "active";
          const ended = !!offer.endsOn && offer.endsOn < today;
          return (
            <tr key={offer.id}>
              <td className="px-4 py-3 font-medium">
                <Name>{offer.productName}</Name>
              </td>
              <td className="px-4 py-3">
                <span dir="ltr">
                  {formatNumber(offer.buyQuantity)} +{" "}
                  {formatNumber(offer.freeQuantity)}
                </span>
              </td>
              <td className="px-4 py-3">
                {offer.priceListName ? (
                  <Name>{offer.priceListName}</Name>
                ) : (
                  tr("All customers")
                )}
              </td>
              <td className="px-4 py-3">
                {formatDate(dayOf(offer.startsOn))}
                {offer.endsOn && ` – ${formatDate(dayOf(offer.endsOn))}`}
              </td>
              <td className="px-4 py-3">
                {tr(
                  !running
                    ? "Stopped"
                    : ended
                      ? "Ended"
                      : offer.startsOn > today
                        ? "Not started"
                        : "Running"
                )}
              </td>
              <td className="px-4 py-3 text-end">
                {canManage && running && !ended && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stop.isPending}
                    onClick={() => stop.mutate({ id: offer.id })}
                  >
                    {tr("Stop offer")}
                  </Button>
                )}
              </td>
            </tr>
          );
        })}
      </DataTable>
    </div>
  );
}

export function PriceLists({ role }: { role: string }) {
  const { tr } = useLanguage();
  const refresh = useSalesRefresh();
  const canManage = role === "admin" || role === "manager";
  const lists = trpc.sales.pricing.lists.useQuery();
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const added = refresh("Price list added.");
  const create = trpc.sales.pricing.createList.useMutation({
    ...added,
    onSuccess: async list => {
      setName("");
      await added.onSuccess();
      setOpen(list.id);
    },
  });
  const setStatus = trpc.sales.pricing.setListStatus.useMutation(
    refresh("Price list saved.")
  );
  const chosen = lists.data?.find(list => list.id === open);
  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h2 className="text-lg font-medium">{tr("Price lists")}</h2>
        {canManage && (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={event => {
              event.preventDefault();
              create.mutate({ name });
            }}
          >
            <Field label="New list name">
              <Input
                required
                minLength={2}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            <Button disabled={create.isPending}>{tr("Add price list")}</Button>
          </form>
        )}
        <DataTable
          headers={["Price list", "Special prices", "Customers", "Status", ""]}
          empty={
            lists.data?.length === 0 &&
            "No price lists yet. Every customer pays the usual prices."
          }
        >
          {lists.data?.map(list => (
            <tr key={list.id}>
              <td className="px-4 py-3 font-medium">
                <Name>{list.name}</Name>
              </td>
              <td className="px-4 py-3">{formatNumber(list.items.length)}</td>
              <td className="px-4 py-3">
                {formatNumber(list.customers.length)}
              </td>
              <td className="px-4 py-3">
                {tr(list.status === "active" ? "Running" : "Stopped")}
              </td>
              <td className="px-4 py-3">
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-expanded={open === list.id}
                    onClick={() => setOpen(open === list.id ? null : list.id)}
                  >
                    {tr(open === list.id ? "Close" : "Open")}
                  </Button>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={setStatus.isPending}
                      onClick={() =>
                        setStatus.mutate({
                          id: list.id,
                          status:
                            list.status === "active" ? "archived" : "active",
                        })
                      }
                    >
                      {tr(list.status === "active" ? "Stop list" : "Run again")}
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
        {chosen && (
          <ListPrices key={chosen.id} list={chosen} canManage={canManage} />
        )}
      </section>
      <section className="space-y-4">
        <h2 className="text-lg font-medium">{tr("Bonus offers")}</h2>
        <Offers lists={lists.data ?? []} canManage={canManage} />
      </section>
    </div>
  );
}
