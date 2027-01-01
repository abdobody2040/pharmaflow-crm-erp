import { FormEvent, ReactNode, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { badgeTone, DoseStrip, PageHeader, Stat } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatCurrency,
  formatDate,
  formatMonth,
  formatNumber,
} from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import {
  commissionBases,
  measureNames,
  measures,
  nextPeriod,
  periodAt,
  type Goal,
  type IncentiveDetails,
  type Measure,
  type PlanPeriod,
  type PlanTerms,
  type Rule,
} from "@shared/incentives";
import type { AppRouter } from "../../../server/routers";
import { AccessDenied } from "./Tenants";

type Outputs = inferRouterOutputs<AppRouter>["incentives"];
type PlanRow = Outputs["plans"]["list"][number];
type Choices = Outputs["plans"]["choices"];
type ResultRow = Outputs["results"]["period"]["rows"][number];

const readers = ["admin", "manager", "exec"];
const managers = ["admin", "manager"];

const Name = ({ children }: { children: ReactNode }) => (
  <span data-i18n-dynamic="true">{children}</span>
);

function useOptions() {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  return (message: string, onDone?: () => void) => ({
    onSuccess: async () => {
      toast.success(tr(message));
      await utils.incentives.invalidate();
      onDone?.();
    },
    onError: async (error: { message: string }) => {
      // Field checks arrive as a list; the first one is enough to act on.
      let text = error.message;
      try {
        text = JSON.parse(text)[0].message;
      } catch {
        // An ordinary message.
      }
      toast.error(tr(text));
      await utils.incentives.results.invalidate();
    },
  });
}

const periodLabel = (start: string, period: PlanPeriod) =>
  period === "month"
    ? formatMonth(start)
    : `${formatMonth(start)} – ${formatMonth(nextPeriod(start, "month", 2))}`;

const percentText = (value: number) => `${formatNumber(value)}%`;

const goalValue = (measure: Measure, value: number, currency: string) => {
  const { kind } = measures[measure];
  if (kind === "money") return formatCurrency(value, currency);
  return kind === "percent" ? percentText(value) : formatNumber(value);
};

/** What each level pays, in amounts where they are known. */
function RuleSummary({ rule, currency }: { rule: Rule; currency: string }) {
  const { tr } = useLanguage();
  const lines =
    rule.method === "proportional"
      ? [
          `${tr("From an achievement of")} ${percentText(rule.from)}: ${tr("the same percentage of")} ${formatCurrency(rule.bonus, currency)}`,
          `${tr("At most")}: ${formatCurrency((rule.bonus * rule.upTo) / 100, currency)}`,
        ]
      : rule.levels.map(level => {
          const pays =
            rule.method === "levels"
              ? formatCurrency((rule.bonus * level.percent) / 100, currency)
              : `${percentText(level.percent)} ${tr("of")} ${tr(measures[rule.base].label)}`;
          return level.from
            ? `${tr("From an achievement of")} ${percentText(level.from)}: ${pays}`
            : `${tr("At any achievement")}: ${pays}`;
        });
  return (
    <ul className="space-y-0.5 text-sm leading-6 text-secondary-foreground">
      {lines.map(line => (
        <li key={line} data-i18n-dynamic="true">
          {line}
        </li>
      ))}
    </ul>
  );
}

const GoalName = ({
  measure,
  productName,
}: {
  measure: Measure;
  productName: string | null;
}) => {
  const { tr } = useLanguage();
  return (
    <Name>
      {tr(measures[measure].label)}
      {productName && `: ${productName}`}
    </Name>
  );
};

function Goals({
  details,
  currency,
}: {
  details: IncentiveDetails;
  currency: string;
}) {
  const { tr } = useLanguage();
  return (
    <ul className="space-y-3">
      {details.goals.map(goal => (
        <li key={goal.id}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <GoalName measure={goal.measure} productName={goal.productName} />
            <span
              className="tabular-nums text-secondary-foreground"
              data-i18n-dynamic="true"
            >
              {goalValue(goal.measure, goal.actual, currency)} {tr("out of")}{" "}
              {goalValue(goal.measure, goal.target, currency)} (
              {percentText(goal.achievement)})
            </span>
          </div>
          <DoseStrip className="mt-1.5" done={goal.achievement} total={100} />
          {goal.achievement < goal.minimum && (
            <p className="mt-1 text-xs text-warning" data-i18n-dynamic="true">
              {tr("No incentive below")} {percentText(goal.minimum)}
            </p>
          )}
        </li>
      ))}
      {details.base !== null && (
        <li className="text-secondary-foreground" data-i18n-dynamic="true">
          {tr("Commission is calculated on")}:{" "}
          {formatCurrency(details.base, currency)}
        </li>
      )}
    </ul>
  );
}

