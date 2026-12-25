import { ReactNode } from "react";
import { useLanguage } from "@/contexts/LanguageContext";

export const selectClass =
  "h-9 w-full rounded-md border bg-white px-3 text-sm font-normal";

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const { tr } = useLanguage();
  return (
    <label className="grid gap-1.5 text-sm font-semibold text-slate-600">
      {tr(label)}
      {children}
    </label>
  );
}
