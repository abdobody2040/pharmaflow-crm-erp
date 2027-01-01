import { useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { separator } from "@shared/gs1";
import { selectClass } from "@/components/FormField";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

/**
 * Messages end with the code they are about, as in "This pack is expired: A12", and a list
 * says the line first. Only the sentence is translated.
 */
export function useMessage() {
  const { tr } = useLanguage();
  return function translate(message: string): string {
    // A value refused before the work starts arrives as a list of problems.
    if (message.startsWith("["))
      try {
        return translate(JSON.parse(message)[0].message);
      } catch {
        return message;
      }
    const line = /^Line (\d+): (.+)$/.exec(message);
    if (line) return `${tr("Line")} ${line[1]}: ${translate(line[2])}`;
    const about = /^(.+?): (.+)$/.exec(message);
    return about ? `${tr(about[1])}: ${about[2]}` : tr(message);
  };
}

/** Mutation options: confirm and read everything again, or show why it was refused. */
export function useTraceSaved() {
  const { tr } = useLanguage();
  const translate = useMessage();
  const utils = trpc.useUtils();
  return (message: string) => ({
    onSuccess: async () => {
      toast.success(tr(message));
      await Promise.all([
        utils.traceability.invalidate(),
        utils.inventory.invalidate(),
        utils.expansion.procurement.invalidate(),
      ]);
    },
    onError: (error: { message: string }) =>
      toast.error(translate(error.message)),
  });
}

/**
 * A field for a barcode scanner, which types like a keyboard and ends with Enter. Most
 * scanners send the separator inside a code as Ctrl+], which browsers would ignore.
 */
export function ScanInput({
  label,
  onScan,
  autoFocus,
}: {
  label: string;
  onScan: (code: string) => void;
  autoFocus?: boolean;
}) {
  const { tr } = useLanguage();
  const [value, setValue] = useState("");
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey && (event.key === "]" || event.code === "BracketRight")) {
      event.preventDefault();
      setValue(current => current + separator);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (value.trim()) onScan(value);
      setValue("");
    }
  };
  return (
    <Input
      dir="ltr"
      autoFocus={autoFocus}
      autoComplete="off"
      spellCheck={false}
      aria-label={tr(label)}
      placeholder={tr(label)}
      value={value}
      onChange={event => setValue(event.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

export function Choice({
  value,
  onChange,
  empty,
  items,
  label,
}: {
  value: string;
  onChange: (id: string) => void;
  empty: string;
  items: { id: string; name: string }[] | undefined;
  label?: string;
}) {
  const { tr } = useLanguage();
  return (
    <select
      className={selectClass}
      aria-label={label && tr(label)}
      value={value}
      onChange={event => onChange(event.target.value)}
    >
      <option value="">{tr(empty)}</option>
      {items?.map(item => (
        <option key={item.id} value={item.id} data-i18n-dynamic="true">
          {item.name}
        </option>
      ))}
    </select>
  );
}

/** Codes read from left to right in both languages. */
export const Code = ({ children }: { children: ReactNode }) => (
  <bdi dir="ltr" data-i18n-dynamic="true" className="tabular-nums">
    {children}
  </bdi>
);

export const packStatuses = {
  expected: "Not received yet",
  in_stock: "In stock",
  in_transit: "On its way to a warehouse",
  shipped: "With the customer",
  damaged: "Came back damaged",
  removed: "Taken out of stock",
  cancelled: "Code cancelled",
} as const;

export const eventKinds = {
  registered: "Supplier's list added",
  commissioning: "New codes",
  packing: "Packing",
  unpacking: "Taken out of a carton",
  receiving: "Receipt",
  shipping: "Shipment",
  return: "Customer return",
  removal: "Taken out of stock",
} as const;

export function saveFile(name: string, text: string, type: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
