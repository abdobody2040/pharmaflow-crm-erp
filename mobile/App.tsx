import { randomUUID } from "expo-crypto";
import { addNetworkStateListener } from "expo-network";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { fetchOfflineCopy, openFeatures } from "./src/api";
import {
  LanguageContext,
  readLanguage,
  saveLanguage,
  translator,
  type Language,
} from "./src/i18n";
import { beginShift, endShift } from "./src/location";
import {
  clearOfflineCopies,
  enqueue,
  readOfflineCopy,
  retry,
  savedVisits,
  writeOfflineCopy,
  type SavedVisit,
} from "./src/offline";
import type { SyncResult } from "./src/queue";
import { ChooseCustomer } from "./src/screens/ChooseCustomer";
import { Home } from "./src/screens/Home";
import {
  RecordVisit,
  startForm,
  type VisitDraft,
  type VisitTarget,
} from "./src/screens/RecordVisit";
import { SignIn } from "./src/screens/SignIn";
import {
  clearAccount,
  ownerOf,
  readAccount,
  readShift,
  writeAccount,
  type Account,
  type Shift,
} from "./src/session";
import { sync } from "./src/sync";
import { ApiError } from "./src/transport";
import { Button, colors, Notice, Text } from "./src/ui";
import type { VisitPayload } from "./src/visit";

const RETRY_EVERY = 60_000;
const SIGN_OUT_WAIT = 5_000;
const fieldRoles = ["admin", "manager", "rep"];

type Screen =
  | { name: "home" }
  | { name: "sign-in" }
  | { name: "choose" }
  | {
      name: "visit";
      /** Set when a refused visit is being corrected. */
      id?: string;
      target: VisitTarget;
      form: VisitDraft;
      changed: boolean;
    };

