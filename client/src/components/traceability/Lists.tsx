import { FormEvent, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Field } from "@/components/FormField";
import { DataTable, Name } from "@/components/sales/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { Choice, Code, saveFile, useMessage, useTraceSaved } from "./parts";

const day = (form: FormData, name: string) =>
  String(form.get(name)) || undefined;
const count = (form: FormData, name: string) =>
  Number(form.get(name)) || undefined;

function Origin() {
  const { tr } = useLanguage();
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        name="imported"
        type="checkbox"
        className="h-4 w-4 accent-primary"
      />
      {tr("Imported goods")}
    </label>
  );
}

function Generate() {
  const { tr } = useLanguage();
  const saved = useTraceSaved();
  const setup = trpc.traceability.setup.get.useQuery();
  const [siteId, setSiteId] = useState("");
  const [productId, setProductId] = useState("");
  const generate = trpc.traceability.lists.generate.useMutation(
    saved("Serial numbers are ready.")
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    generate.mutate(
      {
        siteId,
        productId,
        lotNumber: String(form.get("lot")),
        expiryDate: String(form.get("expiry")),
        manufacturedOn: day(form, "made"),
        imported: form.has("imported"),
        quantity: Number(form.get("quantity")),
        perCarton: count(form, "perCarton"),
        cartonsPerPallet: count(form, "perPallet"),
      },
      { onSuccess: () => element.reset() }
    );
  };
  return (
    <Card>
      <CardContent className="p-5">
        <h3 className="text-base font-medium">
          {tr("Make serial numbers for a batch")}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr(
            "For companies that make or import the product. Each pack gets a random number that is never repeated."
          )}
        </p>
        <form
          aria-label={tr("Make serial numbers for a batch")}
          onSubmit={submit}
          className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          <Field label="Product">
            <Choice
              value={productId}
              onChange={setProductId}
              empty="Choose a product"
              items={setup.data?.products
                .filter(row => row.gtin)
                .map(row => ({ id: row.productId, name: row.productName }))}
            />
          </Field>
          <Field label="Warehouse">
            <Choice
              value={siteId}
              onChange={setSiteId}
              empty="Choose a warehouse"
              items={setup.data?.sites}
            />
          </Field>
          <Field label="Batch number">
            <Input name="lot" required maxLength={20} />
          </Field>
          <Field label="Manufacturing date">
            <Input name="made" type="date" />
          </Field>
          <Field label="Expiry date">
            <Input name="expiry" type="date" required />
          </Field>
          <Field label="Number of packs">
            <Input
              name="quantity"
              type="number"
              required
              min="1"
              max="20000"
            />
          </Field>
          <Field label="Packs in each carton (optional)">
            <Input name="perCarton" type="number" min="1" />
          </Field>
          <Field label="Cartons on each pallet (optional)">
            <Input name="perPallet" type="number" min="1" max="1000" />
          </Field>
          <Origin />
          <Button disabled={!siteId || !productId || generate.isPending}>
            {tr("Make the numbers")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function Import() {
  const { tr } = useLanguage();
  const saved = useTraceSaved();
  const sites = trpc.inventory.sites.list.useQuery();
  const [siteId, setSiteId] = useState("");
  const [own, setOwn] = useState(false);
  const add = trpc.traceability.lists.import.useMutation(
    saved("The list was added. Receive the goods when they arrive.")
  );
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    add.mutate(
      {
        siteId,
        own,
        text: await (form.get("file") as File).text(),
        imported: form.has("imported"),
        manufacturedOn: own ? day(form, "made") : undefined,
      },
      { onSuccess: () => element.reset() }
    );
  };
  return (
    <Card>
      <CardContent className="p-5">
        <h3 className="text-base font-medium">{tr("Add a list of codes")}</h3>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          {tr(
            "The drug authority's CSV file, or a text file with one barcode on each line: each carton first, then the packs inside it."
          )}
        </p>
        <form
          aria-label={tr("Add a list of codes")}
          onSubmit={event => void submit(event)}
          className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          <Field label="File">
            <Input name="file" type="file" required accept=".csv,.txt" />
          </Field>
          <Field label="Warehouse">
            <Choice
              value={siteId}
              onChange={setSiteId}
              empty="Choose a warehouse"
              items={sites.data?.filter(site => site.status === "active")}
            />
          </Field>
          <Field label="Who reports these codes to the drug authority?">
            <select
              className="h-9 w-full rounded-md border bg-card px-3 text-sm font-normal"
              value={own ? "own" : "supplier"}
              onChange={event => setOwn(event.target.value === "own")}
            >
              <option value="supplier">{tr("The supplier")}</option>
              <option value="own">
                {tr("We do: we make or import this product")}
              </option>
            </select>
          </Field>
          {own && (
            <>
              <Field label="Manufacturing date">
                <Input name="made" type="date" />
              </Field>
              <Origin />
            </>
          )}
          <Button disabled={!siteId || add.isPending}>
            {tr("Add the list")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

const cell = (text: string) =>
  /[",]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

export function Lists({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const saved = useTraceSaved();
  const translate = useMessage();
  const utils = trpc.useUtils();
  const lists = trpc.traceability.lists.list.useQuery();
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const cancel = trpc.traceability.lists.cancel.useMutation(
    saved("The list was cancelled.")
  );
  const download = async (id: string, number: number) => {
    try {
      const packs = await utils.traceability.lists.codes.fetch({ id });
      const rows = packs.map(pack =>
        [
          // Kept as text, or a spreadsheet drops the first zero.
          pack.gtin,
          pack.serial,
          pack.lotNumber,
          pack.expiryDate,
          pack.carton,
          pack.written,
        ]
          .map(cell)
          .join(",")
      );
      saveFile(
        `codes-${number}.csv`,
        ["GTIN,Serial,Batch,Expiry,Carton SSCC,DataMatrix", ...rows, ""].join(
          "\r\n"
        ),
        "text/csv"
      );
    } catch (error) {
      toast.error(translate((error as Error).message));
    }
  };
  return (
    <div className="space-y-5">
      {canManage && (
        <>
          <Import />
          <Generate />
        </>
      )}
      <DataTable
        headers={["List", "Batches", "Packs", "Not received yet", ""]}
        empty={lists.data?.length === 0 && "No lists of codes yet."}
      >
        {lists.data?.map(list => {
          const waiting = list.lots.reduce(
            (total, lot) => total + lot.waiting,
            0
          );
          return (
            <tr key={list.id}>
              <td className="px-4 py-3 font-medium">
                #{list.eventNumber} ·{" "}
                {tr(
                  list.kind === "registered"
                    ? "From a supplier"
                    : "Our own codes"
                )}
                <p className="text-xs font-normal text-muted-foreground">
                  {formatDateTime(list.occurredAt)}
                </p>
              </td>
              <td className="px-4 py-3">
                {list.lots.map((lot, index) => (
                  <p key={index}>
                    <Name>{lot.productName}</Name> · <Code>{lot.lotNumber}</Code>{" "}
                    · {formatDate(lot.expiryDate)}
                  </p>
                ))}
              </td>
              <td className="px-4 py-3">{formatNumber(list.packCount)}</td>
              <td className="px-4 py-3">
                {list.cancelledAt ? tr("Cancelled") : formatNumber(waiting)}
              </td>
              <td className="px-4 py-3">
                {canManage && !list.cancelledAt && (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void download(list.id, list.eventNumber)}
                    >
                      {tr("Download the codes")}
                    </Button>
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/traceability/labels/${list.id}`}>
                        {tr("Carton labels")}
                      </Link>
                    </Button>
                    {waiting === list.packCount &&
                      (cancelling === list.id ? (
                        <form
                          className="flex gap-2"
                          onSubmit={event => {
                            event.preventDefault();
                            cancel.mutate(
                              { id: list.id, reason },
                              {
                                onSuccess: () => {
                                  setCancelling(null);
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
                          <Button size="sm" disabled={cancel.isPending}>
                            {tr("Confirm")}
                          </Button>
                        </form>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setCancelling(list.id)}
                        >
                          {tr("Cancel the list")}
                        </Button>
                      ))}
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
