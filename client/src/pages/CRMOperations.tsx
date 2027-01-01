import { PageHeader } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const writeRoles = ["admin", "manager"];
const readRoles = ["admin", "manager", "rep", "exec"];

export function VisitCapturePage() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const accounts = trpc.crm.accounts.list.useQuery(undefined, {
    enabled: !!user && readRoles.includes(user.role),
  });
  const [accountId, setAccountId] = useState("");
  const [objective, setObjective] = useState("");
  const [products, setProducts] = useState("");
  const [nextSteps, setNextSteps] = useState("");
  const create = trpc.compliance.visits.create.useMutation({
    onSuccess: async () => {
      setObjective("");
      setProducts("");
      setNextSteps("");
      await utils.compliance.visits.list.invalidate();
      toast.success("Immutable visit evidence recorded.");
    },
    onError: e => toast.error(e.message),
  });
  if (!user || !["admin", "manager", "rep"].includes(user.role))
    return <AccessDenied />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const account = accounts.data?.find(a => a.id === accountId);
    if (!account) {
      toast.error("Select a tenant account first.");
      return;
    }
    create.mutate({
      accountId,
      accountName: account.name,
      objective,
      productsDiscussed: products
        .split(",")
        .map(p => p.trim())
        .filter(Boolean),
      nextSteps: nextSteps || undefined,
      occurredAt: new Date(),
    });
  };
  return (
    <section className="space-y-6">
      <PageHeader
        title="Log a completed visit"
        description="Entries are create-only. Corrections are recorded as superseding evidence rather than edits."
      />
      <Card>
        <CardContent className="p-5">
          <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
            <label className="text-sm font-medium">
              Account
              <select
                required
                value={accountId}
                onChange={e => setAccountId(e.target.value)}
                className="mt-2 w-full"
              >
                <option value="">Select account</option>
                {accounts.data?.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium">
              Products discussed
              <Input
                required
                className="mt-2"
                value={products}
                onChange={e => setProducts(e.target.value)}
                placeholder="Product A, Product B"
              />
            </label>
            <label className="text-sm font-medium md:col-span-2">
              Objective
              <textarea
                required
                value={objective}
                onChange={e => setObjective(e.target.value)}
                className="mt-2 min-h-24 w-full rounded-md border p-3 text-sm font-normal"
                placeholder="Visit objective and key discussion points"
              />
            </label>
            <label className="text-sm font-medium md:col-span-2">
              Next steps
              <textarea
                value={nextSteps}
                onChange={e => setNextSteps(e.target.value)}
                className="mt-2 min-h-20 w-full rounded-md border p-3 text-sm font-normal"
                placeholder="Follow-up commitments"
              />
            </label>
            <div className="md:col-span-2 flex justify-end">
              <Button disabled={create.isPending}>
                {create.isPending ? "Recording…" : "Record immutable visit"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
