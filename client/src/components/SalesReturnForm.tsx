import { FormEvent } from "react";
import { toast } from "sonner";
import { Field, selectClass } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";

type Invoice = RouterOutputs["sales"]["invoices"]["get"];

export function SalesReturnForm({
  invoiceId,
  lines,
  lots,
  returns,
  onDone,
}: Pick<Invoice, "lines" | "lots" | "returns"> & {
  invoiceId: string;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const create = trpc.sales.returns.create.useMutation({
    onSuccess: async () => {
      toast.success(tr("Return saved."));
      await utils.sales.invalidate();
      await utils.inventory.ledger.invalidate();
      onDone();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const alreadyReturned = returns.flatMap(row => row.lines);
  const open = lines
    .map(line => ({
      ...line,
      left:
        line.quantity -
        alreadyReturned
          .filter(row => row.orderLineId === line.id)
          .reduce((sum, row) => sum + row.quantity, 0),
      freeLeft:
        line.bonusQuantity -
        alreadyReturned
          .filter(row => row.orderLineId === line.id)
          .reduce((sum, row) => sum + row.bonusQuantity, 0),
      lots: lots.filter(lot => lot.productName === line.productName),
    }))
    .filter(line => line.left + line.freeLeft > 0);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const chosen = open.flatMap(line => {
      const quantity = Number(form.get(`quantity-${line.id}`));
      const bonusQuantity = Number(form.get(`bonus-${line.id}`));
      if (!quantity && !bonusQuantity) return [];
      return [
        {
          orderLineId: line.id,
          quantity,
          bonusQuantity,
          lotNumber: line.lots[Number(form.get(`lot-${line.id}`))].lotNumber,
          condition: form.get(`condition-${line.id}`) as "sellable" | "damaged",
        },
      ];
    });
    if (!chosen.length)
      return toast.error(tr("Enter the quantity of at least one product."));
    create.mutate({
      invoiceId,
      reason: String(form.get("reason")),
      lines: chosen,
    });
  };
  return (
    <form
      aria-label={tr("Record a return")}
      onSubmit={submit}
      className="space-y-4 rounded-lg border bg-muted p-5 print:hidden"
    >
      {open.map(line => (
        <fieldset
          key={line.id}
          className="grid items-end gap-3 border-b pb-4 sm:grid-cols-3"
        >
          <legend className="mb-2 font-medium">
            <span data-i18n-dynamic="true">{line.productName}</span> ·{" "}
            {formatNumber(line.left)} {tr("can be returned")}
          </legend>
          <Field label="Quantity returned">
            <Input
              name={`quantity-${line.id}`}
              type="number"
              min="0"
              max={line.left}
              step="1"
              defaultValue="0"
            />
          </Field>
          {line.freeLeft > 0 && (
            <Field label="Free units returned">
              <Input
                name={`bonus-${line.id}`}
                type="number"
                min="0"
                max={line.freeLeft}
                step="1"
                defaultValue="0"
              />
            </Field>
          )}
          <Field label="Batch">
            <select name={`lot-${line.id}`} className={selectClass}>
              {line.lots.map((lot, index) => (
                <option key={index} value={index} data-i18n-dynamic="true">
                  {lot.lotNumber ?? "—"} · {formatDate(lot.expiryDate)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Condition">
            {/* Damaged is the default, so bad goods never reach stock by accident. */}
            <select
              name={`condition-${line.id}`}
              className={selectClass}
              defaultValue="damaged"
            >
              <option value="damaged">{tr("Damaged")}</option>
              <option value="sellable">{tr("Sellable, back to stock")}</option>
            </select>
          </Field>
        </fieldset>
      ))}
      <Field label="Reason">
        <Input name="reason" required minLength={5} />
      </Field>
      <div className="flex gap-2">
        <Button disabled={create.isPending}>{tr("Save return")}</Button>
        <Button type="button" variant="outline" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}
