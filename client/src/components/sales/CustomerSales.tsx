import { useState } from "react";
import { Link } from "wouter";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { followUpChannels } from "@/components/sales/CustomerBalances";
import { dayOf, Name, useSalesRefresh } from "@/components/sales/parts";
import { Field, selectClass } from "@/components/FormField";
import { Stat } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";

type Terms = RouterOutputs["sales"]["customer"]["terms"];

function EditTerms({
  accountId,
  terms,
  onDone,
}: {
  accountId: string;
  terms: Terms;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const has = useFeatures();
  const refresh = useSalesRefresh();
  const lists = trpc.sales.pricing.lists.useQuery(undefined, {
    enabled: has("priceLists"),
  });
  const [limit, setLimit] = useState(terms.creditLimit ?? "");
  const [days, setDays] = useState(String(terms.paymentDays ?? ""));
  const [listId, setListId] = useState(terms.priceListId ?? "");
  const saved = refresh("Customer terms saved.");
  const setTerms = trpc.sales.credit.setTerms.useMutation({
    onError: saved.onError,
  });
  const assign = trpc.sales.pricing.assign.useMutation({
    onError: saved.onError,
  });
  const submit = async () => {
    if (has("creditControl"))
      await setTerms.mutateAsync({
        accountId,
        creditLimit: limit === "" ? null : Number(limit),
        paymentDays: days === "" ? null : Number(days),
      });
    if (has("priceLists") && listId !== (terms.priceListId ?? ""))
      await assign.mutateAsync({ accountId, priceListId: listId || null });
    await saved.onSuccess();
    onDone();
  };
  return (
    <form
      className="mt-4 grid items-end gap-3 sm:grid-cols-2"
      onSubmit={event => {
        event.preventDefault();
        // A refusal is shown by the mutation itself.
        submit().catch(() => undefined);
      }}
    >
      {has("creditControl") && (
        <>
          <Field label="Credit limit">
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder={tr("No limit")}
              value={limit}
              onChange={event => setLimit(event.target.value)}
            />
          </Field>
          <Field label="Days to pay">
            <Input
              type="number"
              min="0"
              max="365"
              step="1"
              placeholder="30"
              value={days}
              onChange={event => setDays(event.target.value)}
            />
          </Field>
        </>
      )}
      {has("priceLists") && (
        <Field label="Price list">
          <select
            className={selectClass}
            value={listId}
            onChange={event => setListId(event.target.value)}
          >
            <option value="">{tr("Usual prices")}</option>
            {lists.data
              ?.filter(
                list =>
                  list.status === "active" || list.id === terms.priceListId
              )
              .map(list => (
                <option key={list.id} value={list.id} data-i18n-dynamic="true">
                  {list.name}
                </option>
              ))}
          </select>
        </Field>
      )}
      <div className="flex gap-2">
        <Button disabled={setTerms.isPending || assign.isPending}>
          {tr("Save")}
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Sales, debt and agreed terms on the customer's page. */
export function CustomerSales({
  accountId,
  role,
}: {
  accountId: string;
  role: string;
}) {
  const { tr } = useLanguage();
  const has = useFeatures();
  const withTerms = has("creditControl") || has("priceLists");
  const query = trpc.sales.customer.useQuery({ accountId });
  const followUps = trpc.sales.credit.history.useQuery(
    { accountId },
    { enabled: has("creditControl") }
  );
  const [editing, setEditing] = useState(false);
  const data = query.data;
  if (!data) return null;
  const { terms } = data;
  const main = data.debts[0];
  const canManage = role === "admin" || role === "manager";
  const sum = (field: "owed" | "late" | "credit") =>
    data.debts
      .filter((row, index) => index === 0 || Number(row[field]))
      .map(row => formatCurrency(row[field], row.currency))
      .join(" + ");
  const details: [string, string][] = [
    ...(has("creditControl")
      ? ([
          ...(role === "rep"
            ? []
            : [
                [
                  "Credit limit",
                  terms.creditLimit && terms.creditCurrency
                    ? formatCurrency(terms.creditLimit, terms.creditCurrency)
                    : tr("No limit"),
                ],
                ...(terms.creditLimit && terms.creditCurrency === main.currency
                  ? [
                      [
                        "Credit left",
                        formatCurrency(
                          Number(terms.creditLimit) -
                            Number(main.owed) +
                            Number(main.credit),
                          main.currency
                        ),
                      ],
                    ]
                  : []),
              ]),
          [
            "Days to pay",
            terms.paymentDays === null ? "—" : formatNumber(terms.paymentDays),
          ],
        ] as [string, string][])
      : []),
  ];
  return (
    <section aria-label={tr("Sales and debt")} className="space-y-4">
      <h2 className="text-lg font-medium">{tr("Sales and debt")}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={tr("Net sales in 12 months")}
          value={formatCurrency(data.yearSales, data.currency)}
        />
        <Stat label={tr("Left to pay")} value={sum("owed")} />
        <Stat label={tr("Late amount")} value={sum("late")} />
        <Stat
          label={tr("Orders waiting for an invoice")}
          value={formatNumber(data.waitingOrders)}
        />
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardContent className="overflow-x-auto p-5">
            <h3 className="text-base font-medium">{tr("Latest invoices")}</h3>
            {data.invoices.length ? (
              <table className="mt-3 w-full min-w-[560px] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    {["Invoice", "Date", "Total", "Left to pay", "Due"].map(
                      header => (
                        <th key={header} className="py-2 text-start">
                          {tr(header)}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.invoices.map(invoice => {
                    const left = Number(invoice.outstanding);
                    const late = left > 0 && invoice.late;
                    return (
                      <tr key={invoice.id}>
                        <td className="py-2.5 font-medium">
                          <Link
                            href={`/sales/invoices/${invoice.id}`}
                            className="hover:underline"
                          >
                            #{invoice.invoiceNumber}
                          </Link>
                        </td>
                        <td>{formatDate(invoice.createdAt)}</td>
                        <td>
                          {formatCurrency(invoice.total, invoice.currency)}
                        </td>
                        <td>
                          {invoice.status === "voided"
                            ? tr("Voided")
                            : left > 0
                              ? formatCurrency(left, invoice.currency)
                              : left < 0
                                ? `${tr("Owed to the customer")} ${formatCurrency(-left, invoice.currency)}`
                                : tr("Paid")}
                        </td>
                        <td className={late ? "text-destructive" : ""}>
                          {formatDate(dayOf(invoice.dueDate))}
                          {late && ` · ${tr("Late")}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                {tr("No invoices yet.")}
              </p>
            )}
          </CardContent>
        </Card>
        {withTerms && (
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base font-medium">
                  {tr("Prices and credit")}
                </h3>
                {canManage && !editing && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing(true)}
                  >
                    {tr("Edit")}
                  </Button>
                )}
              </div>
              {editing ? (
                <EditTerms
                  accountId={accountId}
                  terms={terms}
                  onDone={() => setEditing(false)}
                />
              ) : (
                <dl className="mt-3 divide-y text-sm">
                  {details.map(([label, value]) => (
                    <div
                      key={label}
                      className="flex justify-between gap-4 py-2"
                    >
                      <dt className="text-muted-foreground">{tr(label)}</dt>
                      <dd className="font-medium">{value}</dd>
                    </div>
                  ))}
                  {has("priceLists") && (
                    <div className="flex justify-between gap-4 py-2">
                      <dt className="text-muted-foreground">
                        {tr("Price list")}
                      </dt>
                      <dd className="font-medium">
                        {terms.priceListName ? (
                          <Name>{terms.priceListName}</Name>
                        ) : (
                          tr("Usual prices")
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
            </CardContent>
          </Card>
        )}
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">{tr("Most bought")}</h3>
            <ul className="mt-3 divide-y text-sm">
              {data.products.map(product => (
                <li
                  key={product.name}
                  className="flex justify-between gap-4 py-2"
                >
                  <span>
                    <Name>{product.name}</Name> ×{" "}
                    {formatNumber(product.quantity)}
                  </span>
                  <span className="font-medium">
                    {formatCurrency(product.net, data.currency)}
                  </span>
                </li>
              ))}
            </ul>
            {!data.products.length && (
              <p className="text-sm text-muted-foreground">
                {tr("No sales in this period.")}
              </p>
            )}
          </CardContent>
        </Card>
        {has("creditControl") && !!followUps.data?.length && (
          <Card className="lg:col-span-2">
            <CardContent className="p-5">
              <h3 className="text-base font-medium">
                {tr("Collection follow-ups")}
              </h3>
              <ul className="mt-3 divide-y text-sm">
                {followUps.data.map(row => (
                  <li key={row.id} className="py-2.5">
                    <p>
                      <Name>{row.note}</Name>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {tr(followUpChannels[row.channel])} ·{" "}
                      {formatDate(row.createdAt)} · <Name>{row.byName}</Name>
                      {row.promisedDate &&
                        ` · ${tr("Promised")}: ${formatDate(dayOf(row.promisedDate))}`}
                    </p>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </section>
  );
}
