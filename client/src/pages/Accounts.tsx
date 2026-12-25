import { FormEvent, useDeferredValue, useRef, useState } from "react";
import { Building2, CirclePlus } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { accountTiers, accountTypes } from "@shared/accountImport";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { downloadAccountTemplate, readAccountSheet } from "@/lib/accountSheet";
import { formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";
import { AccessDenied } from "./Tenants";

const managerRoles = ["admin", "manager"];
const crmRoles = ["admin", "manager", "rep", "exec"];
const shownAtOnce = 100;
type Account = RouterOutputs["crm"]["accounts"]["list"][number];

const typeLabels = {
  hcp: "HCP / Doctor",
  pharmacy: "Pharmacy",
  hospital: "Hospital",
  distributor: "Distributor",
  organization: "Organization",
} as const;
const tierLabels = {
  a: "A",
  b: "B",
  c: "C",
  unclassified: "Unclassified",
} as const;
const statusLabels = {
  active: "Active",
  inactive: "Inactive",
  archived: "Archived",
} as const;

function AccountForm({
  account,
  onDone,
}: {
  account?: Account;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const territories = trpc.crm.territories.list.useQuery();
  const [form, setForm] = useState({
    name: account?.name ?? "",
    accountType: account?.accountType ?? "hcp",
    tier: account?.tier ?? "unclassified",
    status: account?.status ?? "active",
    specialty: account?.specialty ?? "",
    territoryId: account?.territoryId ?? "",
    phone: account?.phone ?? "",
    email: account?.email ?? "",
    address: account?.address ?? "",
  });
  const set =
    (field: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  const options = {
    onSuccess: async () => {
      toast.success(tr("Customer saved."));
      await utils.crm.accounts.invalidate();
      onDone();
    },
    onError: (error: { message: string }) => toast.error(tr(error.message)),
  };
  const create = trpc.crm.accounts.create.useMutation(options);
  const update = trpc.crm.accounts.update.useMutation(options);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { status, ...rest } = form;
    const values = {
      ...rest,
      territoryId: rest.territoryId || undefined,
      email: rest.email.trim() || undefined,
    };
    if (account) update.mutate({ id: account.id, status, ...values });
    else create.mutate(values);
  };
  const choices = (
    field: "accountType" | "tier" | "status",
    labels: Record<string, string>
  ) => (
    <select className={selectClass} value={form[field]} onChange={set(field)}>
      {Object.entries(labels).map(([value, label]) => (
        <option key={value} value={value}>
          {tr(label)}
        </option>
      ))}
    </select>
  );
  return (
    <Card>
      <CardContent className="p-5">
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3">
          <Field label="Customer name">
            <Input
              required
              minLength={2}
              value={form.name}
              onChange={set("name")}
            />
          </Field>
          <Field label="Type">{choices("accountType", typeLabels)}</Field>
          <Field label="Class">{choices("tier", tierLabels)}</Field>
          <Field label="Specialty">
            <Input value={form.specialty} onChange={set("specialty")} />
          </Field>
          <Field label="Territory">
            <select
              className={selectClass}
              value={form.territoryId}
              onChange={set("territoryId")}
            >
              <option value="">{tr("No territory")}</option>
              {territories.data?.map(territory => (
                <option
                  key={territory.id}
                  value={territory.id}
                  data-i18n-dynamic="true"
                >
                  {territory.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Phone">
            <Input
              type="tel"
              dir="ltr"
              value={form.phone}
              onChange={set("phone")}
            />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              dir="ltr"
              value={form.email}
              onChange={set("email")}
            />
          </Field>
          <Field label="Address">
            <Input value={form.address} onChange={set("address")} />
          </Field>
          {account && (
            <Field label="Status">{choices("status", statusLabels)}</Field>
          )}
          <div className="flex gap-2 sm:col-span-3">
            <Button
              className="bg-[#147d66] hover:bg-[#0f6956]"
              disabled={create.isPending || update.isPending}
            >
              {tr("Save customer")}
            </Button>
            <Button type="button" variant="outline" onClick={onDone}>
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function ImportCard({ onDone }: { onDone: () => void }) {
  const { language, tr } = useLanguage();
  const utils = trpc.useUtils();
  const input = useRef<HTMLInputElement>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const save = trpc.crm.accounts.import.useMutation();
  const importFile = async (file: File) => {
    setBusy(true);
    setProblems([]);
    try {
      const sheet = await readAccountSheet(file).catch(() => null);
      if (!sheet)
        return setProblems([
          tr("Choose an .xlsx file with no more than 2,000 customers."),
        ]);
      if (sheet.missingColumns.length)
        return setProblems(
          sheet.missingColumns.map(
            column => `${tr("Missing column")}: ${tr(column)}`
          )
        );
      if (sheet.problems.length)
        return setProblems(
          sheet.problems.map(
            problem =>
              `${tr("Row")} ${formatNumber(problem.row)}: ${tr("check the column")} ${tr(problem.column)}`
          )
        );
      if (!sheet.accounts.length)
        return setProblems([tr("The file has no customers.")]);
      const result = await save.mutateAsync({ accounts: sheet.accounts });
      if (result.unknownTerritoryRows.length)
        return setProblems(
          result.unknownTerritoryRows.map(
            row =>
              `${tr("Row")} ${formatNumber(row)}: ${tr("this territory code is not registered")}`
          )
        );
      toast.success(
        `${tr("Customers added")}: ${formatNumber(result.created)} · ${tr("Already registered")}: ${formatNumber(result.skipped)}`
      );
      await utils.crm.accounts.invalidate();
      onDone();
    } catch (error) {
      toast.error(tr(error instanceof Error ? error.message : "Import failed"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <Card>
      <CardContent className="space-y-4 p-5 text-sm">
        <p>
          {tr(
            "Download the template, fill it in, then choose it here. Customers already registered with the same name and type are skipped."
          )}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            onClick={() =>
              downloadAccountTemplate(language === "ar").catch(() =>
                toast.error(tr("Import failed"))
              )
            }
          >
            {tr("Download template")}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".xlsx"
            disabled={busy}
            aria-label={tr("Customer file")}
            onChange={event => {
              const file = event.target.files?.[0];
              if (file) void importFile(file);
            }}
          />
          <Button variant="outline" onClick={onDone}>
            {tr("Cancel")}
          </Button>
        </div>
        {problems.length > 0 && (
          <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">
            <p className="font-bold">
              {tr("Nothing was saved. Correct the file and choose it again.")}
            </p>
            <ul className="mt-2 max-h-56 overflow-y-auto">
              {problems.map((problem, index) => (
                <li key={index}>{problem}</li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function AccountsPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const [open, setOpen] = useState<"new" | "import" | Account | null>(null);
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search).trim().toLowerCase();
  const allowed = !!user && crmRoles.includes(user.role);
  const accounts = trpc.crm.accounts.list.useQuery(undefined, {
    enabled: allowed,
  });
  if (!allowed) return <AccessDenied />;
  const canManage = managerRoles.includes(user.role);
  const matches = (accounts.data ?? []).filter(
    account =>
      !term ||
      [account.name, account.phone, account.specialty, account.address].some(
        value => value?.toLowerCase().includes(term)
      )
  );
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#e9f8f2] text-[#178066]">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-2xl font-bold">
              {tr("Accounts & HCP directory")}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {tr("Customers")}: {formatNumber(accounts.data?.length ?? 0)}
            </p>
          </div>
        </div>
        {canManage && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setOpen("import")}>
              {tr("Import from Excel")}
            </Button>
            <Button
              className="bg-[#147d66] hover:bg-[#0f6956]"
              onClick={() => setOpen("new")}
            >
              <CirclePlus className="me-2 h-4 w-4" />
              {tr("New account")}
            </Button>
          </div>
        )}
      </div>
      {open === "import" ? (
        <ImportCard onDone={() => setOpen(null)} />
      ) : (
        open && (
          <AccountForm
            key={open === "new" ? "new" : open.id}
            account={open === "new" ? undefined : open}
            onDone={() => setOpen(null)}
          />
        )
      )}
      <Input
        type="search"
        aria-label={tr("Search customers")}
        placeholder={tr("Search by name, phone, specialty or address")}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />
      <Card className="overflow-hidden">
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[640px] text-start text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                {["Customer", "Type", "Class", "Phone", "Status", ""].map(
                  (header, index) => (
                    <th key={index} className="p-4 text-start">
                      {tr(header)}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {matches.slice(0, shownAtOnce).map(account => (
                <tr key={account.id}>
                  <td className="p-4 font-semibold" data-i18n-dynamic="true">
                    <Link
                      href={`/crm/accounts/${account.id}`}
                      className="hover:underline"
                    >
                      {account.name}
                    </Link>
                    <p className="text-xs font-normal text-slate-400">
                      {account.specialty ?? account.address}
                    </p>
                  </td>
                  <td className="p-4">{tr(typeLabels[account.accountType])}</td>
                  <td className="p-4">
                    <Badge>{tr(tierLabels[account.tier])}</Badge>
                  </td>
                  <td className="p-4">
                    <span dir="ltr">{account.phone ?? "—"}</span>
                  </td>
                  <td className="p-4">{tr(statusLabels[account.status])}</td>
                  <td className="p-4 text-end">
                    {canManage && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setOpen(account);
                          window.scrollTo({ top: 0 });
                        }}
                      >
                        {tr("Edit")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {accounts.data && !matches.length && (
            <p className="p-12 text-center text-sm text-slate-400">
              {tr("No customers found.")}
            </p>
          )}
          {matches.length > shownAtOnce && (
            <p className="border-t p-4 text-center text-sm text-slate-500">
              {tr("Showing the first 100. Search to find the others.")}
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
