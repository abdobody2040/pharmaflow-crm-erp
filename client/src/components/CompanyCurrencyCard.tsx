import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { companyCurrencies, type CompanyCurrency } from "@shared/currency";

const names: Record<CompanyCurrency, string> = {
  EGP: "Egyptian pound (EGP)",
  USD: "US dollar (USD)",
};

export default function CompanyCurrencyCard() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const isAdmin = user?.role === "admin";
  const settings = trpc.company.settings.useQuery(undefined, {
    enabled: isAdmin,
  });
  const [choice, setChoice] = useState<CompanyCurrency>();
  const save = trpc.company.setCurrency.useMutation({
    onSuccess: async () => {
      await utils.company.settings.invalidate();
      setChoice(undefined);
      toast.success(tr("The company currency was saved."));
    },
    onError: error => toast.error(tr(error.message)),
  });
  if (!isAdmin || !settings.data) return null;
  const saved = settings.data.currency;
  const currency = choice ?? saved;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ currency });
  };
  return (
    <form
      onSubmit={submit}
      className="grid gap-4 rounded-xl border border-border bg-card p-5 md:col-span-2"
    >
      <div>
        <h2 className="text-base font-medium">{tr("Company currency")}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {tr(
            "New orders, invoices, expenses, purchase orders and fuel records use this currency. Amounts already recorded are not converted. After a change, set each product's price again before selling it."
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm font-medium text-secondary-foreground">
          {tr("Currency")}
          <select
            value={currency}
            onChange={event => setChoice(event.target.value as CompanyCurrency)}
          >
            {companyCurrencies.map(code => (
              <option key={code} value={code}>
                {tr(names[code])}
              </option>
            ))}
          </select>
        </label>
        <Button disabled={currency === saved || save.isPending}>
          {tr("Save currency")}
        </Button>
      </div>
    </form>
  );
}
