import { FormEvent, ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

export const priorities = {
  critical: "Critical",
  high: "High",
  normal: "Normal",
  low: "Low",
} as const;
type Priority = keyof typeof priorities;
export const selectClass =
  "h-9 rounded-md border bg-card px-3 text-sm font-normal";
export const fieldClass =
  "grid gap-1.5 text-sm font-medium text-secondary-foreground";

export type VisitToPlan = {
  accountId: string;
  plannedStartAt: Date;
  priority: Priority;
  objective?: string;
};

/** Who to visit, when and why. The time stays after adding, so several visits go in quickly. */
export default function VisitForm({
  children,
  busy,
  onAdd,
}: {
  children?: ReactNode;
  busy: boolean;
  /** Resolves to whether the visit was saved. */
  onAdd: (visit: VisitToPlan) => Promise<boolean>;
}) {
  const { tr } = useLanguage();
  const accounts = trpc.crm.accounts.list.useQuery();
  const [accountId, setAccountId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [objective, setObjective] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await onAdd({
      accountId,
      plannedStartAt: new Date(startsAt),
      priority,
      objective: objective || undefined,
    });
    if (!saved) return;
    setAccountId("");
    setObjective("");
  };
  return (
    <form
      onSubmit={event => void submit(event)}
      className="grid gap-3 md:grid-cols-3"
    >
      {children}
      <label className={fieldClass}>
        {tr("Doctor or account")}
        <select
          required
          className={selectClass}
          value={accountId}
          onChange={event => setAccountId(event.target.value)}
        >
          <option value="">{tr("Choose an account")}</option>
          {accounts.data
            ?.filter(account => account.status === "active")
            .map(account => (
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
          onChange={event => setPriority(event.target.value as Priority)}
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
      <Button className="self-end" disabled={busy}>
        {tr("Add visit")}
      </Button>
    </form>
  );
}
