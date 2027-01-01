import { useEffect, useState } from "react";
import { Alert, View } from "react-native";
import {
  emptySampleForm,
  readSampleForm,
  sampleFormFrom,
  type SampleBag,
  type SampleForm,
  type SampleProblem,
  type UnsentSamples,
} from "../../../shared/samples";
import {
  approvedContent,
  recordPresentation,
  structureNote,
  type ApprovedContent,
} from "../api";
import { useLanguage } from "../i18n";
import type { Account } from "../session";
import { Button, Card, Chip, Field, Heading, Notice, Text } from "../ui";
import { Brief, NoteCheck, useAiStatus } from "./VisitHelp";
import {
  clock,
  dayBefore,
  dayOf,
  readVisitForm,
  splitProducts,
  toggleProduct,
  type VisitForm,
  type VisitPayload,
  type VisitProblem,
} from "../visit";
import { VisitSamples } from "./VisitSamples";

export type VisitTarget = {
  accountId: string;
  accountName: string;
  plannedVisitId?: string;
};

export type VisitDraft = VisitForm & { samples: SampleForm };

export function startForm(
  accountName: string,
  refused?: VisitPayload
): VisitDraft {
  const at = refused ? new Date(refused.occurredAt) : new Date();
  return {
    objective: refused?.objective ?? "",
    products: refused?.productsDiscussed.join(", ") ?? "",
    nextSteps: refused?.nextSteps ?? "",
    day: dayOf(at),
    time: clock(at),
    samples: refused?.samples
      ? sampleFormFrom(refused.samples, refused.receipt)
      : emptySampleForm(accountName),
  };
}

export function RecordVisit({
  account,
  target,
  form,
  products,
  bag,
  unsent,
  onChange,
  onSave,
  onBack,
}: {
  account: Account;
  target: VisitTarget;
  form: VisitDraft;
  products: string[];
  bag: SampleBag | null;
  unsent: UnsentSamples[];
  onChange: (form: VisitDraft) => void;
  onSave: (visit: VisitPayload) => void;
  onBack: () => void;
}) {
  const { language, t } = useLanguage();
  const [problem, setProblem] = useState<{
    key: VisitProblem | SampleProblem;
    productName?: string;
  } | null>(null);
  const set = (change: Partial<VisitDraft>) => {
    setProblem(null);
    onChange({ ...form, ...change });
  };
  const save = () => {
    const now = new Date();
    const result = readVisitForm(form, target, now);
    if ("problem" in result) return setProblem({ key: result.problem });
    const handover = bag
      ? readSampleForm(form.samples, {
          bag,
          unsent,
          accountId: target.accountId,
          day: form.day,
          language,
          now,
        })
      : {};
    if ("problem" in handover)
      return setProblem({
        key: handover.problem,
        productName: handover.productName,
      });
    onSave({ ...result.visit, ...handover });
  };
  const today = dayOf(new Date());
  const yesterday = dayBefore(new Date());
  const chosen = splitProducts(form.products);
  const ai = useAiStatus(account);

  return (
    <>
      {account.features.includes("visitBrief") && (
        <Brief
          account={account}
          accountId={target.accountId}
          canWrite={ai.brief}
        />
      )}
      <Card>
        <Heading>{target.accountName}</Heading>
        <Field
          label={t("objective")}
          value={form.objective}
          onChangeText={objective => set({ objective })}
          multiline
          maxLength={5000}
        />
        <Field
          label={t("products")}
          hint={t("productsHint")}
          value={form.products}
          onChangeText={text => set({ products: text })}
        />
        {!!products.length && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {products.slice(0, 30).map(name => (
              <Chip
                key={name}
                title={name}
                selected={chosen.includes(name)}
                onPress={() =>
                  set({ products: toggleProduct(form.products, name) })
                }
              />
            ))}
          </View>
        )}
        <Field
          label={t("nextSteps")}
          value={form.nextSteps}
          onChangeText={nextSteps => set({ nextSteps })}
          multiline
          maxLength={5000}
        />
        <Text bold>{t("when")}</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {[...new Set([today, yesterday, form.day])].map(day => (
            <Chip
              key={day}
              title={
                day === today
                  ? t("today")
                  : day === yesterday
                    ? t("yesterday")
                    : day
              }
              selected={form.day === day}
              onPress={() => set({ day })}
            />
          ))}
        </View>
        <Field
          label={t("time")}
          value={form.time}
          onChangeText={time => set({ time })}
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          style={{ direction: "ltr" }}
        />
        {account.features.includes("noteCheck") && (
          <NoteCheck
            account={account}
            accountId={target.accountId}
            note={[form.objective, form.nextSteps].filter(Boolean).join("\n")}
            canAsk={ai.noteCheck}
          />
        )}
      </Card>
      {bag && (
        <VisitSamples
          bag={bag}
          unsent={unsent}
          accountId={target.accountId}
          day={form.day}
          form={form.samples}
          onChange={samples => set({ samples })}
        />
      )}
      {problem && (
        <Notice
          tone="danger"
          text={[t(problem.key), problem.productName].filter(Boolean).join(" ")}
        />
      )}
      <Button title={t("save")} onPress={save} />
      <Button kind="plain" title={t("back")} onPress={onBack} />
      {account.features.includes("ai") && (
        <NoteAssistant account={account} target={target} onFill={set} />
      )}
      {account.features.includes("marketing") && (
        <Content account={account} target={target} />
      )}
    </>
  );
}

