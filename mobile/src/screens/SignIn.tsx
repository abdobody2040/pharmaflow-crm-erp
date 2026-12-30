import { useState } from "react";
import { View } from "react-native";
import { serverAddress, signIn } from "../api";
import { useLanguage } from "../i18n";
import type { Account } from "../session";
import { ApiError } from "../transport";
import { Button, Card, Field, Heading, Notice, Text } from "../ui";

export function SignIn({
  previous,
  onSignedIn,
  onCancel,
}: {
  /** The account whose session ended, so only the password is missing. */
  previous: Account | null;
  onSignedIn: (account: Account) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useLanguage();
  const [server, setServer] = useState(
    previous?.apiBaseUrl ?? process.env.EXPO_PUBLIC_PHARMAFLOW_API_URL ?? ""
  );
  const [company, setCompany] = useState(previous?.tenantSlug ?? "");
  const [email, setEmail] = useState(previous?.user.email ?? "");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const address = serverAddress(server, __DEV__);
    if (!address) return setProblem(t("badServer"));
    setBusy(true);
    setProblem("");
    try {
      await onSignedIn(await signIn(address, email, password, company));
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.status !== 0 && error.status !== 502
          ? error.message
          : t("noConnection")
      );
      setBusy(false);
    }
  };
  const code = {
    autoCapitalize: "none",
    autoCorrect: false,
    // Addresses and codes are written left to right in both languages.
    style: { direction: "ltr" },
  } as const;

  return (
    <Card>
      <Heading>{t("signInTitle")}</Heading>
      {previous ? (
        <Notice tone="warning" text={t("signInAgain")} />
      ) : (
        <Text tone="muted">{t("firstTime")}</Text>
      )}
      <Field
        {...code}
        label={t("server")}
        value={server}
        onChangeText={setServer}
        keyboardType="url"
        placeholder="https://"
      />
      <Field
        {...code}
        label={t("company")}
        value={company}
        onChangeText={setCompany}
      />
      <Field
        {...code}
        label={t("email")}
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoComplete="email"
      />
      <Field
        {...code}
        label={t("password")}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        onSubmitEditing={submit}
      />
      {!!problem && <Notice tone="danger" text={problem} />}
      <View style={{ gap: 8 }}>
        <Button
          title={busy ? t("signingIn") : t("signIn")}
          onPress={submit}
          busy={busy}
          disabled={!server.trim() || !email.trim() || !password}
        />
        {onCancel && (
          <Button kind="plain" title={t("back")} onPress={onCancel} />
        )}
      </View>
    </Card>
  );
}
