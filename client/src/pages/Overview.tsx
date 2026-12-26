import { PageHeader } from "@/components/Page";
import { Card, CardContent } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { useLanguage } from "@/contexts/LanguageContext";
import { FileCheck2, Shield, UsersRound } from "lucide-react";

const controls = [
  {
    label: "Tenant isolation",
    description: "Mandatory scope guard on every tenant query",
    icon: Shield,
  },
  {
    label: "Immutable evidence",
    description: "Insert-only paths for regulated operational records",
    icon: FileCheck2,
  },
  {
    label: "Role authority",
    description: "Procedure-level permissions mapped to business roles",
    icon: UsersRound,
  },
];
const controlMap = [
  "Database records are tenant-scoped by mandatory query predicates.",
  "Compliance log writes expose create-only procedures; no update or deletion routes are registered.",
  "Lifecycle changes use explicit status states and capture hash-linked audit events.",
];

export default function Overview() {
  const { language, t, tr } = useLanguage();
  const { data: user } = trpc.auth.me.useQuery();
  const { data: tenants = [] } = trpc.platform.listTenants.useQuery(undefined, {
    enabled: user?.role === "super_admin",
  });
  const activeTenants = tenants.filter(
    tenant => tenant.status === "active"
  ).length;
  const session = [
    { label: "Session role", value: tr(user?.role.replace("_", " ") ?? "") },
    {
      label: "Scope",
      value: tr(user?.tenantId ? "Tenant-restricted" : "Platform-wide"),
    },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("commandCenter")}
        description={tr(
          "Your platform foundation is configured for tenant-separated operations and durable compliance evidence. Expand modules only through audited, scoped procedures."
        )}
      />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardContent>
            <h2 className="text-base font-medium">
              {tr("Operational control map")}
            </h2>
            <ul className="mt-2 divide-y divide-border">
              {controls.map((control, index) => (
                <li key={control.label} className="flex gap-3 py-4 last:pb-0">
                  <control.icon className="mt-1 h-[18px] w-[18px] shrink-0 text-muted-foreground" />
                  <div>
                    <h3 className="text-sm font-medium">{tr(control.label)}</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">
                      {tr(control.description)}. {tr(controlMap[index]!)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card className="self-start">
          <CardContent>
            <dl className="divide-y divide-border text-sm">
              {session.map(item => (
                <div
                  key={item.label}
                  className="flex justify-between gap-4 py-3 first:pt-0"
                >
                  <dt className="text-muted-foreground">{tr(item.label)}</dt>
                  <dd className="font-medium capitalize">{item.value}</dd>
                </div>
              ))}
              <div className="pt-3">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">
                    {tr("Platform tenants")}
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {user?.role === "super_admin" ? activeTenants : "—"}
                  </dd>
                </div>
                <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
                  {user?.role === "super_admin"
                    ? language === "ar"
                      ? `${activeTenants} عميل نشط في سجل المنصة الحالي.`
                      : `${activeTenants} active tenant${activeTenants === 1 ? "" : "s"} in the current platform registry.`
                    : tr("Tenant counts are reserved for super-admins.")}
                </p>
              </div>
            </dl>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
