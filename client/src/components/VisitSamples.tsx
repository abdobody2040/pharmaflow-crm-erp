import {
  anySamples,
  availableLots,
  lotsInForm,
  lotKey,
  receiptStatements,
  remainingFor,
  withQuantity,
  type SampleBag,
  type SampleForm,
  type SampleProblem,
  type UnsentSamples,
} from "@shared/samples";
import { Field } from "@/components/FormField";
import { Name } from "@/components/OperationsParts";
import { SignaturePad } from "@/components/Signature";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatNumber } from "@/lib/locale";

export const sampleProblems: Record<SampleProblem, string> = {
  badQuantity: "Write the sample quantity as a whole number.",
  notHeld: "You do not hold this quantity of the samples",
  overLimit: "This is above the sample limit for this customer.",
  needSigner: "Write the name of the person who signed.",
  needSignature: "The doctor has to sign for the samples.",
};

/** The samples part of the visit form: what the representative holds and the signature for it. */
export function VisitSamples({
  bag,
  unsent,
  accountId,
  day,
  form,
  onChange,
}: {
  bag: SampleBag;
  unsent: UnsentSamples[];
  accountId: string;
  day: string;
  form: SampleForm;
  onChange: (form: SampleForm) => void;
}) {
  const { tr, language } = useLanguage();
  const lots = lotsInForm(availableLots(bag, unsent, day), form);
  return (
    <fieldset className="space-y-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">
        {tr("Samples given")}
      </legend>
      {!lots.length && (
        <p className="text-sm text-muted-foreground">
          {tr("You hold no samples to give.")}
        </p>
      )}
      {lots.map(lot => {
        const remaining = remainingFor(bag, unsent, accountId, lot.productName);
        return (
          <label
            key={lotKey(lot)}
            className="flex items-center justify-between gap-3 text-sm"
          >
            <Name>
              <span className="font-medium">{lot.productName}</span>
              <span className="block text-xs text-muted-foreground">
                {tr("Batch")} {lot.lotNumber} · {formatDate(lot.expiryDate)}
              </span>
              <span className="block text-xs text-muted-foreground">
                {tr("With you")}: {formatNumber(lot.quantity)}
                {remaining !== null &&
                  ` · ${tr("Left for this customer")}: ${formatNumber(remaining)}`}
              </span>
            </Name>
            <Input
              className="w-24"
              inputMode="numeric"
              placeholder="0"
              aria-label={`${tr("Quantity")} ${lot.productName} ${lot.lotNumber}`}
              disabled={remaining === 0 && !form.quantities[lotKey(lot)]}
              value={form.quantities[lotKey(lot)] ?? ""}
              onChange={event =>
                onChange(withQuantity(form, lot, event.target.value))
              }
            />
          </label>
        );
      })}
      {anySamples(form) && (
        <>
          <Field label="Name of the person signing">
            <Input
              value={form.signerName}
              maxLength={255}
              onChange={event =>
                onChange({ ...form, signerName: event.target.value })
              }
            />
          </Field>
          <div className="space-y-2">
            <p className="text-sm">
              <Name>{receiptStatements[language]}</Name>
              {!bag.signatureRequired && (
                <span className="text-muted-foreground">
                  {" "}
                  ({tr("optional")})
                </span>
              )}
            </p>
            <SignaturePad
              strokes={form.strokes}
              onChange={strokes => onChange({ ...form, strokes })}
            />
          </div>
        </>
      )}
    </fieldset>
  );
}