/** The assistant only fills in the form; the representative still reviews and saves it. */
function NoteAssistant({
  account,
  target,
  onFill,
}: {
  account: Account;
  target: VisitTarget;
  onFill: (change: Partial<VisitForm>) => void;
}) {
  const { t } = useLanguage();
  const [note, setNote] = useState("");
  const [samples, setSamples] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fill = async () => {
    setBusy(true);
    try {
      const draft = await structureNote(account, {
        note,
        accountId: target.accountId,
      });
      onFill({
        objective: draft.objective,
        products: draft.productsDiscussed.join(", "),
        nextSteps: draft.nextSteps,
      });
      setSamples(draft.samplesGiven);
    } catch (error) {
      Alert.alert(t("failed"), (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <Heading>{t("aiTitle")}</Heading>
      <Field
        label={t("aiHint")}
        value={note}
        onChangeText={setNote}
        multiline
      />
      <Button
        kind="outline"
        title={t("aiFill")}
        onPress={fill}
        busy={busy}
        disabled={note.trim().length < 10}
      />
      {!!samples.length && (
        <Notice
          tone="warning"
          text={t("aiSamples", { names: samples.join(", ") })}
        />
      )}
    </Card>
  );
}

function Content({
  account,
  target,
}: {
  account: Account;
  target: VisitTarget;
}) {
  const { t } = useLanguage();
  const [content, setContent] = useState<ApprovedContent[]>([]);
  const [shown, setShown] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let current = true;
    approvedContent(account).then(
      items => current && setContent(items),
      // Without a connection there is nothing to show, and the visit does not need it.
      () => undefined
    );
    return () => {
      current = false;
    };
  }, [account]);
  if (!content.length) return null;
  const present = async (contentId: string) => {
    setBusy(contentId);
    try {
      await recordPresentation(account, {
        contentId,
        accountId: target.accountId,
        plannedVisitId: target.plannedVisitId,
      });
      setShown(ids => [...ids, contentId]);
    } catch (error) {
      Alert.alert(t("failed"), (error as Error).message);
    } finally {
      setBusy("");
    }
  };
  return (
    <Card>
      <Heading>{t("content")}</Heading>
      {content.map(item => (
        <View key={item.id} style={{ gap: 8 }}>
          <Text bold>
            {item.title} · {item.version}
          </Text>
          <Text size={13} tone="muted">
            {item.description ?? item.body ?? item.contentType}
          </Text>
          <Button
            kind="outline"
            title={shown.includes(item.id) ? t("presented") : t("present")}
            busy={busy === item.id}
            disabled={shown.includes(item.id)}
            onPress={() => void present(item.id)}
          />
        </View>
      ))}
    </Card>
  );
}
