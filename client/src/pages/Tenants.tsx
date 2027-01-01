import { PageHeader, badgeTone } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import FeaturePicker from "@/components/FeaturePicker";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/contexts/LanguageContext";
import { RouterOutputs, trpc } from "@/lib/trpc";
import {
  featurePresets,
  features,
  openFeatures,
  type Feature,
} from "@shared/features";
import {
  Building2,
  CirclePlus,
  PauseCircle,
  PlayCircle,
  SlidersHorizontal,
} from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";

const emptyForm = {
  legalName: "",
  displayName: "",
  slug: "",
  planTier: "starter" as const,
  region: "global",
  adminName: "",
  adminEmail: "",
  adminPassword: "",
  features: [...featurePresets.everything.features],
};
type Tenant = RouterOutputs["platform"]["listTenants"][number];

export default function TenantsPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<Tenant | null>(null);
  const query = trpc.platform.listTenants.useQuery(undefined, {
    enabled: user?.role === "super_admin",
  });
  const provision = trpc.platform.provisionTenant.useMutation({
    onSuccess: async () => {
      toast.success("Tenant provisioned and first administrator bootstrapped.");
      setForm(emptyForm);
      setShowForm(false);
      await utils.platform.listTenants.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const lifecycle = trpc.platform.changeLifecycle.useMutation({
    onSuccess: async () => {
      toast.success("Tenant lifecycle change recorded.");
      await utils.platform.listTenants.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  if (user?.role !== "super_admin") return <AccessDenied />;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    provision.mutate(form);
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tenant management"
        description="Provision companies, assign tiers, and control tenant lifecycle without exposing one company’s record set to another."
        actions={
          <Button onClick={() => setShowForm(!showForm)}>
            <CirclePlus className="h-4 w-4" />
            Provision tenant
          </Button>
        }
      />
      {showForm && (
        <Card className="">
          <CardContent className="p-5">
            <form
              onSubmit={submit}
              className="grid gap-5 md:grid-cols-2 lg:grid-cols-3"
            >
              <FormField label="Legal company name">
                <Input
                  required
                  value={form.legalName}
                  onChange={event =>
                    setForm({ ...form, legalName: event.target.value })
                  }
                  placeholder="Northstar Pharmaceuticals Ltd."
                />
              </FormField>
              <FormField label="Display name">
                <Input
                  required
                  value={form.displayName}
                  onChange={event =>
                    setForm({ ...form, displayName: event.target.value })
                  }
                  placeholder="Northstar Pharma"
                />
              </FormField>
              <FormField label="Tenant slug">
                <Input
                  required
                  value={form.slug}
                  pattern="[a-z0-9-]{3,96}"
                  onChange={event =>
                    setForm({ ...form, slug: event.target.value.toLowerCase() })
                  }
                  placeholder="northstar-pharma"
                />
              </FormField>
              <FormField label="Plan tier">
                <select
                  value={form.planTier}
                  onChange={event =>
                    setForm({
                      ...form,
                      planTier: event.target.value as typeof form.planTier,
                    })
                  }
                  className="w-full"
                >
                  <option value="starter">Starter</option>
                  <option value="growth">Growth</option>
                  <option value="enterprise">Enterprise</option>
                  <option value="regulated">Regulated</option>
                </select>
              </FormField>
              <FormField label="Deployment region">
                <Input
                  required
                  value={form.region}
                  onChange={event =>
                    setForm({ ...form, region: event.target.value })
                  }
                  placeholder="eu-central"
                />
              </FormField>
              <div className="hidden lg:block" />
              <FormField label="First admin name">
                <Input
                  required
                  value={form.adminName}
                  onChange={event =>
                    setForm({ ...form, adminName: event.target.value })
                  }
                  placeholder="Alex Morgan"
                />
              </FormField>
              <FormField label="First admin email">
                <Input
                  required
                  type="email"
                  value={form.adminEmail}
                  onChange={event =>
                    setForm({ ...form, adminEmail: event.target.value })
                  }
                  placeholder="alex@northstar.example"
                />
              </FormField>
              <FormField label="Initial admin password">
                <Input
                  required
                  type="password"
                  minLength={14}
                  value={form.adminPassword}
                  onChange={event =>
                    setForm({ ...form, adminPassword: event.target.value })
                  }
                  placeholder="Minimum 14 characters"
                />
              </FormField>
              <fieldset className="border-t pt-5 md:col-span-2 lg:col-span-3">
                <legend className="sr-only">{tr("Company features")}</legend>
                <h2 className="mb-4 text-base font-medium">
                  {tr("Company features")}
                </h2>
                <FeaturePicker
                  value={form.features}
                  onChange={next => setForm({ ...form, features: next })}
                />
              </fieldset>
              <div className="md:col-span-2 lg:col-span-3 flex items-center justify-between rounded-lg bg-success-soft px-4 py-3">
                <p className="max-w-2xl text-xs leading-5 text-muted-foreground">
                  The password is hashed before storage. The new admin is
                  initialized as an active tenant administrator; the
                  provisioning event is appended to the tenant audit chain.
                </p>
                <Button
                  disabled={provision.isPending}
                  className="ms-4 shrink-0"
                >
                  {provision.isPending ? "Provisioning…" : "Create tenant"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
      <Card className="overflow-hidden border-border bg-card">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-start">
              <thead className="bg-muted text-xs font-medium text-muted-foreground">
                <tr>
                  <th className="px-6 py-4">Company</th>
                  <th className="px-4 py-4">Tier</th>
                  <th className="px-4 py-4">{tr("Features")}</th>
                  <th className="px-4 py-4">Billing</th>
                  <th className="px-4 py-4">Status</th>
                  <th className="px-4 py-4">Region</th>
                  <th className="px-6 py-4 text-end">Lifecycle action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {query.isLoading && (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-6 py-12 text-center text-sm text-muted-foreground"
                    >
                      Loading tenant registry…
                    </td>
                  </tr>
                )}
                {!query.isLoading && query.data?.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-6 py-14 text-center">
                      <Building2 className="mx-auto h-7 w-7 text-muted-foreground" />
                      <p className="mt-3 text-sm font-medium text-secondary-foreground">
                        No tenants provisioned yet
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Create the first company above to initialize its tenant
                        boundary and administrator.
                      </p>
                    </td>
                  </tr>
                )}
                {query.data?.map(tenant => (
                  <tr key={tenant.id} className="hover:bg-muted">
                    <td className="px-6 py-4">
                      <p className="text-sm font-medium text-secondary-foreground">
                        {tenant.displayName}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {tenant.slug}
                      </p>
                    </td>
                    <td className="px-4 py-4">
                      <select
                        aria-label={`Plan tier for ${tenant.displayName}`}
                        value={tenant.planTier}
                        disabled={lifecycle.isPending}
                        onChange={event =>
                          lifecycle.mutate({
                            tenantId: tenant.id,
                            planTier: event.target.value as
                              "starter" | "growth" | "enterprise" | "regulated",
                            reason: `Platform operator assigned the ${event.target.value} plan tier.`,
                          })
                        }
                        className="font-medium capitalize text-muted-foreground"
                      >
                        <option value="starter">Starter</option>
                        <option value="growth">Growth</option>
                        <option value="enterprise">Enterprise</option>
                        <option value="regulated">Regulated</option>
                      </select>
                    </td>
                    <td className="px-4 py-4">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        aria-label={`${tr("Company features")}: ${tenant.displayName}`}
                        onClick={() => setEditing(tenant)}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span className="tabular-nums" dir="ltr">
                          {openFeatures(tenant.features).length} /{" "}
                          {features.length}
                        </span>
                      </Button>
                    </td>
                    <td className="px-4 py-4 text-sm capitalize text-secondary-foreground">
                      {tenant.billingStatus.replace("_", " ")}
                    </td>
                    <td className="px-4 py-4">
                      <StatusBadge status={tenant.status} />
                    </td>
                    <td className="px-4 py-4 text-sm text-muted-foreground">
                      {tenant.region}
                    </td>
                    <td className="px-6 py-4 text-end">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 border-border text-xs"
                        disabled={lifecycle.isPending}
                        onClick={() =>
                          lifecycle.mutate({
                            tenantId: tenant.id,
                            status:
                              tenant.status === "active"
                                ? "suspended"
                                : "active",
                            reason: `Platform operator changed tenant status to ${tenant.status === "active" ? "suspended" : "active"}.`,
                          })
                        }
                      >
                        {tenant.status === "active" ? (
                          <>
                            <PauseCircle className="h-3.5 w-3.5" />
                            Suspend
                          </>
                        ) : (
                          <>
                            <PlayCircle className="h-3.5 w-3.5" />
                            Reactivate
                          </>
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      {editing && (
        <FeaturesDialog
          key={editing.id}
          tenant={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function FeaturesDialog({
  tenant,
  onClose,
}: {
  tenant: Tenant;
  onClose: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const [chosen, setChosen] = useState<Feature[]>([
    ...openFeatures(tenant.features),
  ]);
  const save = trpc.platform.setFeatures.useMutation({
    onSuccess: async () => {
      await utils.platform.listTenants.invalidate();
      toast.success(tr("The company features were saved."));
      onClose();
    },
    onError: error => toast.error(tr(error.message)),
  });
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader className="pr-6 sm:text-start">
          <DialogTitle>
            {tr("Company features")}:{" "}
            <span data-i18n-dynamic="true">{tenant.displayName}</span>
          </DialogTitle>
          <DialogDescription>
            {tr(
              "Closing a feature hides it from the company's employees. Its records are kept and return when you open it again."
            )}
          </DialogDescription>
        </DialogHeader>
        <FeaturePicker value={chosen} onChange={setChosen} />
        <LostPhoneForm tenantId={tenant.id} />
        <DialogFooter className="sticky -bottom-6 -mx-6 -mb-6 border-t bg-background px-6 py-4">
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            disabled={save.isPending}
            onClick={() =>
              save.mutate({ tenantId: tenant.id, features: chosen })
            }
          >
            {tr("Save features")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The company's own administrators do this for everyone else. */
function LostPhoneForm({ tenantId }: { tenantId: string }) {
  const { tr } = useLanguage();
  const [email, setEmail] = useState("");
  const reset = trpc.platform.resetAdminTwoStep.useMutation({
    onSuccess: () => {
      setEmail("");
      toast.success(
        tr("Two-step sign-in was reset. The next sign-in needs only the password.")
      );
    },
    onError: error => toast.error(tr(error.message)),
  });
  return (
    <form
      className="grid gap-2 border-t pt-4"
      onSubmit={event => {
        event.preventDefault();
        reset.mutate({ tenantId, email });
      }}
    >
      <Label htmlFor="lost-phone">
        {tr("An administrator lost their phone and recovery codes")}
      </Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="lost-phone"
          required
          type="email"
          dir="ltr"
          className="max-w-xs"
          placeholder="admin@company.com"
          value={email}
          onChange={event => setEmail(event.target.value)}
        />
        <Button variant="outline" disabled={reset.isPending}>
          {tr("Turn off their two-step sign-in")}
        </Button>
      </div>
    </form>
  );
}

export function AccessDenied() {
  return (
    <Card className="border-border bg-card">
      <CardContent className="p-10 text-center">
        <h2 className="mt-2 text-xl font-medium">
          Your current role cannot open this module.
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
          The route guard has preserved your tenant and role boundary. Ask a
          platform administrator to adjust your access through an audited
          lifecycle change.
        </p>
      </CardContent>
    </Card>
  );
}
function FormField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="space-y-2">
      <Label>{label}</Label>
      {children}
    </label>
  );
}
function StatusBadge({ status }: { status: string }) {
  return <Badge className={`capitalize ${badgeTone(status)}`}>{status}</Badge>;
}