export default function App() {
  const [ready, setReady] = useState(false);
  const [language, setLanguage] = useState<Language>("en");
  const [account, setAccount] = useState<Account | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [status, setStatus] = useState<SyncResult | "sending">("done");
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [justSaved, setJustSaved] = useState(false);
  /** Bumped whenever the phone's database changed, so the screens read it again. */
  const [, setRevision] = useState(0);
  const reread = useCallback(() => setRevision(count => count + 1), []);
  const scroll = useRef<ScrollView>(null);
  const t = translator(language);

  /** Sends what is waiting, then brings a fresh copy for the next time without a connection. */
  const refresh = useCallback(async () => {
    const current = await readAccount();
    if (!current) return;
    // Signing out while this waits must not bring the account or its customers back.
    const stillHere = async () =>
      (await readAccount())?.accessToken === current.accessToken;
    setStatus("sending");
    let result = await sync();
    if (result === "done") {
      try {
        const features = await openFeatures(current);
        if (!(await stillHere())) return;
        if (!features) result = "signed-out";
        else {
          if (features.join() !== current.features.join()) {
            const updated = { ...current, features };
            await writeAccount(updated);
            setAccount(updated);
          }
          if (
            features.includes("visits") &&
            fieldRoles.includes(current.user.role)
          ) {
            const copy = await fetchOfflineCopy(current);
            if (!(await stillHere())) return;
            writeOfflineCopy(ownerOf(current), copy);
          }
        }
      } catch (error) {
        const code = error instanceof ApiError ? error.status : 0;
        result = code === 401 ? "signed-out" : "offline";
      }
    }
    if (!(await stillHere())) return;
    setStatus(result);
    reread();
  }, [reread]);

  useEffect(() => {
    void (async () => {
      const [chosen, saved, active] = await Promise.all([
        readLanguage(),
        readAccount(),
        readShift(),
      ]);
      setLanguage(chosen);
      setAccount(saved);
      setShift(active);
      setReady(true);
      void refresh();
    })();
  }, [refresh]);

  const signedIn = account !== null;
  useEffect(() => {
    if (!signedIn) return;
    const app = AppState.addEventListener("change", state => {
      if (state === "active") void refresh();
    });
    const network = addNetworkStateListener(({ isInternetReachable }) => {
      if (isInternetReachable) void refresh();
    });
    return () => {
      app.remove();
      network.remove();
    };
  }, [signedIn, refresh]);

  const visits = account ? savedVisits(ownerOf(account)) : [];
  const unsent = visits.some(visit => visit.state !== "sent");
  const waiting = visits.some(visit => visit.state === "pending");
  useEffect(() => {
    if (!waiting || status === "signed-out") return;
    const timer = setInterval(() => void refresh(), RETRY_EVERY);
    return () => clearInterval(timer);
  }, [waiting, status, refresh]);

  const open = useCallback((next: Screen) => {
    setJustSaved(false);
    setScreen(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const goBack = useCallback(() => {
    const leave = () => open({ name: "home" });
    if (screen.name !== "visit" || !screen.changed) return leave();
    const text = translator(language);
    Alert.alert(text("leave"), text("leaveText"), [
      { text: text("stay"), style: "cancel" },
      { text: text("leaveYes"), style: "destructive", onPress: leave },
    ]);
  }, [language, open, screen]);
  useEffect(() => {
    if (screen.name === "home") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack();
      return true;
    });
    return () => back.remove();
  }, [goBack, screen.name]);

  if (!ready) return null;

  const chooseLanguage = () => {
    const next = language === "ar" ? "en" : "ar";
    setLanguage(next);
    void saveLanguage(next);
  };
  /** Stops tracking and removes the customer list; unsent visits stay for their owner. */
  const forget = async (previous: Account) => {
    await endShift(previous);
    setShift(null);
    // Best effort: with a connection the server hears that the shift ended.
    await Promise.race([
      sync(),
      new Promise(done => setTimeout(done, SIGN_OUT_WAIT)),
    ]);
    clearOfflineCopies();
    await clearAccount();
  };
  const signedInAs = async (next: Account) => {
    if (account && ownerOf(account) !== ownerOf(next)) await forget(account);
    await writeAccount(next);
    setAccount(next);
    open({ name: "home" });
    void refresh();
  };
  const signOut = () =>
    account &&
    Alert.alert(t("signOut"), unsent ? t("signOutUnsent") : t("signOutPlain"), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("signOut"),
        style: "destructive",
        onPress: async () => {
          await forget(account);
          setAccount(null);
          setStatus("done");
          open({ name: "home" });
        },
      },
    ]);
  const saveVisit = (id: string | undefined, visit: VisitPayload) => {
    if (!account) return;
    enqueue(ownerOf(account), "visit", id ?? randomUUID(), visit);
    open({ name: "home" });
    setJustSaved(true);
    void refresh();
  };
  const correct = ({ id, visit }: SavedVisit) => {
    const { accountId, accountName, plannedVisitId } = visit;
    open({
      name: "visit",
      id,
      target: { accountId, accountName, plannedVisitId },
      form: startForm(accountName, visit),
      changed: false,
    });
  };
  const start = async () => {
    if (!account) return;
    try {
      const started = await beginShift(account);
      if (started) setShift(started);
      else Alert.alert(t("startShift"), t("permission"));
    } catch (error) {
      Alert.alert(
        t("failed"),
        error instanceof ApiError && error.status === 0
          ? t("noConnection")
          : (error as Error).message
      );
    }
  };
  const end = async () => {
    if (!account) return;
    await endShift(account);
    setShift(null);
    void refresh();
  };

  const saved = account && readOfflineCopy(ownerOf(account));
  const body = () => {
    if (!account) return <SignIn previous={null} onSignedIn={signedInAs} />;
    if (screen.name === "sign-in")
      return (
        <SignIn previous={account} onSignedIn={signedInAs} onCancel={goBack} />
      );
    if (!fieldRoles.includes(account.user.role))
      return <Notice tone="warning" text={t("notField")} />;
    if (!account.features.includes("visits"))
      return <Notice tone="warning" text={t("closed")} />;
    if (screen.name === "choose")
      return (
        <ChooseCustomer
          customers={saved?.copy.accounts ?? []}
          onBack={goBack}
          onChoose={customer =>
            open({
              name: "visit",
              target: { accountId: customer.id, accountName: customer.name },
              form: startForm(customer.name),
              changed: false,
            })
          }
        />
      );
    if (screen.name === "visit")
      return (
        <RecordVisit
          account={account}
          target={screen.target}
          form={screen.form}
          products={saved?.copy.products ?? []}
          bag={
            account.features.includes("samples")
              ? (saved?.copy.samples ?? null)
              : null
          }
          // Samples the saved copy does not know about yet.
          unsent={visits
            .filter(
              item =>
                item.id !== screen.id &&
                (!item.sentAt || item.sentAt > (saved?.updatedAt ?? ""))
            )
            .map(item => item.visit)}
          onChange={form => setScreen({ ...screen, form, changed: true })}
          onSave={visit => saveVisit(screen.id, visit)}
          onBack={goBack}
        />
      );
    return (
      <>
        {justSaved && waiting && (
          <Notice
            tone="success"
            text={`${t("savedTitle")}. ${t("savedText")}`}
          />
        )}
        <Home
          account={account}
          copy={saved?.copy ?? null}
          updatedAt={saved?.updatedAt ?? null}
          visits={visits}
          status={status}
          shift={shift}
          onChoose={() => open({ name: "choose" })}
          onRecord={target =>
            open({
              name: "visit",
              target,
              form: startForm(target.accountName),
              changed: false,
            })
          }
          onCorrect={correct}
          onRetry={id => {
            retry(id);
            void refresh();
          }}
          onSend={() => void refresh()}
          onSignIn={() => open({ name: "sign-in" })}
          onStartShift={start}
          onEndShift={end}
        />
      </>
    );
  };

  return (
    <LanguageContext.Provider value={language}>
      <SafeAreaProvider>
        <SafeAreaView
          style={{
            flex: 1,
            backgroundColor: colors.background,
            direction: language === "ar" ? "rtl" : "ltr",
          }}
        >
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            <ScrollView
              ref={scroll}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 16, gap: 16 }}
            >
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
              >
                <View style={{ flex: 1 }}>
                  <Text bold size={20}>
                    {t("appName")}
                  </Text>
                  {account && (
                    <Text size={13} tone="muted">
                      {account.user.name ?? account.user.email}
                    </Text>
                  )}
                </View>
                <Button
                  kind="plain"
                  title={t("switchLanguage")}
                  onPress={chooseLanguage}
                />
                {account && screen.name === "home" && (
                  <Button kind="plain" title={t("signOut")} onPress={signOut} />
                )}
              </View>
              {body()}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </LanguageContext.Provider>
  );
}
