import { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";

export function Section({
  title,
  eyebrow,
  icon: Icon,
  children,
}: {
  title: string;
  eyebrow: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  const { tr } = useLanguage();
  return (
    <Card>
      <CardContent className="px-6">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-emerald-50 p-2 text-[#147d66]">
            <Icon className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-bold text-[#147d66]">{tr(eyebrow)}</p>
            <h3 className="font-bold text-slate-900">{tr(title)}</h3>
          </div>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

export function Empty({ message }: { message: string }) {
  const { tr } = useLanguage();
  return (
    <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">
      {tr(message)}
    </p>
  );
}

/** A scrolling list. Without an `empty` message an empty list shows nothing. */
export function Records<Items extends readonly unknown[]>({
  items,
  empty,
  children,
}: {
  items: Items | undefined;
  empty?: string;
  children: (item: Items[number]) => ReactNode;
}) {
  if (!items?.length && !empty) return null;
  return (
    <div className="mt-5 max-h-96 space-y-2 overflow-y-auto">
      {items?.length ? items.map(children) : <Empty message={empty!} />}
    </div>
  );
}

export const Record = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm">
    {children}
  </div>
);

/** Text typed by users is never sent through the page translator. */
export const Name = ({ children }: { children: ReactNode }) => (
  <span data-i18n-dynamic="true">{children}</span>
);

/** Mutation options: confirm and refresh when saved, or show why it was refused. */
export function useSaved() {
  const { tr } = useLanguage();
  return (message: string, refresh: () => Promise<unknown>) => ({
    onSuccess: async () => {
      toast.success(tr(message));
      await refresh();
    },
    onError: (error: { message: string }) => toast.error(tr(error.message)),
  });
}
