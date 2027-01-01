import { useState } from "react";
import { toast } from "sonner";
import VisitForm, { fieldClass, selectClass } from "@/components/VisitForm";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDateTime } from "@/lib/locale";
import { trpc } from "@/lib/trpc";

const statuses = {
  planned: "Planned",
  completed: "Completed",
  skipped: "Cancelled",
  rescheduled: "Rescheduled",
} as const;

export default function VisitScheduler({
  cyclePlanId,
}: {
  cyclePlanId: string;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const employees = trpc.directory.list.useQuery();
  const visits = trpc.crm.plans.visits.useQuery({ cyclePlanId });
  const [repUserId, setRepUserId] = useState("");
  const reps = employees.data?.filter(
    employee => employee.role === "rep" && employee.status === "active"
  );
  const refresh = () => utils.crm.plans.visits.invalidate({ cyclePlanId });
  const schedule = trpc.crm.plans.schedule.useMutation({
    onSuccess: async () => {
      toast.success(tr("Visit added to the representative's plan."));
      await refresh();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const cancel = trpc.crm.plans.cancelVisit.useMutation({
    onSuccess: refresh,
    onError: error => toast.error(tr(error.message)),
  });
  return (
    <div className="mt-4 border-t pt-4">
      <VisitForm
        busy={schedule.isPending}
        onAdd={visit =>
          schedule
            .mutateAsync({
              cyclePlanId,
              repUserId: Number(repUserId),
              ...visit,
            })
            .then(
              () => true,
              () => false
            )
        }
      >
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
      </VisitForm>
      {employees.data && !reps?.length && (
        <p className="mt-3 text-sm text-warning">
          {tr("Add a representative in Employee Directory first.")}
        </p>
      )}
      <ul className="mt-4 divide-y">
        {visits.data?.length === 0 && (
          <li className="py-3 text-sm text-muted-foreground">
            {tr("No visits planned yet.")}
          </li>
        )}
        {visits.data?.map(visit => (
          <li
            key={visit.id}
            className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
          >
            <div data-i18n-dynamic="true">
              <p className="font-medium">{visit.accountName}</p>
              <p className="text-xs text-muted-foreground">
                {visit.repName ?? visit.repEmail} ·{" "}
                {formatDateTime(visit.plannedStartAt)}
                {visit.objective ? ` · ${visit.objective}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-medium text-secondary-foreground">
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
