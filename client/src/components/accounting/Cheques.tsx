import { useState } from "react";
import { Cell, DataTable } from "@/components/DataTable";
import { Field, selectClass } from "@/components/FormField";
import { Name, useSaved } from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { atNoon, isoDay } from "@/lib/days";
import { formatCurrency, formatDate } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";

type Cheque = RouterOutputs["accounting"]["cheques"]["list"][number];
type Step = "deposited" | "cleared" | "uncleared" | "returned";

const states = (cheque: Cheque) =>
  ({
    held:
      cheque.direction === "received" ? "With us" : "Given to the supplier",
    deposited: "Deposited at the bank",
    cleared: "Cleared",
    returned: "Returned unpaid",
    cancelled: "Cancelled",
  })[cheque.status];

const stepNames: Record<Step, string> = {
  deposited: "Deposit",
  cleared: "Cleared",
  uncleared: "Undo clearing",
  returned: "Returned unpaid",
};

const steps = (cheque: Cheque): Step[] => {
  if (cheque.status === "cleared") return ["uncleared"];
  if (cheque.status === "held")
    return cheque.direction === "received"
      ? ["deposited", "cleared", "returned"]
      : ["cleared", "returned"];
  return cheque.status === "deposited" ? ["cleared", "returned"] : [];
};

function StepForm({
  cheque,
  step,
  onDone,
}: {
  cheque: Cheque;
  step: Step;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const saved = useSaved();
  const banks = (trpc.accounting.accounts.money.useQuery().data ?? []).filter(
    account => account.moneyKind === "bank"
  );
  const [accountId, setAccountId] = useState("");
  const [date, setDate] = useState(isoDay());
  const change = trpc.accounting.cheques.change.useMutation(
    saved("Cheque updated.", async () => {
      await Promise.all([
        utils.accounting.invalidate(),
        utils.sales.invalidate(),
        utils.suppliers.invalidate(),
      ]);
      onDone();
    })
  );
  return (
    <form
      className="flex flex-wrap items-end justify-end gap-2"
      onSubmit={event => {
        event.preventDefault();
        change.mutate({
          id: cheque.id,
          event: step,
          date,
          moneyAccountId:
            step === "cleared" ? accountId || banks[0]?.id : undefined,
        });
      }}
    >
      {step === "cleared" && (
        <Field label="Bank account">
          <select
            className={selectClass}
            value={accountId}
            onChange={event => setAccountId(event.target.value)}
          >
            {banks.map(account => (
              <option
                key={account.id}
                value={account.id}
                data-i18n-dynamic="true"
              >
                {tr(account.name)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Date">
        <Input
          required
          type="date"
          max={isoDay()}
          value={date}
          onChange={event => setDate(event.target.value)}
        />
      </Field>
      <Button disabled={change.isPending}>{tr("Confirm")}</Button>
      <Button type="button" variant="outline" onClick={onDone}>
        {tr("Cancel")}
      </Button>
      {step === "returned" && (
        <p className="w-full text-end text-xs text-muted-foreground">
          {tr("Its payment is reversed, so the amount is owed again.")}
        </p>
      )}
    </form>
  );
}

export function Cheques({ role }: { role: string }) {
  const { tr } = useLanguage();
  const cheques = trpc.accounting.cheques.list.useQuery();
  const [direction, setDirection] = useState<Cheque["direction"]>("received");
  const [open, setOpen] = useState<{ id: string; step: Step } | null>(null);
  const rows = cheques.data?.filter(cheque => cheque.direction === direction);
  const today = isoDay();
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(["received", "issued"] as const).map(value => (
          <Button
            key={value}
            variant={direction === value ? "default" : "outline"}
            aria-pressed={direction === value}
            onClick={() => setDirection(value)}
          >
            {tr(value === "received" ? "Received cheques" : "Issued cheques")}
          </Button>
        ))}
      </div>
      <DataTable
        headers={["Due", "Cheque", "Name", "Amount", "Status", ""]}
        empty={
          rows?.length === 0 &&
          "No cheques yet. They appear here when a payment is recorded by cheque."
        }
      >
        {rows?.map(cheque => {
          const waiting = ["held", "deposited"].includes(cheque.status);
          return (
            <tr key={cheque.id}>
              <Cell
                className={
                  waiting && cheque.dueDate <= today
                    ? "font-medium text-warning"
                    : ""
                }
              >
                {formatDate(atNoon(cheque.dueDate))}
                {waiting && cheque.dueDate <= today && (
                  <p className="text-xs">{tr("Due now")}</p>
                )}
              </Cell>
              <Cell>
                <Name>{cheque.number || "—"}</Name>
                <p className="text-xs text-muted-foreground">
                  <Name>{cheque.bankName}</Name>
                </p>
              </Cell>
              <Cell>
                <Name>{cheque.party}</Name>
                {cheque.invoice && (
                  <p className="text-xs text-muted-foreground">
                    {tr("Invoice")} <Name>{cheque.invoice}</Name>
                  </p>
                )}
              </Cell>
              <Cell className="font-medium">
                {formatCurrency(cheque.amount, cheque.currency)}
              </Cell>
              <Cell>{tr(states(cheque))}</Cell>
              <Cell>
                {open?.id === cheque.id ? (
                  <StepForm
                    cheque={cheque}
                    step={open.step}
                    onDone={() => setOpen(null)}
                  />
                ) : (
                  role !== "exec" && (
                    <div className="flex justify-end gap-2">
                      {steps(cheque).map(step => (
                        <Button
                          key={step}
                          size="sm"
                          variant="outline"
                          onClick={() => setOpen({ id: cheque.id, step })}
                        >
                          {tr(stepNames[step])}
                        </Button>
                      ))}
                    </div>
                  )
                )}
              </Cell>
            </tr>
          );
        })}
      </DataTable>
    </div>
  );
}
