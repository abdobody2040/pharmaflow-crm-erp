import { FormEvent, useState } from "react";
import { Field } from "@/components/FormField";
import { DataTable, Name } from "@/components/sales/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Choice, useTraceSaved } from "./parts";

/** One code that is saved on its own. */
function CodeForm({
  label,
  value,
  onSave,
  pending,
}: {
  label: string;
  value: string | null;
  onSave: (code: string) => void;
  pending: boolean;
}) {
  const { tr } = useLanguage();
  const [typed, setTyped] = useState<string | null>(null);
  const current = typed ?? value ?? "";
  return (
    <form
      className="flex gap-2"
      onSubmit={event => {
        event.preventDefault();
        onSave(current.trim());
      }}
    >
      <Input
        dir="ltr"
        inputMode="numeric"
        className="max-w-48"
        aria-label={label}
        value={current}
        onChange={event => setTyped(event.target.value)}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={pending || current === (value ?? "")}
      >
        {tr("Save")}
      </Button>
    </form>
  );
}

export function Setup() {
  const { tr } = useLanguage();
  const saved = useTraceSaved();
  const setup = trpc.traceability.setup.get.useQuery();
  const saveCompany = trpc.traceability.setup.saveCompany.useMutation(
    saved("Saved.")
  );
  const saveGtin = trpc.traceability.setup.saveGtin.useMutation(
    saved("Saved.")
  );
  const saveGln = trpc.traceability.setup.saveGln.useMutation(saved("Saved."));
  const [added, setAdded] = useState<string[]>([]);
  if (!setup.data) return null;
  const { companyPrefix, otherPrefixes, products, sites, customers } =
    setup.data;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    saveCompany.mutate({
      companyPrefix: String(form.get("own")).trim() || null,
      otherPrefixes: String(form.get("others")).match(/\d+/g) ?? [],
    });
  };
  const places = [
    ...sites.map(site => ({ ...site, isSite: true })),
    ...customers
      .filter(row => row.gln || added.includes(row.id))
      .map(row => ({ ...row, isSite: false })),
  ];
  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="p-5">
          <h3 className="text-base font-medium">
            {tr("GS1 company prefixes")}
          </h3>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {tr(
              "The digits GS1 gives a company, at the start of its codes. Yours is used to number cartons. Those of suppliers and customers are needed for XML files."
            )}
          </p>
          <form
            onSubmit={submit}
            className="mt-4 grid items-end gap-3 sm:grid-cols-2"
          >
            <Field label="Your company's prefix">
              <Input
                dir="ltr"
                name="own"
                inputMode="numeric"
                defaultValue={companyPrefix ?? ""}
              />
            </Field>
            <Field label="Other companies' prefixes">
              <Input
                dir="ltr"
                name="others"
                defaultValue={otherPrefixes.join(", ")}
              />
            </Field>
            <Button className="sm:w-fit" disabled={saveCompany.isPending}>
              {tr("Save")}
            </Button>
          </form>
        </CardContent>
      </Card>
      <div className="space-y-3">
        <h3 className="text-base font-medium">
          {tr("International product codes (GTIN)")}
        </h3>
        <DataTable
          headers={["Product", "Code under the barcode"]}
          empty={
            !products.length && "Add your products on the Sales screen first."
          }
        >
          {products.map(product => (
            <tr key={product.productId}>
              <td className="px-4 py-3 font-medium">
                <Name>{product.productName}</Name>
              </td>
              <td className="px-4 py-3">
                <CodeForm
                  key={product.gtin}
                  label={`GTIN ${product.productName}`}
                  value={product.gtin}
                  pending={saveGtin.isPending}
                  onSave={gtin =>
                    saveGtin.mutate({ productId: product.productId, gtin })
                  }
                />
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 className="text-base font-medium">
            {tr("Location numbers (GLN) of warehouses and customers")}
          </h3>
          <div className="w-64">
            <Choice
              value=""
              label="Add a customer"
              onChange={id => id && setAdded(current => [...current, id])}
              empty="Add a customer"
              items={customers.filter(
                row => !row.gln && !added.includes(row.id)
              )}
            />
          </div>
        </div>
        <DataTable
          headers={["Place", "GLN"]}
          empty={!places.length && "Add a warehouse on the Inventory screen."}
        >
          {places.map(place => (
            <tr key={place.id}>
              <td className="px-4 py-3 font-medium">
                <Name>{place.name}</Name>
                <p className="text-xs font-normal text-muted-foreground">
                  {tr(place.isSite ? "Warehouse" : "Customer")}
                </p>
              </td>
              <td className="px-4 py-3">
                <CodeForm
                  key={place.gln}
                  label={`GLN ${place.name}`}
                  value={place.gln}
                  pending={saveGln.isPending}
                  onSave={gln =>
                    saveGln.mutate({
                      [place.isSite ? "siteId" : "accountId"]: place.id,
                      gln,
                    })
                  }
                />
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
    </div>
  );
}
