import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { UserRoundCheck, UserRoundPlus } from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const roleLabels = {
  rep: "Medical representative",
  manager: "Manager",
  hr: "HR",
  exec: "Executive",
  admin: "Administrator",
} as const;
type EmployeeRole = keyof typeof roleLabels;
const emptyForm = {
  name: "",
  email: "",
  role: "rep" as EmployeeRole,
  department: "",
  territory: "",
  hireDate: "",
  password: "",
};

function EmployeeForm({
  canCreateAdmin,
  onDone,
}: {
  canCreateAdmin: boolean;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const [form, setForm] = useState(emptyForm);
  const set =
    (field: keyof typeof emptyForm) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  const create = trpc.directory.create.useMutation({
    onSuccess: async () => {
      toast.success(
        tr(
          "Employee account created. Give them the email, password and tenant slug to sign in."
        )
      );
      await utils.directory.list.invalidate();
      onDone();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({
      ...form,
      hireDate: form.hireDate ? new Date(form.hireDate) : undefined,
    });
  };
  const field = "grid gap-1.5 text-sm font-semibold text-slate-600";
  return (
    <Card className="border-slate-200/80 bg-white">
      <CardContent className="p-6">
        <form
          onSubmit={submit}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <label className={field}>
            {tr("Full name")}
            <Input
              required
              minLength={2}
              value={form.name}
              onChange={set("name")}
            />
          </label>
          <label className={field}>
            {tr("Work email")}
            <Input
              required
              type="email"
              dir="ltr"
              value={form.email}
              onChange={set("email")}
            />
          </label>
          <label className={field}>
            {tr("Role")}
            <select
              value={form.role}
              onChange={set("role")}
              className="h-9 rounded-md border bg-white px-3 text-sm font-normal"
            >
              {Object.entries(roleLabels)
                .filter(([role]) => role !== "admin" || canCreateAdmin)
                .map(([role, label]) => (
                  <option key={role} value={role}>
                    {tr(label)}
                  </option>
                ))}
            </select>
          </label>
          <label className={field}>
            {tr("Department")}
            <Input value={form.department} onChange={set("department")} />
          </label>
          <label className={field}>
            {tr("Territory")}
            <Input value={form.territory} onChange={set("territory")} />
          </label>
          <label className={field}>
            {tr("Hire date")}
            <Input
              type="date"
              value={form.hireDate}
              onChange={set("hireDate")}
            />
          </label>
          <label className={`${field} sm:col-span-2`}>
            {tr("First password (14 characters or more)")}
            <Input
              required
              minLength={14}
              dir="ltr"
              autoComplete="off"
              value={form.password}
              onChange={set("password")}
            />
          </label>
          <div className="flex items-end gap-2">
            <Button
              disabled={create.isPending}
              className="bg-[#147d66] hover:bg-[#0f6956]"
            >
              {tr("Create employee")}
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

function ResetPasswordForm({
  userId,
  onDone,
}: {
  userId: number;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const [password, setPassword] = useState("");
  const reset = trpc.directory.resetPassword.useMutation({
    onSuccess: () => {
      toast.success(tr("Password reset."));
      onDone();
    },
    onError: error => toast.error(tr(error.message)),
  });
  return (
    <form
      className="flex justify-end gap-2"
      onSubmit={event => {
        event.preventDefault();
        reset.mutate({ userId, password });
      }}
    >
      <Input
        required
        minLength={14}
        dir="ltr"
        autoComplete="off"
        aria-label={tr("New password")}
        placeholder={tr("New password")}
        className="h-8 w-52 text-xs"
        value={password}
        onChange={event => setPassword(event.target.value)}
      />
      <Button size="sm" className="h-8 text-xs" disabled={reset.isPending}>
        {tr("Save")}
      </Button>
      <Button
        size="sm"
        type="button"
        variant="outline"
        className="h-8 text-xs"
        onClick={onDone}
      >
        {tr("Cancel")}
      </Button>
    </form>
  );
}

const viewRoles = ["admin", "manager", "hr", "exec"];
export default function DirectoryPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<number | null>(null);
  const utils = trpc.useUtils();
  const query = trpc.directory.list.useQuery(undefined, {
    enabled: !!user && viewRoles.includes(user.role),
  });
  const change = trpc.directory.changeStatus.useMutation({
    onSuccess: async () => {
      toast.success(
        "Employee lifecycle status changed and audit evidence recorded."
      );
      await utils.directory.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  if (!user || !viewRoles.includes(user.role)) return <AccessDenied />;
  const canManage = ["admin", "hr"].includes(user.role);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.14em] text-[#1e9274]">
            Tenant-scoped workforce
          </p>
          <h2 className="mt-2 text-2xl font-bold tracking-[-.035em]">
            Employee directory
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            Every employee identity is scoped to the active tenant and retains
            creation metadata. Status transitions are logged rather than
            deleted.
          </p>
        </div>
        {canManage && !adding && (
          <Button
            onClick={() => setAdding(true)}
            className="bg-[#147d66] hover:bg-[#0f6956]"
          >
            <UserRoundPlus className="me-2 h-4 w-4" />
            {tr("Add employee")}
          </Button>
        )}
      </div>
      {adding && (
        <EmployeeForm
          canCreateAdmin={user.role === "admin"}
          onDone={() => setAdding(false)}
        />
      )}
      <Card className="overflow-hidden border-slate-200/80 bg-white">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-[.12em] text-slate-400">
                <tr>
                  <th className="px-6 py-4">Employee</th>
                  <th className="px-4 py-4">Role</th>
                  <th className="px-4 py-4">Department</th>
                  <th className="px-4 py-4">Territory</th>
                  <th className="px-4 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {query.isLoading && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-6 py-12 text-center text-sm text-slate-400"
                    >
                      Reading tenant directory…
                    </td>
                  </tr>
                )}
                {!query.isLoading && query.data?.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-6 py-14 text-center">
                      <UserRoundCheck className="mx-auto h-7 w-7 text-slate-300" />
                      <p className="mt-3 text-sm font-semibold text-slate-600">
                        No active workforce records
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        Use Add employee to create the first account.
                      </p>
                    </td>
                  </tr>
                )}
                {query.data?.map(employee => (
                  <tr key={employee.id} className="hover:bg-slate-50/60">
                    <td className="px-6 py-4">
                      <p className="text-sm font-semibold text-slate-700">
                        {employee.name ?? "Unnamed employee"}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {employee.email}
                      </p>
                    </td>
                    <td className="px-4 py-4">
                      <Badge className="border-0 bg-[#eef2ff] text-[#5662c5] capitalize hover:bg-[#eef2ff]">
                        {employee.role.replace("_", " ")}
                      </Badge>
                    </td>
                    <td className="px-4 py-4 text-sm text-slate-600">
                      {employee.department ?? "—"}
                    </td>
                    <td className="px-4 py-4 text-sm text-slate-600">
                      {employee.territory ?? "—"}
                    </td>
                    <td className="px-4 py-4">
                      <Badge
                        className={`border-0 capitalize ${employee.status === "active" ? "bg-[#e9f8f2] text-[#188064]" : "bg-[#fff1ef] text-[#bf544b]"}`}
                      >
                        {employee.status}
                      </Badge>
                    </td>
                    <td className="px-6 py-4 text-right">
                      {canManage &&
                        employee.id !== user.id &&
                        (employee.role !== "admin" || user.role === "admin") &&
                        (resetting === employee.id ? (
                          <ResetPasswordForm
                            userId={employee.id}
                            onDone={() => setResetting(null)}
                          />
                        ) : (
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={() => setResetting(employee.id)}
                            >
                              {tr("Reset password")}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              disabled={change.isPending}
                              onClick={() =>
                                change.mutate({
                                  userId: employee.id,
                                  status:
                                    employee.status === "active"
                                      ? "suspended"
                                      : "active",
                                  reason: `Lifecycle policy status changed to ${employee.status === "active" ? "suspended" : "active"}.`,
                                })
                              }
                            >
                              {employee.status === "active"
                                ? "Suspend"
                                : "Activate"}
                            </Button>
                          </div>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
