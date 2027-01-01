import { View } from "react-native";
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
  type UnsentSamples,
} from "../../../shared/samples";
import { useLanguage } from "../i18n";
import { SignaturePad } from "../Signature";
import { Card, Field, Heading, Text } from "../ui";

/** What the representative holds, how much of it was given, and the doctor's signature. */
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
  const { language, t } = useLanguage();
  const lots = lotsInForm(availableLots(bag, unsent, day), form);
  return (
    <Card>
      <Heading>{t("samples")}</Heading>
      {!lots.length && <Text tone="muted">{t("noSamples")}</Text>}
      {lots.map(lot => {
        const remaining = remainingFor(bag, unsent, accountId, lot.productName);
        return (
          <View
            key={lotKey(lot)}
            style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}
          >
            <View style={{ flex: 1 }}>
              <Text bold>{lot.productName}</Text>
              <Text size={13} tone="muted">
                {t("batch", { lot: lot.lotNumber, expiry: lot.expiryDate })}
              </Text>
              <Text size={13} tone="muted">
                {t("withYou", { n: lot.quantity })}
                {remaining !== null &&
                  ` · ${t("leftForCustomer", { n: remaining })}`}
              </Text>
            </View>
            <View style={{ width: 96 }}>
              <Field
                label={t("quantity")}
                accessibilityLabel={`${t("quantity")} ${lot.productName} ${lot.lotNumber}`}
                value={form.quantities[lotKey(lot)] ?? ""}
                onChangeText={text => onChange(withQuantity(form, lot, text))}
                editable={remaining !== 0 || !!form.quantities[lotKey(lot)]}
                keyboardType="number-pad"
                maxLength={6}
                placeholder="0"
              />
            </View>
          </View>
        );
      })}
      {anySamples(form) && (
        <>
          <Field
            label={t("signerName")}
            value={form.signerName}
            onChangeText={signerName => onChange({ ...form, signerName })}
            maxLength={255}
          />
          <Text>
            {receiptStatements[language]}
            {!bag.signatureRequired && ` (${t("optional")})`}
          </Text>
          <SignaturePad
            strokes={form.strokes}
            onChange={strokes => onChange({ ...form, strokes })}
          />
        </>
      )}
    </Card>
  );
}
