import { PageHeader } from "@/components/Page";
import { formatDate, formatNumber } from "@/lib/locale";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { CirclePlus } from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const managerRoles = ["admin", "manager"];
const crmRoles = ["admin", "manager", "rep", "exec"];
export function PlansPage() {
  const { user } = useAuth();
  const plans = trpc.crm.plans.list.useQuery(undefined, {
    enabled: !!user && crmRoles.includes(user.role),
  });
  const territories = trpc.crm.territories.list.useQuery(undefined, {
    enabled: !!user && crmRoles.includes(user.role),
  });
  if (!user || !crmRoles.includes(user.role)) return <AccessDenied />;
  return (
    <section className="space-y-6">
      <PageHeader
        title="Territories & cycle plans"
        description="Coordinate territory ownership and planned calls without changing immutable visit evidence."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">Territories</h3>
            <div className="mt-5 space-y-3">
              {territories.data?.length ? (
                territories.data.map(t => (
                  <div key={t.id} className="rounded-lg bg-muted p-3">
                    <p className="font-medium">{t.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.code} · {t.region ?? "No region"}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  No territories defined.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">Cycle plans</h3>
            <div className="mt-5 space-y-3">
              {plans.data?.length ? (
                plans.data.map(p => (
                  <div key={p.id} className="rounded-lg bg-muted p-3">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-xs capitalize text-muted-foreground">
                      {p.status} · {formatDate(p.startDate)} –{" "}
                      {formatDate(p.endDate)}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  No cycle plans defined.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
export function OpportunitiesPage() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState("");
  const opportunities = trpc.crm.opportunities.list.useQuery(undefined, {
    enabled: !!user && crmRoles.includes(user.role),
  });
  const create = trpc.crm.opportunities.create.useMutation({
    onSuccess: async () => {
      setExpanded(false);
      setName("");
      await utils.crm.opportunities.list.invalidate();
      toast.success("Opportunity created.");
    },
  });
  const move = trpc.crm.opportunities.moveStage.useMutation({
    onSuccess: () => utils.crm.opportunities.list.invalidate(),
  });
  if (!user || !crmRoles.includes(user.role)) return <AccessDenied />;
  const stages = [
    "qualification",
    "discovery",
    "proposal",
    "negotiation",
    "won",
    "lost",
  ] as const;
  return (
    <section className="space-y-6">
      <PageHeader
        title="Opportunity pipeline"
        description="A role-gated Kanban pipeline for non-pharma B2B deals, always scoped to the active tenant."
        actions={
          managerRoles.includes(user.role) ? (
            <Button onClick={() => setExpanded(!expanded)}>
              <CirclePlus className="h-4 w-4" />
              New opportunity
            </Button>
          ) : undefined
        }
      />
      {expanded && (
        <Card>
          <CardContent className="p-5">
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                create.mutate({ name, value: "0.00", probability: 10 });
              }}
              className="flex gap-3"
            >
              <Input
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Opportunity name"
              />
              <Button>Create</Button>
            </form>
          </CardContent>
        </Card>
      )}
      <div className="flex gap-4 overflow-x-auto pb-3">
        {stages.map(stage => (
          <div
            key={stage}
            className="w-[260px] shrink-0 rounded-lg border border-border bg-muted p-3"
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-medium text-muted-foreground">
                {stage}
              </p>
              <Badge variant="outline">
                {opportunities.data?.filter(o => o.stage === stage).length ?? 0}
              </Badge>
            </div>
            <div className="space-y-3">
              {opportunities.data
                ?.filter(o => o.stage === stage)
                .map(o => (
                  <Card key={o.id} className="border-border bg-card">
                    <CardContent className="p-3">
                      <p className="text-sm font-medium">{o.name}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {formatNumber(o.value)} · {o.probability}%
                      </p>
                      {managerRoles.includes(user.role) && (
                        <select
                          aria-label={`Move ${o.name}`}
                          value={o.stage}
                          onChange={e =>
                            move.mutate({
                              id: o.id,
                              stage: e.target.value as typeof stage,
                            })
                          }
                          className="mt-3 w-full"
                        >
                          <option value="qualification">Qualification</option>
                          <option value="discovery">Discovery</option>
                          <option value="proposal">Proposal</option>
                          <option value="negotiation">Negotiation</option>
                          <option value="won">Won</option>
                          <option value="lost">Lost</option>
                        </select>
                      )}
                    </CardContent>
                  </Card>
                ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
