import { PageHeader } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { BrainCircuit, LockKeyhole, ShieldCheck } from "lucide-react";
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
      <PageHeader
        title="Tenant model control center"
        description="Select built-in, OpenAI, Claude, Gemini, or a private local route per tenant or task. Sensitive tenants are always constrained to the private local-model route."
      />
      <div className="grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">Routing policy</h3>
            <form onSubmit={submit} className="mt-5 space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="grid gap-2 text-sm font-medium">
                  Data sensitivity
                  <select
                    value={sensitivity}
                    onChange={event =>
                      setSensitivity(
                        event.target.value as "standard" | "sensitive"
                      )
                    }
                  >
                    <option value="standard">Standard</option>
                    <option value="sensitive">Highly sensitive</option>
                  </select>
                </label>
                <label className="grid gap-2 text-sm font-medium">
                  Default provider
                  <Select value={provider} onChange={setProvider} />
                </label>
              </div>
              <label className="grid gap-2 text-sm font-medium">
                Default model
                <Input
                  required
                  value={model}
                  onChange={event => setModel(event.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm font-medium">
                Private local model{" "}
                <span className="font-normal text-muted-foreground">
                  Required for sensitive data
                </span>
                <Input
                  value={localModel}
                  onChange={event => setLocalModel(event.target.value)}
                  placeholder="Qwen/Qwen2.5-7B-Instruct"
                />
              </label>
              <div className="rounded-lg border border-border bg-muted p-4">
                <p className="text-xs font-medium text-muted-foreground">
                  Optional per-task overrides
                </p>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <label className="grid gap-2 text-sm font-medium">
                    Call assistant
                    <Select value={callProvider} onChange={setCallProvider} />
                    <Input
                      value={callModel}
                      onChange={event => setCallModel(event.target.value)}
                      placeholder="Uses default when empty"
                    />
                  </label>
                  <label className="grid gap-2 text-sm font-medium">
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
              <Button disabled={update.isPending || policy.isLoading}>
                Save routing policy
              </Button>
            </form>
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardContent className="p-5">
              <LockKeyhole className="h-[18px] w-[18px] text-muted-foreground" />
              <h3 className="mt-3 font-medium">Fail-closed privacy</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                An unavailable private route blocks a sensitive request; the
                gateway never falls back from a sensitive tenant to a hosted
                provider.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <BrainCircuit className="h-[18px] w-[18px] text-muted-foreground" />
              <h3 className="mt-3 font-medium">Reviewable assistance</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Inputs and outputs are hashed into immutable invocation
                evidence. A rep must review a draft before the normal visit
                workflow can use its fields.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <ShieldCheck className="h-[18px] w-[18px] text-primary" />
              <h3 className="mt-3 font-medium">Customer-key activation</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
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
