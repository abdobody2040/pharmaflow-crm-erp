import { PageHeader } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { Plus } from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const writeRoles = ["admin", "manager"];
const readRoles = ["admin", "manager", "rep", "exec"];

export function ContactsPage() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const accounts = trpc.crm.accounts.list.useQuery(undefined, {
    enabled: !!user && readRoles.includes(user.role),
  });
  const contacts = trpc.crm.contacts.list.useQuery(undefined, {
    enabled: !!user && readRoles.includes(user.role),
  });
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const create = trpc.crm.contacts.create.useMutation({
    onSuccess: async () => {
      setOpen(false);
      setFirstName("");
      setLastName("");
      await utils.crm.contacts.list.invalidate();
      toast.success("Contact added to the tenant account.");
    },
    onError: e => toast.error(e.message),
  });
  if (!user || !readRoles.includes(user.role)) return <AccessDenied />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ accountId, firstName, lastName });
  };
  return (
    <section className="space-y-6">
      <PageHeader
        title="Contacts"
        description="People associated with each HCP, pharmacy, hospital, or B2B organization."
        actions={
          writeRoles.includes(user.role) && (
            <Button onClick={() => setOpen(!open)}>
              <Plus className="h-4 w-4" />
              Add contact
            </Button>
          )
        }
      />
      {open && (
        <Card>
          <CardContent className="p-5">
            <form onSubmit={submit} className="grid gap-3 sm:grid-cols-4">
              <select
                required
                value={accountId}
                onChange={e => setAccountId(e.target.value)}
              >
                <option value="">Select account</option>
                {accounts.data?.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <Input
                required
                value={firstName}
                onChange={e => setFirstName(e.target.value)}
                placeholder="First name"
              />
              <Input
                required
                value={lastName}
                onChange={e => setLastName(e.target.value)}
                placeholder="Last name"
              />
              <Button disabled={create.isPending}>Save contact</Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <table className="w-full text-start">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="p-4">Contact</th>
                <th className="p-4">Account</th>
                <th className="p-4">Channel</th>
                <th className="p-4">Status</th>
              </tr>
            </thead>
            <tbody>
              {contacts.data?.length ? (
                contacts.data.map(c => (
                  <tr key={c.id} className="border-t">
                    <td className="p-4 font-medium">
                      {c.firstName} {c.lastName}
                      <p className="text-xs font-normal text-muted-foreground">
                        {c.title ?? c.email ?? "—"}
                      </p>
                    </td>
                    <td className="p-4" data-i18n-dynamic="true">
                      {accounts.data?.find(a => a.id === c.accountId)?.name ??
                        "—"}
                    </td>
                    <td className="p-4 capitalize">
                      {c.preferredChannel.replace("_", " ")}
                    </td>
                    <td className="p-4 capitalize text-muted-foreground">
                      {c.status}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={4}
                    className="p-12 text-center text-sm text-muted-foreground"
                  >
                    No contact relationships recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </section>
  );
}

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
