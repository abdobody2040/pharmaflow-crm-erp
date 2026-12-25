import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDateTime } from "@/lib/locale";
import { trpc } from "@/lib/trpc";

const priorities = {
  critical: "Critical",
  high: "High",
  normal: "Normal",
  low: "Low",
} as const;
const statuses = {
  planned: "Planned",
  completed: "Completed",
  skipped: "Cancelled",
  rescheduled: "Rescheduled",
} as const;
const selectClass = "h-9 rounded-md border bg-white px-3 text-sm font-normal";
const fieldClass = "grid gap-1.5 text-sm font-semibold text-slate-600";

export default function VisitScheduler({
  cyclePlanId,
}: {
  cyclePlanId: string;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const employees = trpc.directory.list.useQuery();
  const accounts = trpc.crm.accounts.list.useQuery();
  const visits = trpc.crm.plans.visits.useQuery({ cyclePlanId });
  const [repUserId, setRepUserId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [priority, setPriority] = useState<keyof typeof priorities>("normal");
  const [objective, setObjective] = useState("");
  const reps = employees.data?.filter(
    employee => employee.role === "rep" && employee.status === "active"
  );
  const refresh = () => utils.crm.plans.visits.invalidate({ cyclePlanId });
  const schedule = trpc.crm.plans.schedule.useMutation({
    onSuccess: async () => {
      // The representative and time stay, so several accounts can be added quickly.
      setAccountId("");
      setObjective("");
      toast.success(tr("Visit added to the representative's plan."));
      await refresh();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const cancel = trpc.crm.plans.cancelVisit.useMutation({
    onSuccess: refresh,
    onError: error => toast.error(tr(error.message)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    schedule.mutate({
      cyclePlanId,
      accountId,
      repUserId: Number(repUserId),
      plannedStartAt: new Date(startsAt),
      priority,
      objective: objective || undefined,
    });
  };

  return (
    <div className="mt-4 border-t pt-4">
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-3">
        <label className={fieldClass}>
          {tr("Representative")}
          <select
            required
            className={selectClass}
            value={repUserId}
            onChange={event => setRepUserId(event.target.value)}
          >
            <option value="">{tr("Choose a representative")}</option>
            {reps?.map(rep => (
              <option key={rep.id} value={rep.id} data-i18n-dynamic="true">
                {rep.name ?? rep.email}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldClass}>
          {tr("Doctor or account")}
          <select
            required
            className={selectClass}
            value={accountId}
            onChange={event => setAccountId(event.target.value)}
          >
            <option value="">{tr("Choose an account")}</option>
            {accounts.data?.map(account => (
              <option
                key={account.id}
                value={account.id}
                data-i18n-dynamic="true"
              >
                {account.name}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldClass}>
          {tr("Visit date and time")}
          <Input
            required
            type="datetime-local"
            value={startsAt}
            onChange={event => setStartsAt(event.target.value)}
          />
        </label>
        <label className={fieldClass}>
          {tr("Priority")}
          <select
            className={selectClass}
            value={priority}
            onChange={event =>
              setPriority(event.target.value as keyof typeof priorities)
            }
          >
            {Object.entries(priorities).map(([value, label]) => (
              <option key={value} value={value}>
                {tr(label)}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldClass}>
          {tr("Objective of the visit")}
          <Input
            value={objective}
            onChange={event => setObjective(event.target.value)}
          />
        </label>
        <Button
          className="self-end bg-[#147d66] hover:bg-[#0f6956]"
          disabled={schedule.isPending}
        >
          {tr("Add visit")}
        </Button>
      </form>
      {employees.data && !reps?.length && (
        <p className="mt-3 text-sm text-amber-700">
          {tr("Add a representative in Employee Directory first.")}
        </p>
      )}
      <ul className="mt-4 divide-y">
        {visits.data?.length === 0 && (
          <li className="py-3 text-sm text-slate-400">
            {tr("No visits planned yet.")}
          </li>
        )}
        {visits.data?.map(visit => (
          <li
            key={visit.id}
            className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
          >
            <div data-i18n-dynamic="true">
              <p className="font-semibold">{visit.accountName}</p>
              <p className="text-xs text-slate-500">
                {visit.repName ?? visit.repEmail} ·{" "}
                {formatDateTime(visit.plannedStartAt)}
                {visit.objective ? ` · ${visit.objective}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
              {tr(statuses[visit.status])}
              {visit.status === "planned" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate({ id: visit.id })}
                >
                  {tr("Cancel visit")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
