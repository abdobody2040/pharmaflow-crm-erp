import type { ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";

/** A value to take to another system, always shown left to right. */
export function CopyLine({ label, value }: { label: string; value: string }) {
  const { tr } = useLanguage();
  const copy = () =>
    navigator.clipboard.writeText(value).then(
      () => toast.success(tr("Copied")),
      () => toast.error(tr("Select the text and copy it."))
    );
  return (
    <div className="flex flex-wrap gap-2">
      <Input
        readOnly
        dir="ltr"
        className="min-w-52 flex-1 font-mono text-xs"
        aria-label={tr(label)}
        value={value}
        onFocus={event => event.target.select()}
      />
      <Button variant="outline" onClick={() => void copy()}>
        {tr("Copy")}
      </Button>
    </div>
  );
}

export function Choices<T extends string>({
  title,
  options,
  value,
  onChange,
}: {
  title: string;
  options: readonly (readonly [T, string])[];
  value: readonly T[];
  onChange: (value: T[]) => void;
}) {
  const { tr } = useLanguage();
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-secondary-foreground">
        {tr(title)}
      </legend>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {options.map(([key, label]) => (
          <label
            key={key}
            className="flex cursor-pointer items-start gap-2.5 py-1.5 text-sm"
          >
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={value.includes(key)}
              onChange={event =>
                onChange(
                  event.target.checked
                    ? [...value, key]
                    : value.filter(item => item !== key)
                )
              }
            />
            {tr(label)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Stopping a connection cannot be undone, so it asks first. */
export function StopButton({
  label,
  title,
  description,
  onConfirm,
}: {
  label: string;
  title: string;
  description: string;
  onConfirm: () => void;
}) {
  const { tr } = useLanguage();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="outline">
          {tr(label)}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{tr(title)}</AlertDialogTitle>
          <AlertDialogDescription>{tr(description)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tr("Cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{tr(label)}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="py-8 text-center text-sm text-muted-foreground">{children}</p>
);
