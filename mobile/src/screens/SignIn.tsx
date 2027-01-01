import { useState } from "react";
import { Linking, View } from "react-native";
import { serverAddress, signIn, type SignInStep } from "../api";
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

  const [step, setStep] = useState<Exclude<
    SignInStep,
    { step: "done" }
  > | null>(null);
  const [secondCode, setSecondCode] = useState("");
  /** Set once two-step sign-in is on; the codes are shown before the app opens. */
  const [ready, setReady] = useState<{
    account: Account;
    recoveryCodes: string[];
  } | null>(null);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
    } catch (error) {
      if (!(error instanceof ApiError) || [0, 502].includes(error.status))
        setProblem(t("noConnection"));
      else if (error.status === 429) setProblem(t("tooMany"));
      else if (!step) setProblem(error.message);
      else if (error.status === 401) {
        // The half-finished sign-in expired, so it starts again from the password.
        restart();
        setProblem(t("tooLong"));
      } else setProblem(t("badCode"));
    }
    setBusy(false);
  };
  const restart = () => {
    setStep(null);
    setPassword("");
    setSecondCode("");
    setProblem("");
  };
  const advance = async (next: SignInStep) => {
    if (next.step === "done") return onSignedIn(next.account);
    setStep(next);
  };
  const submit = () => {
    const address = serverAddress(server, __DEV__);
    if (!address) return setProblem(t("badServer"));
    void attempt(async () =>
      advance(await signIn(address, email, password, company))
    );
  };
  const submitCode = () =>
    void attempt(async () => {
      if (step?.step === "code") await advance(await step.finish(secondCode));
      if (step?.step === "setup") setReady(await step.confirm(secondCode));
    });
  const code = {
    autoCapitalize: "none",
    autoCorrect: false,
    // Addresses and codes are written left to right in both languages.
    style: { direction: "ltr" },
  } as const;

  if (ready)
    return (
      <Card>
        <Heading>{t("recoveryTitle")}</Heading>
        <Text>{t("recoveryHint")}</Text>
        <Text selectable style={{ direction: "ltr", fontFamily: "monospace" }}>
          {ready.recoveryCodes.join("\n")}
        </Text>
        <Button
          title={t("recoverySaved")}
          onPress={() => void attempt(() => onSignedIn(ready.account))}
          busy={busy}
        />
      </Card>
    );
  if (step)
    return (
      <Card>
        <Heading>
          {t(step.step === "setup" ? "setupTitle" : "codeTitle")}
        </Heading>
        <Text>{t(step.step === "setup" ? "setupHint" : "codeHint")}</Text>
        {step.step === "setup" && (
          <>
            <Button
              kind="outline"
              title={t("openAuthenticator")}
              onPress={() =>
                void Linking.openURL(step.uri).catch(() =>
                  setProblem(t("noAuthenticator"))
                )
              }
            />
            <View>
              <Text bold>{t("key")}</Text>
              <Text
                selectable
                testID="two-step-key"
                style={{ direction: "ltr", fontFamily: "monospace" }}
              >
                {step.key.match(/.{1,4}/g)?.join(" ")}
              </Text>
            </View>
          </>
        )}
        <Field
          {...code}
          label={t("code")}
          value={secondCode}
          onChangeText={setSecondCode}
          // A recovery code has letters, so the number pad fits only the setup.
          keyboardType={step.step === "setup" ? "number-pad" : "default"}
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          onSubmitEditing={submitCode}
        />
        {!!problem && <Notice tone="danger" text={problem} />}
        <View style={{ gap: 8 }}>
          <Button
            title={t(step.step === "setup" ? "confirm" : "signIn")}
            onPress={submitCode}
            busy={busy}
            disabled={secondCode.trim().length < 6}
          />
          <Button kind="plain" title={t("back")} onPress={restart} />
        </View>
      </Card>
    );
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
