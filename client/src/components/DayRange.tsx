import { Field } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { isoDay, localDay } from "@/lib/days";

export type Range = { from: string; to: string };

export const thisMonth = (): Range => {
  const to = isoDay();
  return { from: `${to.slice(0, 7)}-01`, to };
};

const presets: { label: string; range: () => Range }[] = [
  { label: "This month", range: thisMonth },
  {
    label: "Last month",
    range: () => {
      const now = new Date();
      return {
        from: localDay(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        to: localDay(new Date(now.getFullYear(), now.getMonth(), 0)),
      };
    },
  },
  {
    label: "This year",
    range: () => ({ from: `${isoDay().slice(0, 4)}-01-01`, to: isoDay() }),
  },
];

export function DayRange({
  value,
  onChange,
}: {
  value: Range;
  onChange: (range: Range) => void;
}) {
  const { tr } = useLanguage();
  // An emptied date field keeps the last day, so the report never asks for nothing.
  const set = (key: keyof Range) => (event: { target: { value: string } }) =>
    event.target.value && onChange({ ...value, [key]: event.target.value });
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label="From">
        <Input type="date" value={value.from} onChange={set("from")} />
      </Field>
      <Field label="To">
        <Input type="date" value={value.to} onChange={set("to")} />
      </Field>
      <div className="flex gap-2">
        {presets.map(preset => (
          <Button
            key={preset.label}
            type="button"
            variant="outline"
            onClick={() => onChange(preset.range())}
          >
            {tr(preset.label)}
          </Button>
        ))}
      </div>
    </div>
  );
}
