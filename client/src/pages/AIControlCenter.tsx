import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { BrainCircuit, LockKeyhole, Network, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const allowed = ["admin", "manager"];
const providers = ["manus", "openai", "anthropic", "gemini", "local"] as const;
type Provider = (typeof providers)[number];
const Select = ({
  value,
  onChange,
}: {
  value: Provider;
  onChange: (value: Provider) => void;
}) => (
  <select
    value={value}
    onChange={event => onChange(event.target.value as Provider)}
    className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
  >
    {providers.map(item => (
      <option key={item} value={item}>
        {item}
      </option>
    ))}
  </select>
);

export default function AIControlCenter() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const policy = trpc.ai.policy.get.useQuery(undefined, {
    enabled: !!user && allowed.includes(user.role),
  });
  const [sensitivity, setSensitivity] = useState<"standard" | "sensitive">(
    "standard"
  );
  const [provider, setProvider] = useState<Provider>("manus");
  const [model, setModel] = useState("gpt-5-mini");
  const [localModel, setLocalModel] = useState("");
  const [callProvider, setCallProvider] = useState<Provider>("manus");
  const [callModel, setCallModel] = useState("");
  const [nbaProvider, setNbaProvider] = useState<Provider>("manus");
  const [nbaModel, setNbaModel] = useState("");
  useEffect(() => {
    if (!policy.data) return;
    const routes = policy.data.taskRoutes as Record<
      string,
      { provider: Provider; model: string }
    >;
    setSensitivity(policy.data.dataSensitivity);
    setProvider(policy.data.defaultProvider);
    setModel(policy.data.defaultModel);
    setLocalModel(policy.data.localModel ?? "");
    setCallProvider(
      routes.call_assist?.provider ?? policy.data.defaultProvider
    );
    setCallModel(routes.call_assist?.model ?? "");
    setNbaProvider(
      routes.next_best_action?.provider ?? policy.data.defaultProvider
    );
    setNbaModel(routes.next_best_action?.model ?? "");
  }, [policy.data]);
  const update = trpc.ai.policy.update.useMutation({
    onSuccess: async () => {
      toast.success("AI routing policy saved with an audit event.");
      await utils.ai.policy.get.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  if (!user || !allowed.includes(user.role)) return <AccessDenied />;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (sensitivity === "sensitive" && !localModel && provider !== "local")
      return toast.error("Sensitive data requires a local model name.");
    update.mutate({
      dataSensitivity: sensitivity,
      defaultProvider: provider,
      defaultModel: model,
      localModel: localModel || undefined,
      taskRoutes: {
        ...(callModel
          ? { call_assist: { provider: callProvider, model: callModel } }
          : {}),
        ...(nbaModel
          ? { next_best_action: { provider: nbaProvider, model: nbaModel } }
          : {}),
      },
    });
  };
  return (
    <div className="space-y-6">
      <section className="rounded-3xl bg-[#10203d] p-6 text-white sm:p-8">
        <p className="text-xs font-bold uppercase tracking-[.15em] text-[#63e1ba]">
          AI governance layer
        </p>
        <h2 className="mt-2 text-3xl font-bold tracking-[-.04em]">
          Tenant model control center
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
          Select built-in, OpenAI, Claude, Gemini, or a private local route per
          tenant or task. Sensitive tenants are always constrained to the
          private local-model route.
        </p>
      </section>
      <div className="grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-2">
              <Network className="h-5 w-5 text-[#21836c]" />
              <h3 className="font-bold">Routing policy</h3>
            </div>
            <form onSubmit={submit} className="mt-5 space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="grid gap-2 text-sm font-semibold">
                  Data sensitivity
                  <select
                    value={sensitivity}
                    onChange={event =>
                      setSensitivity(
                        event.target.value as "standard" | "sensitive"
                      )
                    }
                    className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
                  >
                    <option value="standard">Standard</option>
                    <option value="sensitive">Highly sensitive</option>
                  </select>
                </label>
                <label className="grid gap-2 text-sm font-semibold">
                  Default provider
                  <Select value={provider} onChange={setProvider} />
                </label>
              </div>
              <label className="grid gap-2 text-sm font-semibold">
                Default model
                <Input
                  required
                  value={model}
                  onChange={event => setModel(event.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold">
                Private local model{" "}
                <span className="font-normal text-slate-500">
                  Required for sensitive data
                </span>
                <Input
                  value={localModel}
                  onChange={event => setLocalModel(event.target.value)}
                  placeholder="Qwen/Qwen2.5-7B-Instruct"
                />
              </label>
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Optional per-task overrides
                </p>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <label className="grid gap-2 text-sm font-semibold">
                    Call assistant
                    <Select value={callProvider} onChange={setCallProvider} />
                    <Input
                      value={callModel}
                      onChange={event => setCallModel(event.target.value)}
                      placeholder="Uses default when empty"
                    />
                  </label>
                  <label className="grid gap-2 text-sm font-semibold">
                    Next-best-action
                    <Select value={nbaProvider} onChange={setNbaProvider} />
                    <Input
                      value={nbaModel}
                      onChange={event => setNbaModel(event.target.value)}
                      placeholder="Uses default when empty"
                    />
                  </label>
                </div>
              </div>
              <Button
                disabled={update.isPending || policy.isLoading}
                className="bg-[#147d66] hover:bg-[#0f6956]"
              >
                Save routing policy
              </Button>
            </form>
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardContent className="p-6">
              <LockKeyhole className="h-5 w-5 text-[#b96b22]" />
              <h3 className="mt-3 font-bold">Fail-closed privacy</h3>
              <p className="mt-2 text-sm leading-6 text-slate-500">
                An unavailable private route blocks a sensitive request; the
                gateway never falls back from a sensitive tenant to a hosted
                provider.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <BrainCircuit className="h-5 w-5 text-[#5865cf]" />
              <h3 className="mt-3 font-bold">Reviewable assistance</h3>
              <p className="mt-2 text-sm leading-6 text-slate-500">
                Inputs and outputs are hashed into immutable invocation
                evidence. A rep must review a draft before the normal visit
                workflow can use its fields.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <ShieldCheck className="h-5 w-5 text-[#178066]" />
              <h3 className="mt-3 font-bold">Customer-key activation</h3>
              <p className="mt-2 text-sm leading-6 text-slate-500">
                Add only the customer-approved provider key in deployment
                secrets, then select that route in this tenant policy.
                Unconfigured providers remain unavailable.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
