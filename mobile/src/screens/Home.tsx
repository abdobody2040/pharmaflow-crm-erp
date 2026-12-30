import { useEffect, useState } from "react";
import { View } from "react-native";
import { nextBestActions, type NextBestAction, type OfflineCopy } from "../api";
import { formatWhen, useLanguage } from "../i18n";
import { launchNavigation } from "../navigation";
import type { SavedVisit } from "../offline";
import type { SyncResult } from "../queue";
import type { Account, Shift } from "../session";
import {
  Badge,
  Button,
  Card,
  Heading,
  Notice,
  Row,
  Text,
  type Tone,
} from "../ui";
import type { VisitTarget } from "./RecordVisit";

const stateTone: Record<SavedVisit["state"], Tone> = {
  pending: "warning",
  refused: "danger",
  sent: "success",
};

export function Home({
  account,
  copy,
  updatedAt,
  visits,
  status,
  shift,
  onChoose,
  onRecord,
  onCorrect,
  onRetry,
  onSend,
  onSignIn,
  onStartShift,
  onEndShift,
}: {
  account: Account;
  copy: OfflineCopy | null;
  updatedAt: string | null;
  visits: SavedVisit[];
  status: SyncResult | "sending";
  shift: Shift | null;
  onChoose: () => void;
  onRecord: (target: VisitTarget) => void;
  onCorrect: (visit: SavedVisit) => void;
  onRetry: (id: string) => void;
  onSend: () => void;
  onSignIn: () => void;
  onStartShift: () => Promise<void>;
  onEndShift: () => Promise<void>;
}) {
  const { language, t } = useLanguage();
  const waiting = visits.filter(visit => visit.state === "pending").length;
  const waitingText =
    waiting === 1 ? t("waitingOne") : t("waitingMany", { n: waiting });
  const recorded = new Set(visits.map(item => item.visit.plannedVisitId));
  // Someone may record a planned visit here before the server has confirmed it.
  const plan = (copy?.plan ?? []).filter(
    visit => !recorded.has(visit.plannedVisitId)
  );
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const startOfTomorrow = new Date().setHours(24, 0, 0, 0);
  const at = (visit: { plannedStartAt: string }) =>
    new Date(visit.plannedStartAt).getTime();
  const groups = [
    [
      "today",
      plan.filter(v => at(v) >= startOfToday && at(v) < startOfTomorrow),
    ],
    ["late", plan.filter(v => at(v) < startOfToday)],
    ["next", plan.filter(v => at(v) >= startOfTomorrow)],
  ] as const;

  return (
    <>
      {status === "signed-out" ? (
        <Notice tone="warning" text={t("sessionEnded")}>
          <Button kind="outline" title={t("signIn")} onPress={onSignIn} />
        </Notice>
      ) : status === "sending" ? (
        <Notice tone="neutral" text={t("sending")} />
      ) : status === "offline" || waiting ? (
        <Notice
          tone="warning"
          text={[status === "offline" && t("offline"), waiting && waitingText]
            .filter(Boolean)
            .join("\n")}
        >
          <Button kind="outline" title={t("sendNow")} onPress={onSend} />
        </Notice>
      ) : (
        <Notice tone="success" text={t("allSent")} />
      )}

      <Button title={t("recordVisit")} onPress={onChoose} />

      <Card>
        <Heading>{t("plan")}</Heading>
        {groups.map(
          ([group, items]) =>
            !!items.length && (
              <View key={group} style={{ gap: 8 }}>
                <Text size={13} tone={group === "late" ? "warning" : "muted"}>
                  {t(group)}
                </Text>
                {items.map(visit => (
                  <Row
                    key={visit.plannedVisitId}
                    title={visit.accountName}
                    detail={[
                      formatWhen(language, new Date(visit.plannedStartAt)),
                      visit.objective,
                    ]
                      .filter(Boolean)
                      .join("\n")}
                    onPress={() =>
                      onRecord({
                        accountId: visit.accountId,
                        accountName: visit.accountName,
                        plannedVisitId: visit.plannedVisitId,
                      })
                    }
                  />
                ))}
              </View>
            )
        )}
        {!plan.length && (
          <Text tone="muted">{copy ? t("noPlan") : t("noCopy")}</Text>
        )}
        {updatedAt && (
          <Text size={13} tone="muted">
            {t("updated", { when: formatWhen(language, new Date(updatedAt)) })}
          </Text>
        )}
      </Card>

      <Card>
        <Heading>{t("myVisits")}</Heading>
        {visits.map(item => (
          <View key={item.id} style={{ gap: 8 }}>
            <Row
              title={item.visit.accountName}
              detail={formatWhen(language, new Date(item.visit.occurredAt))}
              badge={
                <Badge text={t(item.state)} tone={stateTone[item.state]} />
              }
            />
            {item.state === "refused" && (
              <>
                <Text size={13} tone="danger">
                  {t("refusedReason", { reason: item.reason ?? "" })}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button
                    kind="outline"
                    title={t("fix")}
                    onPress={() => onCorrect(item)}
                  />
                  <Button
                    kind="outline"
                    title={t("tryAgain")}
                    onPress={() => onRetry(item.id)}
                  />
                </View>
              </>
            )}
          </View>
        ))}
        {!visits.length && <Text tone="muted">{t("noVisits")}</Text>}
      </Card>

      {account.features.includes("tracking") && (
        <ShiftCard shift={shift} onStart={onStartShift} onEnd={onEndShift} />
      )}
      {account.features.includes("ai") && <Suggestions account={account} />}
    </>
  );
}

function ShiftCard({
  shift,
  onStart,
  onEnd,
}: {
  shift: Shift | null;
  onStart: () => Promise<void>;
  onEnd: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    await work().finally(() => setBusy(false));
    setReading(false);
  };
  const stop = shift?.plannedStops[0];
  return (
    <Card>
      <Heading>{t("shift")}</Heading>
      {shift ? (
        <>
          <Text tone="muted">{t("shiftOn")}</Text>
          {stop && (
            <>
              <Row title={stop.accountName} detail={t("nextStop")} />
              <Button
                kind="outline"
                title={t("navigate")}
                onPress={() => void launchNavigation(stop)}
              />
            </>
          )}
          <Button
            kind="danger"
            title={t("endShift")}
            busy={busy}
            onPress={() => void run(onEnd)}
          />
        </>
      ) : reading ? (
        <>
          <Text>{t("disclosure")}</Text>
          <Button
            title={t("agree")}
            busy={busy}
            onPress={() => void run(onStart)}
          />
          <Button
            kind="plain"
            title={t("cancel")}
            onPress={() => setReading(false)}
          />
        </>
      ) : (
        <>
          <Text tone="muted">{t("shiftOff")}</Text>
          <Button
            kind="outline"
            title={t("startShift")}
            onPress={() => setReading(true)}
          />
        </>
      )}
    </Card>
  );
}

function Suggestions({ account }: { account: Account }) {
  const { t } = useLanguage();
  const [actions, setActions] = useState<NextBestAction[]>([]);
  useEffect(() => {
    let current = true;
    nextBestActions(account).then(
      items => current && setActions(items),
      () => undefined
    );
    return () => {
      current = false;
    };
  }, [account]);
  if (!actions.length) return null;
  return (
    <Card>
      <Heading>{t("priorities")}</Heading>
      {actions.slice(0, 4).map(action => (
        <Row key={action.id} title={action.recommendation} />
      ))}
    </Card>
  );
}
