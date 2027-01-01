import { PageHeader } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const allowed = ["admin", "manager"];
const providers = {
  manus: "Built-in service",
  openai: "OpenAI",
  anthropic: "Claude (Anthropic)",
  gemini: "Gemini (Google)",
  local: "Private model on your own server",
} as const;
type Provider = keyof typeof providers;
const tasks = {
  visit_brief: "Talking points before a visit",
  note_check: "Compliance check of visit notes",
  data_question: "Questions about your data",
  call_assist: "Turning a free note into a visit record",
} as const;
type Task = keyof typeof tasks;
type Policy = RouterOutputs["ai"]["policy"]["get"];
type Route = { provider: Provider; model: string };

function ProviderSelect({
  value,
  onChange,
  setUp,
  empty,
}: {
  value: Provider | "";
  onChange: (value: Provider | "") => void;
  setUp: readonly Provider[];
  empty?: string;
}) {
  const { tr } = useLanguage();
  return (
    <select
      className={selectClass}
      value={value}
      onChange={event => onChange(event.target.value as Provider | "")}
    >
      {empty && <option value="">{tr(empty)}</option>}
      {(Object.keys(providers) as Provider[]).map(item => (
        <option key={item} value={item}>
          {tr(providers[item])}
          {setUp.includes(item) ? "" : ` (${tr("no key on the server")})`}
        </option>
      ))}
    </select>
  );
}

function PolicyForm({ policy }: { policy: Policy }) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = policy.taskRoutes as Partial<Record<string, Route>>;
  const [active, setActive] = useState(policy.status === "active");
  const [privateOnly, setPrivateOnly] = useState(
    policy.dataSensitivity === "sensitive"
  );
  const [provider, setProvider] = useState<Provider>(policy.defaultProvider);
  const [model, setModel] = useState(policy.defaultModel);
  const [localModel, setLocalModel] = useState(policy.localModel ?? "");
  const [routes, setRoutes] = useState(saved);
  const update = trpc.ai.policy.update.useMutation({
    onSuccess: async () => {
      toast.success(tr("AI settings saved."));
      await utils.ai.invalidate();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const change = (task: Task, next: Partial<Route> | null) =>
    setRoutes(current => {
      const { [task]: before, ...rest } = current;
      return next
        ? {
            ...rest,
            [task]: { provider, model: "", ...before, ...next },
          }
        : rest;
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    update.mutate({
      status: active ? "active" : "disabled",
      dataSensitivity: privateOnly ? "sensitive" : "standard",
      defaultProvider: provider,
      defaultModel: model,
      localModel: localModel.trim() || undefined,
      taskRoutes: routes as Record<string, Route>,
    });
  };
  const used: Provider = privateOnly ? "local" : provider;
  return (
    <form onSubmit={submit} className="grid gap-5">
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={active}
          onChange={event => setActive(event.target.checked)}
        />
        <span>
          <span className="font-medium">{tr("Use an AI provider")}</span>
          <span className="mt-1 block leading-6 text-muted-foreground">
            {tr(
              "When this is off, nothing is sent outside. The visit summary, the note check and questions about your data keep working from your own records."
            )}
          </span>
        </span>
      </label>
      {active && !policy.setUp.includes(used) && (
        <p className="text-sm text-warning">
          {tr(
            "The server has no key for this provider yet, so the AI buttons stay hidden. Ask whoever runs the server to add it."
          )}
        </p>
      )}
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={privateOnly}
          onChange={event => setPrivateOnly(event.target.checked)}
        />
        <span>
          <span className="font-medium">
            {tr("Use only a private model on our own server")}
          </span>
          <span className="mt-1 block leading-6 text-muted-foreground">
            {tr(
              "Every request goes to that model. If it does not answer, nothing is sent anywhere else."
            )}
          </span>
        </span>
      </label>
      {privateOnly ? (
        <Field label="Private local model">
          <Input
            required
            minLength={2}
            dir="ltr"
            value={localModel}
            onChange={event => setLocalModel(event.target.value)}
            placeholder="Qwen/Qwen2.5-7B-Instruct"
          />
        </Field>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Default provider">
              <ProviderSelect
                value={provider}
                setUp={policy.setUp}
                onChange={value => value && setProvider(value)}
              />
            </Field>
            <Field label="Model name">
              <Input
                required
                minLength={2}
                dir="ltr"
                value={model}
                onChange={event => setModel(event.target.value)}
              />
            </Field>
          </div>
          <details className="rounded-lg border p-4" open={false}>
            <summary className="cursor-pointer text-sm font-medium">
              {tr("A different provider for some tasks")}
            </summary>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {(Object.keys(tasks) as Task[]).map(task => (
                <div key={task} className="grid content-start gap-2">
                  <Field label={tasks[task]}>
                    <ProviderSelect
                      empty="Same as above"
                      value={routes[task]?.provider ?? ""}
                      setUp={policy.setUp}
                      onChange={value =>
                        change(task, value ? { provider: value } : null)
                      }
                    />
                  </Field>
                  {routes[task] && (
                    <Input
                      required
                      minLength={2}
                      dir="ltr"
                      aria-label={tr("Model name")}
                      placeholder={tr("Model name")}
                      value={routes[task].model}
                      onChange={event =>
                        change(task, { model: event.target.value })
                      }
                    />
                  )}
                </div>
              ))}
            </div>
          </details>
        </>
      )}
      <Button className="justify-self-start" disabled={update.isPending}>
        {tr("Save")}
      </Button>
    </form>
  );
}

const facts = [
  {
    title: "What is sent",
    text: "Only the words a task needs: a visit note, the last visits of one customer, or a question. Names of that customer, the contacts there and your employees, emails and long numbers are taken out first. Amounts of money are not sent.",
  },
  {
    title: "What may slip through",
    text: "Anyone else named in a note or a question, such as another customer, a relative or a person who is not registered. A dictated recording is sent as it is.",
  },
  {
    title: "Patients",
    text: "A note that seems to have a patient's name or numbers is not sent to an outside provider.",
  },
  {
    title: "The law",
    text: "Most providers are outside Egypt. Law 151 of 2020 on personal data sets conditions for sending personal data abroad, and may require a licence. Ask your legal adviser before you turn this on.",
  },
];

export default function AIControlCenter() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const policy = trpc.ai.policy.get.useQuery(undefined, {
    enabled: !!user && allowed.includes(user.role),
  });
  if (!user || !allowed.includes(user.role)) return <AccessDenied />;
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("AI provider")}
        description={tr(
          "Choose whether your company uses an outside AI provider, and which one."
        )}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1.1fr_.9fr]">
        <Card>
          <CardContent className="p-5">
            {policy.data ? (
              <PolicyForm
                key={String(policy.data.updatedAt)}
                policy={policy.data}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {tr(policy.error?.message ?? "Loading…")}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="grid gap-4 p-5">
            {facts.map(fact => (
              <div key={fact.title}>
                <h2 className="text-sm font-medium">{tr(fact.title)}</h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {tr(fact.text)}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
