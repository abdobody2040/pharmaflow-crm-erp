import { useMemo, useState } from "react";
import type { Customer } from "../api";
import { useLanguage, type TextKey } from "../i18n";
import { Button, Card, Field, Heading, Row, Text } from "../ui";
import { searchable } from "../visit";

const SHOWN = 50;

export function ChooseCustomer({
  customers,
  onChoose,
  onBack,
}: {
  customers: Customer[];
  onChoose: (customer: Customer) => void;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const indexed = useMemo(
    () =>
      customers.map(customer => ({
        customer,
        text: searchable(`${customer.name} ${customer.specialty ?? ""}`),
      })),
    [customers]
  );
  const words = searchable(search).split(/\s+/).filter(Boolean);
  const found = indexed.filter(({ text }) =>
    words.every(word => text.includes(word))
  );
  return (
    <Card>
      <Heading>{t("chooseCustomer")}</Heading>
      <Field
        label={t("search")}
        value={search}
        onChangeText={setSearch}
        autoCorrect={false}
      />
      {found.slice(0, SHOWN).map(({ customer }) => (
        <Row
          key={customer.id}
          title={customer.name}
          detail={[t(customer.accountType as TextKey), customer.specialty]
            .filter(Boolean)
            .join(" · ")}
          onPress={() => onChoose(customer)}
        />
      ))}
      {!found.length && (
        <Text tone="muted">
          {customers.length ? t("noMatch") : t("noCopy")}
        </Text>
      )}
      {found.length > SHOWN && (
        <Text size={13} tone="muted">
          {t("more", { n: SHOWN })}
        </Text>
      )}
      <Button kind="plain" title={t("back")} onPress={onBack} />
    </Card>
  );
}