/** A representative's own page. */
function MyTargets() {
  const { tr } = useLanguage();
  const current = periodAt(new Date(), "month");
  const [month, setMonth] = useState(current);
  const mine = trpc.incentives.mine.useQuery({ month });
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("My targets and incentives")}
        description={tr(
          "Your progress until now. The incentive is final once your manager approves it."
        )}
        actions={
          <select
            className={selectClass}
            aria-label={tr("Month")}
            value={month}
            onChange={event => setMonth(event.target.value)}
          >
            {Array.from({ length: 13 }, (_, index) =>
              nextPeriod(current, "month", -index)
            ).map(start => (
              <option key={start} value={start} data-i18n-dynamic="true">
                {formatMonth(start)}
              </option>
            ))}
          </select>
        }
      />
      {mine.error && (
        <p className="text-sm text-destructive">{tr(mine.error.message)}</p>
      )}
      {mine.data?.length === 0 && (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {tr("You have no targets in this month.")}
        </p>
      )}
      {mine.data?.map(plan => (
        <Card key={plan.planId}>
          <CardContent className="space-y-5 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-medium">
                  <Name>{plan.name}</Name>
                </h2>
                <p
                  className="text-sm text-muted-foreground"
                  data-i18n-dynamic="true"
                >
                  {periodLabel(plan.period, plan.periodType)}
                </p>
              </div>
              <div className="text-end">
                <p
                  className="text-2xl font-medium tabular-nums"
                  data-i18n-dynamic="true"
                >
                  {formatCurrency(plan.details.amount, plan.currency)}
                </p>
                <Badge
                  className={badgeTone(
                    plan.approvedAt ? "approved" : "pending"
                  )}
                >
                  {tr(plan.approvedAt ? "Final" : "Until now, not final")}
                </Badge>
              </div>
            </div>
            <div className="text-sm">
              <Goals details={plan.details} currency={plan.currency} />
            </div>
            <div className="border-t pt-4">
              {plan.details.goals.length > 0 && (
                <p className="mb-1 text-sm font-medium">
                  {tr("Overall achievement")}:{" "}
                  <Name>{percentText(plan.details.overall)}</Name>
                </p>
              )}
              {!plan.approvedAt && (
                <RuleSummary rule={plan.rule} currency={plan.currency} />
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function TargetsForm({
  plan,
  period,
  row,
  onDone,
}: {
  plan: PlanRow;
  period: string;
  row: ResultRow;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const options = useOptions();
  const save = trpc.incentives.results.setTargets.useMutation(
    options("Targets saved.", onDone)
  );
  const usual = (goal: Goal) =>
    plan.terms.goals.find(item => item.id === goal.id)?.target;
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      row.details.goals.map(goal => [
        goal.id,
        goal.target === usual(goal) ? "" : String(goal.target),
      ])
    )
  );
  return (
    <form
      className="space-y-3"
      onSubmit={event => {
        event.preventDefault();
        save.mutate({
          planId: plan.id,
          period,
          repUserId: row.repUserId,
          targets: row.details.goals.map(goal => ({
            goalId: goal.id,
            target: values[goal.id] ? Number(values[goal.id]) : null,
          })),
        });
      }}
    >
      <p className="text-sm text-muted-foreground">
        {tr(
          "For this period only. Leave a box empty to use the plan's target."
        )}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {row.details.goals.map(goal => (
          <label key={goal.id} className="grid gap-1.5 text-sm">
            <GoalName measure={goal.measure} productName={goal.productName} />
            <Input
              type="number"
              min="0.01"
              step="0.01"
              placeholder={String(usual(goal) ?? "")}
              value={values[goal.id]}
              onChange={event =>
                setValues({ ...values, [goal.id]: event.target.value })
              }
            />
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={save.isPending}>
          {tr("Save targets")}
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onDone}>
          {tr("Back")}
        </Button>
      </div>
    </form>
  );
}

function PeriodResults({
  plan,
  period,
  role,
}: {
  plan: PlanRow;
  period: string;
  role: string;
}) {
  const { tr } = useLanguage();
  const options = useOptions();
  const results = trpc.incentives.results.period.useQuery({
    planId: plan.id,
    period,
  });
  const approve = trpc.incentives.results.approve.useMutation(
    options("Incentives approved.")
  );
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = trpc.incentives.results.cancelApproval.useMutation(
    options("Approval cancelled.", () => {
      setCancelling(false);
      setReason("");
    })
  );
  const [editing, setEditing] = useState<number | null>(null);
  if (results.error)
    return (
      <p className="text-sm text-destructive">{tr(results.error.message)}</p>
    );
  if (!results.data) return null;
  const { rows, approvedAt, currency, ended } = results.data;
  const total = rows.reduce((sum, row) => sum + row.details.amount, 0);
  const canManage = managers.includes(role);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={tr("Representatives")} value={formatNumber(rows.length)} />
        <Stat
          label={tr("Earning an incentive")}
          value={formatNumber(
            rows.filter(row => row.details.amount > 0).length
          )}
        />
        <Stat
          label={tr("Total incentives")}
          value={<Name>{formatCurrency(total, currency)}</Name>}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Badge className={badgeTone(approvedAt ? "approved" : "pending")}>
          {tr(
            approvedAt
              ? "Approved"
              : ended
                ? "Waiting for approval"
                : "Period still running"
          )}
        </Badge>
        {approvedAt && (
          <span className="text-sm text-muted-foreground">
            {tr("Approved on")} <Name>{formatDate(approvedAt)}</Name>
          </span>
        )}
        {canManage && !approvedAt && ended && rows.length > 0 && (
          <Button
            size="sm"
            disabled={approve.isPending || results.isFetching}
            onClick={() =>
              approve.mutate({
                planId: plan.id,
                period,
                total: Number(total.toFixed(2)),
              })
            }
          >
            {tr("Approve incentives")}
          </Button>
        )}
        {role === "admin" && approvedAt && !cancelling && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setCancelling(true)}
          >
            {tr("Cancel approval")}
          </Button>
        )}
      </div>
      {cancelling && approvedAt && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={event => {
            event.preventDefault();
            cancel.mutate({ planId: plan.id, period, reason });
          }}
        >
          <Field label="Reason for cancelling">
            <Input
              required
              minLength={5}
              maxLength={500}
              value={reason}
              onChange={event => setReason(event.target.value)}
            />
          </Field>
          <Button disabled={cancel.isPending}>{tr("Confirm")}</Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setCancelling(false)}
          >
            {tr("Back")}
          </Button>
          <p className="basis-full text-sm text-muted-foreground">
            {tr(
              "The figures are calculated again. If a payroll file already includes them, correct it too."
            )}
          </p>
        </form>
      )}
      {!approvedAt && ended && (
        <p className="text-sm text-muted-foreground">
          {tr(
            "Approval fixes these figures and adds them to the next payroll file. Visits still waiting on a phone will not be added afterwards."
          )}
        </p>
      )}
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-start text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                {[
                  "Representative",
                  "Goals",
                  "Overall achievement",
                  "Incentive",
                  "",
                ].map((header, index) => (
                  <th key={index} className="px-4 py-3 text-start">
                    {tr(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map(row => (
                <tr key={row.repUserId} className="align-top">
                  <td className="px-4 py-3 font-medium">
                    <Name>{row.repName}</Name>
                    {row.territoryMissing && (
                      <p className="mt-1 max-w-48 text-xs font-normal text-warning">
                        {tr(
                          "The territory in the employee record does not match any territory, so no sales are counted."
                        )}
                      </p>
                    )}
                  </td>
                  <td className="min-w-80 px-4 py-3">
                    {editing === row.repUserId ? (
                      <TargetsForm
                        plan={plan}
                        period={period}
                        row={row}
                        onDone={() => setEditing(null)}
                      />
                    ) : (
                      <Goals details={row.details} currency={currency} />
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {row.details.goals.length
                      ? percentText(row.details.overall)
                      : "—"}
                  </td>
                  <td
                    className="px-4 py-3 font-medium tabular-nums"
                    data-i18n-dynamic="true"
                  >
                    {formatCurrency(row.details.amount, currency)}
                  </td>
                  <td className="px-4 py-3 text-end">
                    {canManage &&
                      !approvedAt &&
                      row.details.goals.length > 0 &&
                      editing !== row.repUserId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditing(row.repUserId)}
                        >
                          {tr("Change targets")}
                        </Button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <p className="p-8 text-center text-sm text-muted-foreground">
              {tr("No representatives in this plan yet.")}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Results({ plans, role }: { plans: PlanRow[]; role: string }) {
  const { tr } = useLanguage();
  const usable = plans.filter(plan => plan.periods.length);
  const [planId, setPlanId] = useState("");
  const [chosen, setChosen] = useState("");
  const plan = usable.find(item => item.id === planId) ?? usable[0];
  if (!plan)
    return (
      <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
        {tr("No plans yet. Add the first one in the Plans tab.")}
      </p>
    );
  const period = plan.periods.includes(chosen)
    ? chosen
    : plan.periods.includes(plan.currentPeriod)
      ? plan.currentPeriod
      : plan.periods[0];
  return (
    <div className="space-y-5">
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Plan">
          <select
            className={selectClass}
            value={plan.id}
            onChange={event => setPlanId(event.target.value)}
          >
            {usable.map(item => (
              <option key={item.id} value={item.id} data-i18n-dynamic="true">
                {item.terms.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Period">
          <select
            className={selectClass}
            value={period}
            onChange={event => setChosen(event.target.value)}
          >
            {plan.periods.map(start => (
              <option key={start} value={start} data-i18n-dynamic="true">
                {periodLabel(start, plan.period)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <PeriodResults
        key={`${plan.id}${period}`}
        plan={plan}
        period={period}
        role={role}
      />
    </div>
  );
}

const newGoal = (measure: Measure, weight: string) => ({
  id: crypto.randomUUID() as string,
  measure,
  productId: "",
  target: "",
  weight,
  minimum: "",
});
const newLevel = (from: string, percent: string) => ({
  key: crypto.randomUUID() as string,
  from,
  percent,
});

/** The form keeps text, so a half-typed number is never changed under the cursor. */
function draftOf(terms: PlanTerms | undefined, open: Measure[]) {
  const rule = terms?.rule;
  return {
    name: terms?.name ?? "",
    credit: terms?.credit ?? ("seller" as const),
    goalCap: String(terms?.goalCap ?? 150),
    goals: terms
      ? terms.goals.map(goal => ({
          id: goal.id,
          measure: goal.measure,
          productId: goal.productId ?? "",
          target: String(goal.target),
          weight: String(goal.weight),
          minimum: goal.minimum ? String(goal.minimum) : "",
        }))
      : [newGoal(open[0], "100")],
    method: rule?.method ?? ("levels" as Rule["method"]),
    bonus: rule && rule.method !== "commission" ? String(rule.bonus) : "",
    base: rule?.method === "commission" ? rule.base : ("net_sales" as const),
    levels:
      rule && rule.method !== "proportional"
        ? rule.levels.map(level =>
            newLevel(String(level.from), String(level.percent))
          )
        : [newLevel("80", "50"), newLevel("100", "100")],
    from: rule?.method === "proportional" ? String(rule.from) : "80",
    upTo: rule?.method === "proportional" ? String(rule.upTo) : "120",
    repUserIds: terms?.repUserIds ?? null,
  };
}
type Draft = ReturnType<typeof draftOf>;

function termsOf(draft: Draft): PlanTerms {
  const levels = draft.levels.map(level => ({
    from: Number(level.from),
    percent: Number(level.percent),
  }));
  const bonus = Number(draft.bonus);
  return {
    name: draft.name,
    credit: draft.credit,
    goalCap: Number(draft.goalCap),
    goals: draft.goals.map(goal => ({
      id: goal.id,
      measure: goal.measure,
      productId:
        measures[goal.measure].byProduct && goal.productId
          ? goal.productId
          : null,
      target: Number(goal.target),
      weight: Number(goal.weight),
      minimum: Number(goal.minimum),
    })),
    rule:
      draft.method === "levels"
        ? { method: "levels", bonus, levels }
        : draft.method === "proportional"
          ? {
              method: "proportional",
              bonus,
              from: Number(draft.from),
              upTo: Number(draft.upTo),
            }
          : { method: "commission", base: draft.base, levels },
    repUserIds: draft.repUserIds,
  };
}

const methods = {
  levels: "A bonus in levels",
  proportional: "A bonus that grows with the achievement",
  commission: "A commission",
} as const;

function NumberInput(props: React.ComponentProps<"input">) {
  return <Input type="number" min="0" step="0.01" required {...props} />;
}

function PlanForm({
  plan,
  choices,
  open,
  onDone,
}: {
  plan?: PlanRow;
  choices: Choices;
  open: Measure[];
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const options = useOptions();
  // Sending the form twice repeats this id, so the server adds one plan.
  const [id] = useState(() => crypto.randomUUID() as string);
  const [draft, setDraft] = useState(() => draftOf(plan?.terms, open));
  const [period, setPeriod] = useState<PlanPeriod>("month");
  const thisPeriod = periodAt(new Date(), period);
  const [firstPeriod, setFirstPeriod] = useState(thisPeriod);
  const create = trpc.incentives.plans.create.useMutation(
    options("Plan saved.", onDone)
  );
  const update = trpc.incentives.plans.update.useMutation(
    options("Plan saved.", onDone)
  );
  const currency = plan?.currency ?? choices.currency;
  const set = (change: Partial<Draft>) =>
    setDraft(current => ({ ...current, ...change }));
  const setGoal = (goalId: string, change: Partial<Draft["goals"][number]>) =>
    set({
      goals: draft.goals.map(goal =>
        goal.id === goalId ? { ...goal, ...change } : goal
      ),
    });
  const setLevel = (key: string, change: Partial<Draft["levels"][number]>) =>
    set({
      levels: draft.levels.map(level =>
        level.key === key ? { ...level, ...change } : level
      ),
    });
  const usesSales =
    draft.method === "commission" ||
    draft.goals.some(goal => measures[goal.measure].feature === "sales");
  const shares = draft.goals.reduce(
    (sum, goal) => sum + Number(goal.weight),
    0
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const terms = termsOf(draft);
    if (plan) update.mutate({ id: plan.id, terms });
    else create.mutate({ id, period, firstPeriod, terms });
  };
  const canPayCommission = open.includes("net_sales");
  const section = "space-y-4 border-t pt-5";
  return (
    <Card>
      <CardContent className="p-5">
        <form className="space-y-5" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Plan name">
              <Input
                required
                minLength={2}
                maxLength={160}
                value={draft.name}
                onChange={event => set({ name: event.target.value })}
              />
            </Field>
            {!plan && (
              <>
                <Field label="Paid every">
                  <select
                    className={selectClass}
                    value={period}
                    onChange={event => {
                      const next = event.target.value as PlanPeriod;
                      setPeriod(next);
                      setFirstPeriod(periodAt(new Date(), next));
                    }}
                  >
                    <option value="month">{tr("Every month")}</option>
                    <option value="quarter">{tr("Every three months")}</option>
                  </select>
                </Field>
                <Field label="Starts in">
                  <select
                    className={selectClass}
                    value={firstPeriod}
                    onChange={event => setFirstPeriod(event.target.value)}
                  >
                    {Array.from({ length: 16 }, (_, index) =>
                      nextPeriod(thisPeriod, period, 3 - index)
                    ).map(start => (
                      <option
                        key={start}
                        value={start}
                        data-i18n-dynamic="true"
                      >
                        {periodLabel(start, period)}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            )}
          </div>

          <div className={section}>
            <div>
              <h3 className="text-base font-medium">{tr("Goals")}</h3>
              <p className="text-sm text-muted-foreground">
                {tr(
                  "Each goal has a share of the result, and the shares add up to 100%. You can change the target of one representative later in Results."
                )}
              </p>
            </div>
            {draft.goals.map(goal => (
              <div
                key={goal.id}
                className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr_1fr_1fr_auto]"
              >
                <Field label="Goal">
                  <select
                    className={selectClass}
                    value={goal.measure}
                    onChange={event =>
                      setGoal(goal.id, {
                        measure: event.target.value as Measure,
                        productId: "",
                      })
                    }
                  >
                    {/* A goal from a feature closed later stays visible in its plan. */}
                    {measureNames
                      .filter(
                        name => open.includes(name) || name === goal.measure
                      )
                      .map(name => (
                        <option key={name} value={name}>
                          {tr(measures[name].label)}
                        </option>
                      ))}
                  </select>
                </Field>
                {measures[goal.measure].byProduct ? (
                  <Field label="Product">
                    <select
                      className={selectClass}
                      value={goal.productId}
                      onChange={event =>
                        setGoal(goal.id, { productId: event.target.value })
                      }
                    >
                      <option value="">{tr("All products")}</option>
                      {choices.products
                        .filter(
                          product =>
                            product.status === "active" ||
                            product.id === goal.productId
                        )
                        .map(product => (
                          <option
                            key={product.id}
                            value={product.id}
                            data-i18n-dynamic="true"
                          >
                            {product.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                ) : (
                  <span className="hidden lg:block" />
                )}
                <Field label="Target">
                  <NumberInput
                    min="0.01"
                    value={goal.target}
                    onChange={event =>
                      setGoal(goal.id, { target: event.target.value })
                    }
                  />
                </Field>
                <Field label="Share %">
                  <NumberInput
                    min="1"
                    max="100"
                    step="1"
                    value={goal.weight}
                    onChange={event =>
                      setGoal(goal.id, { weight: event.target.value })
                    }
                  />
                </Field>
                <Field label="Required %">
                  <NumberInput
                    required={false}
                    max="100"
                    placeholder="0"
                    value={goal.minimum}
                    onChange={event =>
                      setGoal(goal.id, { minimum: event.target.value })
                    }
                  />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={tr("Remove goal")}
                  onClick={() =>
                    set({
                      goals: draft.goals.filter(item => item.id !== goal.id),
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={draft.goals.length >= 8}
                onClick={() =>
                  set({
                    goals: [
                      ...draft.goals,
                      newGoal(
                        open.find(
                          name =>
                            !draft.goals.some(goal => goal.measure === name)
                        ) ?? open[0],
                        String(Math.max(100 - shares, 1))
                      ),
                    ],
                  })
                }
              >
                <Plus className="h-4 w-4" />
                {tr("Add goal")}
              </Button>
              {draft.goals.length > 0 && shares !== 100 && (
                <p className="text-sm text-warning" data-i18n-dynamic="true">
                  {tr("The shares add up to")} {percentText(shares)}
                </p>
              )}
            </div>
            {draft.goals.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {tr(
                  "Required: if the representative reaches less than this in the goal, no incentive is paid for the whole plan."
                )}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {draft.goals.length > 1 && (
                <Field label="The most one goal can count for (%)">
                  <NumberInput
                    min="100"
                    max="1000"
                    value={draft.goalCap}
                    onChange={event => set({ goalCap: event.target.value })}
                  />
                </Field>
              )}
              {usesSales && (
                <Field label="Sales are counted for">
                  <select
                    className={selectClass}
                    value={draft.credit}
                    onChange={event =>
                      set({ credit: event.target.value as Draft["credit"] })
                    }
                  >
                    <option value="seller">
                      {tr("The representative who entered the order")}
                    </option>
                    <option value="territory">
                      {tr("The representative of the customer's territory")}
                    </option>
                  </select>
                </Field>
              )}
            </div>
          </div>

          <div className={section}>
            <h3 className="text-base font-medium">{tr("Incentive")}</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="How it is paid">
                <select
                  className={selectClass}
                  value={draft.method}
                  onChange={event => {
                    const method = event.target.value as Rule["method"];
                    const commission = method === "commission";
                    set({
                      method,
                      // Percentages of a bonus and of sales have nothing in common.
                      ...(commission !== (draft.method === "commission")
                        ? {
                            levels: commission
                              ? [newLevel("0", "1")]
                              : [newLevel("80", "50"), newLevel("100", "100")],
                          }
                        : {}),
                    });
                  }}
                >
                  {(Object.keys(methods) as Rule["method"][])
                    .filter(name => name !== "commission" || canPayCommission)
                    .map(name => (
                      <option key={name} value={name}>
                        {tr(methods[name])}
                      </option>
                    ))}
                </select>
              </Field>
              {draft.method === "commission" ? (
                <Field label="Calculated on">
                  <select
                    className={selectClass}
                    value={draft.base}
                    onChange={event =>
                      set({ base: event.target.value as Draft["base"] })
                    }
                  >
                    {commissionBases.map(name => (
                      <option key={name} value={name}>
                        {tr(measures[name].label)}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <label className="grid gap-1.5 text-sm font-medium text-secondary-foreground">
                  <span data-i18n-dynamic="true">
                    {tr("Full bonus at 100%")} ({currency})
                  </span>
                  <NumberInput
                    min="0.01"
                    value={draft.bonus}
                    onChange={event => set({ bonus: event.target.value })}
                  />
                </label>
              )}
            </div>
            {draft.method === "proportional" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Paid from an achievement of (%)">
                  <NumberInput
                    value={draft.from}
                    onChange={event => set({ from: event.target.value })}
                  />
                </Field>
                <Field label="Stops growing at (%)">
                  <NumberInput
                    value={draft.upTo}
                    onChange={event => set({ upTo: event.target.value })}
                  />
                </Field>
              </div>
            ) : (
              <>
                {draft.levels.map(level => (
                  <div
                    key={level.key}
                    className="grid grid-cols-[1fr_1fr_auto] items-end gap-3 sm:max-w-xl"
                  >
                    <Field label="From an achievement of (%)">
                      <NumberInput
                        max="1000"
                        value={level.from}
                        onChange={event =>
                          setLevel(level.key, { from: event.target.value })
                        }
                      />
                    </Field>
                    <Field
                      label={
                        draft.method === "levels"
                          ? "Pays this much of the bonus (%)"
                          : "Commission rate (%)"
                      }
                    >
                      <NumberInput
                        min="0.01"
                        max={draft.method === "levels" ? "1000" : "100"}
                        value={level.percent}
                        onChange={event =>
                          setLevel(level.key, { percent: event.target.value })
                        }
                      />
                    </Field>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={tr("Remove level")}
                      disabled={draft.levels.length === 1}
                      onClick={() =>
                        set({
                          levels: draft.levels.filter(
                            item => item.key !== level.key
                          ),
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={draft.levels.length >= 10}
                  onClick={() =>
                    set({ levels: [...draft.levels, newLevel("", "")] })
                  }
                >
                  <Plus className="h-4 w-4" />
                  {tr("Add level")}
                </Button>
              </>
            )}
            <div className="rounded-lg bg-muted p-4">
              <p className="text-sm font-medium">{tr("What this pays")}</p>
              <RuleSummary rule={termsOf(draft).rule} currency={currency} />
            </div>
          </div>

          <fieldset className={section}>
            <legend className="sr-only">{tr("Representatives")}</legend>
            <h3 className="text-base font-medium">{tr("Representatives")}</h3>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={draft.repUserIds === null}
                onChange={event =>
                  set({ repUserIds: event.target.checked ? null : [] })
                }
              />
              {tr("All representatives, including new ones")}
            </label>
            {draft.repUserIds && (
              <div className="grid gap-2 sm:grid-cols-3">
                {choices.reps
                  .filter(
                    rep =>
                      rep.status === "active" ||
                      draft.repUserIds!.includes(rep.id)
                  )
                  .map(rep => (
                    <label
                      key={rep.id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={draft.repUserIds!.includes(rep.id)}
                        onChange={event =>
                          set({
                            repUserIds: event.target.checked
                              ? [...draft.repUserIds!, rep.id]
                              : draft.repUserIds!.filter(
                                  item => item !== rep.id
                                ),
                          })
                        }
                      />
                      <Name>{rep.name}</Name>
                    </label>
                  ))}
              </div>
            )}
          </fieldset>

          <div className="flex flex-wrap items-center gap-2 border-t pt-5">
            <Button
              disabled={
                create.isPending ||
                update.isPending ||
                draft.repUserIds?.length === 0
              }
            >
              {tr("Save plan")}
            </Button>
            <Button type="button" variant="outline" onClick={onDone}>
              {tr("Back")}
            </Button>
            {plan && (
              <p className="text-sm text-muted-foreground">
                {tr(
                  "The change applies to every period that is not approved yet."
                )}
              </p>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function PlanCard({
  plan,
  canManage,
  onEdit,
}: {
  plan: PlanRow;
  canManage: boolean;
  onEdit: () => void;
}) {
  const { tr } = useLanguage();
  const options = useOptions();
  const [stopping, setStopping] = useState(false);
  const stop = trpc.incentives.plans.stop.useMutation(
    options("Plan saved.", () => setStopping(false))
  );
  const stopAfter = (lastPeriod: string | null) =>
    stop.mutate({ id: plan.id, lastPeriod });
  const { terms } = plan;
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-medium">
              <Name>{terms.name}</Name>
            </h3>
            <p className="text-sm text-muted-foreground">
              {tr(
                plan.period === "month" ? "Every month" : "Every three months"
              )}
              {" · "}
              {terms.repUserIds ? (
                <Name>
                  {formatNumber(terms.repUserIds.length)}{" "}
                  {tr("chosen representatives")}
                </Name>
              ) : (
                tr("All representatives")
              )}
            </p>
          </div>
          <Badge className={badgeTone(plan.lastPeriod ? "stopped" : "active")}>
            {plan.lastPeriod ? (
              plan.lastPeriod < plan.firstPeriod ? (
                tr("Stopped")
              ) : (
                <Name>
                  {tr("Last period")}:{" "}
                  {periodLabel(plan.lastPeriod, plan.period)}
                </Name>
              )
            ) : (
              tr("Running")
            )}
          </Badge>
        </div>
        {terms.goals.length > 0 && (
          <ul className="space-y-1 text-sm">
            {terms.goals.map(goal => (
              <li key={goal.id} data-i18n-dynamic="true">
                {percentText(goal.weight)} {tr(measures[goal.measure].label)}
                {goal.productId && ` (${tr("one product")})`}:{" "}
                {goalValue(goal.measure, goal.target, plan.currency)}
              </li>
            ))}
          </ul>
        )}
        <RuleSummary rule={terms.rule} currency={plan.currency} />
        {canManage &&
          (stopping ? (
            <div className="space-y-2 border-t pt-4">
              <p className="text-sm">
                {tr("Should the current period still be paid?")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={stop.isPending}
                  onClick={() => stopAfter(plan.currentPeriod)}
                >
                  {tr("Yes, stop after it")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={stop.isPending}
                  onClick={() =>
                    stopAfter(nextPeriod(plan.currentPeriod, plan.period, -1))
                  }
                >
                  {tr("No, stop before it")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setStopping(false)}
                >
                  {tr("Back")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={onEdit}>
                {tr("Edit")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={stop.isPending}
                onClick={() =>
                  plan.lastPeriod ? stopAfter(null) : setStopping(true)
                }
              >
                {tr(plan.lastPeriod ? "Resume plan" : "Stop plan")}
              </Button>
            </div>
          ))}
      </CardContent>
    </Card>
  );
}

function Plans({
  plans,
  canManage,
  open,
}: {
  plans: PlanRow[];
  canManage: boolean;
  open: Measure[];
}) {
  const { tr } = useLanguage();
  const choices = trpc.incentives.plans.choices.useQuery(undefined, {
    enabled: canManage,
  });
  const [form, setForm] = useState<"closed" | "new" | string>("closed");
  if (form !== "closed" && choices.data)
    return (
      <PlanForm
        key={form}
        plan={plans.find(plan => plan.id === form)}
        choices={choices.data}
        open={open}
        onDone={() => setForm("closed")}
      />
    );
  return (
    <div className="space-y-4">
      {canManage &&
        (open.length ? (
          <Button disabled={!choices.data} onClick={() => setForm("new")}>
            <Plus className="h-4 w-4" />
            {tr("New plan")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            {tr(
              "Goals need visits or sales, and neither is open for your company."
            )}
          </p>
        ))}
      {!plans.length && (
        <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          {tr(
            "No plans yet. A plan says what representatives are measured on and what they are paid."
          )}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {plans.map(plan => (
          <PlanCard
            key={plan.id}
            plan={plan}
            canManage={canManage}
            onEdit={() => setForm(plan.id)}
          />
        ))}
      </div>
    </div>
  );
}

function TeamIncentives({ role, open }: { role: string; open: Measure[] }) {
  const { tr } = useLanguage();
  const plans = trpc.incentives.plans.list.useQuery();
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Targets and incentives")}
        description={tr(
          "Set what representatives are measured on, follow their progress, and approve what they are paid."
        )}
      />
      {plans.error && (
        <p className="text-sm text-destructive">{tr(plans.error.message)}</p>
      )}
      {plans.data && (
        <Tabs
          defaultValue={plans.data.length ? "results" : "plans"}
          className="space-y-5"
        >
          <TabsList>
            <TabsTrigger value="results">{tr("Results")}</TabsTrigger>
            <TabsTrigger value="plans">{tr("Plans")}</TabsTrigger>
          </TabsList>
          <TabsContent value="results">
            <Results plans={plans.data} role={role} />
          </TabsContent>
          <TabsContent value="plans">
            <Plans
              plans={plans.data}
              canManage={managers.includes(role)}
              open={open}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

export default function IncentivesPage() {
  const { user } = useAuth();
  if (user?.role === "rep") return <MyTargets />;
  if (!user || !readers.includes(user.role)) return <AccessDenied />;
  return (
    <TeamIncentives
      role={user.role}
      open={measureNames.filter(name =>
        user.features.includes(measures[name].feature)
      )}
    />
  );
}
