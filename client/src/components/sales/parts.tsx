import { ReactNode } from "react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

/** A date that was saved without a time, for the date formatter. */
export const dayOf = (date: string) => `${date}T12:00:00`;

/** A calendar day here, `daysFromNow` from today, as YYYY-MM-DD. */
export const isoDay = (daysFromNow: number) => {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  // Local calendar day, not the UTC one.
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
};

/** Names typed by users are never sent through the page translator. */
export const Name = ({ children }: { children: ReactNode }) => (
  <span data-i18n-dynamic="true">{children}</span>
);

export function DataTable({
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
        <table className="w-full min-w-[640px] text-start text-sm">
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

export function useSalesRefresh() {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  return (message: string) => ({
    onSuccess: async () => {
      toast.success(tr(message));
      await utils.sales.invalidate();
      await utils.inventory.invalidate();
    },
    onError: (error: { message: string }) => {
      // These messages carry a product name, so they have no fixed translation.
      const shortage = /^Not enough valid stock: (.+) \(missing (.+)\)$/.exec(
        error.message
      );
      const moved =
        /^(Stock moved after it was counted\. Count it again): (.+)$/.exec(
          error.message
        );
      if (moved) return toast.error(`${tr(moved[1])}: ${moved[2]}`);
      toast.error(
        shortage
          ? `${tr("Not enough valid stock")}: ${shortage[1]} (${tr("missing")} ${shortage[2]})`
          : tr(error.message)
      );
    },
  });
}
