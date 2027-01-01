import { useEffect, useState, type ReactNode } from "react";
import { Alert, View } from "react-native";
import {
  findNoteProblems,
  noteProblems,
  type NoteFinding,
} from "../../../shared/noteCheck";
import {
  aiStatus,
  askNoteCheck,
  visitBrief,
  writeBrief,
  type VisitBrief,
  type WrittenBrief,
} from "../api";
import { formatWhen, useLanguage } from "../i18n";
import type { Account } from "../session";
import { Button, Card, Heading, Notice, Text } from "../ui";

/** Without a connection there is no AI, so its buttons stay hidden. */
export function useAiStatus(account: Account) {
  const [status, setStatus] = useState({ brief: false, noteCheck: false });
  useEffect(() => {
    let current = true;
    if (account.features.includes("ai"))
      aiStatus(account).then(
        answer => current && setStatus(answer),
        () => undefined
      );
    return () => {
      current = false;
    };
  }, [account]);
  return status;
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={{ gap: 2 }}>
    <Text size={13} tone="muted">
      {title}
    </Text>
    {children}
  </View>
);

/** What to know before walking in, from the company's own records. */
export function Brief({
  account,
  accountId,
  canWrite,
}: {
  account: Account;
  accountId: string;
  canWrite: boolean;
}) {
  const { t, language } = useLanguage();
  const [brief, setBrief] = useState<VisitBrief | null>(null);
  const [failed, setFailed] = useState(false);
  const [written, setWritten] = useState<WrittenBrief | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    visitBrief(account, accountId).then(
      answer => current && setBrief(answer),
      () => current && setFailed(true)
    );
    return () => {
      current = false;
    };
  }, [account, accountId]);
  if (failed)
    return (
      <Card>
        <Text tone="muted">{t("briefOffline")}</Text>
      </Card>
    );
  if (!brief) return null;
  const money = (rows: Array<{ amount: string; currency: string }>) =>
    rows.map(row => `${row.amount} ${row.currency}`).join(" + ");
  const reminder = (item: VisitBrief["reminders"][number]) => {
    switch (item.code) {
      case "first_visit":
        return t("briefFirst");
      case "next_step":
        return t("briefNext", { text: item.text });
      case "long_gap":
        return t("briefGap", { days: String(item.days) });
      case "stopped_buying":
        return t("briefStopped", { days: String(item.days) });
      case "overdue":
        return t("briefLate", { money: money(item.amounts) });
    }
  };
  const list = (title: string, lines: string[]) =>
    !!lines.length && (
      <Part title={title}>
        {lines.map((line, index) => (
          <Text key={index}>{line}</Text>
        ))}
      </Part>
    );
  const counted = (rows: Array<{ product: string; quantity: number }>) =>
    rows.map(row => `${row.product} × ${row.quantity}`);
  const write = async () => {
    setBusy(true);
    try {
      setWritten(await writeBrief(account, { accountId, language }));
    } catch (error) {
      Alert.alert(t("failed"), (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <Heading>{t("briefTitle")}</Heading>
      {brief.reminders.map(item => (
        <Text key={item.code}>{reminder(item)}</Text>
      ))}
      {list(
        t("briefPlanned"),
        brief.planned?.objective ? [brief.planned.objective] : []
      )}
      {list(
        t("briefPeople"),
        brief.contacts.map(row =>
          [row.name, row.title].filter(Boolean).join(" · ")
        )
      )}
      {list(t("briefSamples"), counted(brief.samples))}
      {list(t("briefBought"), counted(brief.sales?.bought ?? []))}
      {list(
        t("briefOwed"),
        brief.sales?.owed.length ? [money(brief.sales.owed)] : []
      )}
      {!!brief.visits.length && (
        <Part title={t("briefVisits")}>
          {brief.visits.map((visit, index) => (
            <View key={index} style={{ marginBottom: 6 }}>
              <Text size={13} tone="muted">
                {[formatWhen(language, visit.at), visit.rep]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <Text>{visit.objective}</Text>
            </View>
          ))}
        </Part>
      )}
      {written && (
        <>
          <Text>{written.summary}</Text>
          {list(t("briefPoints"), written.talkingPoints)}
          {list(t("briefQuestions"), written.questions)}
          <Text size={13} tone="muted">
            {t("briefWritten")}
          </Text>
        </>
      )}
      {canWrite && !written && (
        <Button
          kind="outline"
          title={t("briefWrite")}
          onPress={() => void write()}
          busy={busy}
        />
      )}
    </Card>
  );
}

/** Works without a connection. It points at words and never stops the visit from being saved. */
export function NoteCheck({
  account,
  accountId,
  note,
  canAsk,
}: {
  account: Account;
  accountId: string;
  note: string;
  canAsk: boolean;
}) {
  const { t, language } = useLanguage();
  const [answer, setAnswer] = useState<{
    note: string;
    findings: Array<NoteFinding & { why: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    setBusy(true);
    try {
      setAnswer({
        note,
        findings: await askNoteCheck(account, { note, accountId }),
      });
    } catch (error) {
      Alert.alert(t("failed"), (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // An answer about an older wording would mislead.
  const asked = answer?.note === note ? answer.findings : null;
  const remarks: Array<NoteFinding & { why?: string }> = [
    ...findNoteProblems(note),
    ...(asked ?? []),
  ];
  return (
    <>
      {!!remarks.length && (
        <Text size={13} tone="muted">
          {t("checkTitle")}
        </Text>
      )}
      {remarks.map(({ code, written, why }, index) => {
        const { title, titleAr, advice, adviceAr } = noteProblems[code];
        return (
          <Notice
            key={index}
            tone="warning"
            text={[
              language === "ar" ? titleAr : title,
              written && `“${written}”`,
              why ?? (language === "ar" ? adviceAr : advice),
            ]
              .filter(Boolean)
              .join("\n")}
          />
        );
      })}
      {asked && !asked.length && (
        <Text size={13} tone="muted">
          {t("checkClean")}
        </Text>
      )}
      {canAsk && (
        <Button
          kind="outline"
          title={t("checkAi")}
          onPress={() => void ask()}
          busy={busy}
          disabled={note.trim().length < 10}
        />
      )}
    </>
  );
}
