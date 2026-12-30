import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  featureGroups,
  featureInfo,
  featurePresets,
  features,
  withoutFeature,
  withRequired,
  type Feature,
} from "@shared/features";

const presets = Object.entries(featurePresets);
const groups = Object.entries(featureGroups);

export default function FeaturePicker({
  value,
  onChange,
}: {
  value: readonly Feature[];
  onChange: (features: Feature[]) => void;
}) {
  const { tr } = useLanguage();
  const matches = (list: readonly Feature[]) =>
    list.length === value.length && list.every(item => value.includes(item));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">
          {tr("Start from")}
        </span>
        {presets.map(([key, preset]) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={matches(preset.features)}
            className="aria-pressed:border-primary aria-pressed:text-primary"
            onClick={() => onChange([...preset.features])}
          >
            {tr(preset.label)}
          </Button>
        ))}
      </div>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {groups.map(([group, title]) => (
          <fieldset key={group}>
            <legend className="mb-1 text-sm font-medium">{tr(title)}</legend>
            {features
              .filter(feature => featureInfo[feature].group === group)
              .map(feature => {
                const { label, requires } = featureInfo[feature];
                return (
                  <label
                    key={feature}
                    className="flex cursor-pointer items-start gap-2.5 py-1.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 accent-primary"
                      checked={value.includes(feature)}
                      onChange={event =>
                        onChange(
                          event.target.checked
                            ? withRequired([...value, feature])
                            : withoutFeature(value, feature)
                        )
                      }
                    />
                    <span>
                      {tr(label)}
                      {requires.length > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          {tr("Needs")}:{" "}
                          {requires
                            .map(item => tr(featureInfo[item as Feature].label))
                            .join(" + ")}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
          </fieldset>
        ))}
      </div>
    </div>
  );
}
