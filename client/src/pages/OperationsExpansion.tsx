import { PageHeader } from "@/components/Page";
import { FormEvent, ReactNode, useState } from "react";
import {
  CalendarDays,
  Car,
  ClipboardCheck,
  Fuel,
  TrendingUp,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { Field, selectClass } from "@/components/FormField";
import { PurchasingSection } from "@/components/PurchasingSection";
import {
  Empty,
  Name,
  Record,
  Records,
  Section,
  useSaved,
} from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  formatCurrency,
  formatDate,
  formatMoney,
  formatNumber,
} from "@/lib/locale";
import { trpc } from "@/lib/trpc";

const managers = ["admin", "manager"];
const today = () => new Date().toISOString().slice(0, 10);

/** Reads a submitted form once, so each small form needs no state of its own. */
const onForm =
  (save: (values: { [name: string]: string }, reset: () => void) => void) =>
  (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    save(
      Object.fromEntries(new FormData(form)) as { [name: string]: string },
      () => form.reset()
    );
  };

function Choice({
  label,
  name,
  empty,
  required = true,
  options,
}: {
  label: string;
  name: string;
  empty: string;
  required?: boolean;
  options: { value: string | number; label: string }[];
}) {
  const { tr } = useLanguage();
  return (
    <Field label={label}>
      <select name={name} required={required} className={selectClass}>
        <option value="">{tr(empty)}</option>
        {options.map(option => (
          <option
            key={option.value}
            value={option.value}
            data-i18n-dynamic="true"
          >
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function SubForm({
  title,
  onSubmit,
  children,
}: {
  title: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  const { tr } = useLanguage();
  return (
    <form
      aria-label={tr(title)}
      onSubmit={onSubmit}
      className="mt-5 grid gap-3 border-t pt-5 sm:grid-cols-2 [&>button]:sm:col-span-2"
    >
      <p className="text-sm font-medium sm:col-span-2">{tr(title)}</p>
      {children}
    </form>
  );
}

function Forecasts({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const utils = trpc.useUtils();
  const refresh = () => utils.expansion.forecasts.invalidate();
  const forecasts = trpc.expansion.forecasts.list.useQuery();
  const create = trpc.expansion.forecasts.create.useMutation(
    saved("Forecast recorded", refresh)
  );
  const publish = trpc.expansion.forecasts.publish.useMutation(
    saved("Forecast published", refresh)
  );
  return (
    <Section
      eyebrow="Forecasting"
      title="Territory & product baseline forecast"
      icon={TrendingUp}
    >
      {canManage && (
        <SubForm
          title="New forecast"
          onSubmit={onForm((form, reset) =>
            create.mutate(
              {
                productName: form.productName,
                periodStart: new Date(form.periodStart),
                periodEnd: new Date(form.periodEnd),
                method: "manual",
                forecastValue: Number(form.value),
              },
              { onSuccess: reset }
            )
          )}
        >
          <Field label="Product">
            <Input name="productName" required minLength={2} />
          </Field>
          <Field label="Forecast value">
            <Input name="value" required type="number" min="0" step="0.01" />
          </Field>
          <Field label="From">
            <Input
              name="periodStart"
              required
              type="date"
              defaultValue={today()}
            />
          </Field>
          <Field label="To">
            <Input
              name="periodEnd"
              required
              type="date"
              defaultValue={today()}
            />
          </Field>
          <Button disabled={create.isPending}>
            {tr("Create draft forecast")}
          </Button>
        </SubForm>
      )}
      <Records
        items={forecasts.data}
        empty="No forecast records for this tenant yet."
      >
        {item => (
          <Record key={item.id}>
            <span>
              <Name>{item.productName}</Name> · {formatDate(item.periodStart)} –{" "}
              {formatDate(item.periodEnd)}
            </span>
            <b>{formatMoney(item.forecastValue)}</b>
            {item.status === "draft" && canManage ? (
              <Button
                size="sm"
                variant="outline"
                disabled={publish.isPending}
                onClick={() => publish.mutate({ id: item.id })}
              >
                {tr("Publish")}
              </Button>
            ) : (
              <span>{tr(item.status)}</span>
            )}
          </Record>
        )}
      </Records>
    </Section>
  );
}

function useVehicles() {
  const vehicles = trpc.expansion.fleet.vehicles.list.useQuery();
  const label = (vehicleId: string) =>
    vehicles.data?.find(item => item.id === vehicleId)?.registrationNumber ??
    "—";
  const options = (vehicles.data ?? []).map(item => ({
    value: item.id,
    label: `${item.registrationNumber} · ${item.makeModel}`,
  }));
  return { vehicles, label, options };
}

function Fleet({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const utils = trpc.useUtils();
  const refresh = () => utils.expansion.fleet.invalidate();
  const { vehicles, label, options } = useVehicles();
  const maintenance = trpc.expansion.fleet.maintenance.list.useQuery();
  const create = trpc.expansion.fleet.vehicles.create.useMutation(
    saved("Vehicle registered", refresh)
  );
  const schedule = trpc.expansion.fleet.maintenance.schedule.useMutation(
    saved("Maintenance scheduled", refresh)
  );
  return (
    <Section eyebrow="Fleet" title="Vehicles & maintenance" icon={Car}>
      {canManage && (
        <>
          <SubForm
            title="New vehicle"
            onSubmit={onForm((form, reset) =>
              create.mutate(
                {
                  registrationNumber: form.registration,
                  makeModel: form.makeModel,
                },
                { onSuccess: reset }
              )
            )}
          >
            <Field label="Registration">
              <Input name="registration" required minLength={2} />
            </Field>
            <Field label="Make / model">
              <Input name="makeModel" required minLength={2} />
            </Field>
            <Button disabled={create.isPending}>
              {tr("Register vehicle")}
            </Button>
          </SubForm>
          <SubForm
            title="New maintenance"
            onSubmit={onForm((form, reset) =>
              schedule.mutate(
                {
                  vehicleId: form.vehicleId,
                  maintenanceType: form.type,
                  dueDate: new Date(form.dueDate),
                },
                { onSuccess: reset }
              )
            )}
          >
            <Choice
              label="Vehicle"
              name="vehicleId"
              empty="Choose a vehicle"
              options={options}
            />
            <Field label="Maintenance type">
              <Input name="type" required minLength={2} />
            </Field>
            <Field label="Due">
              <Input
                name="dueDate"
                required
                type="date"
                defaultValue={today()}
              />
            </Field>
            <Button disabled={schedule.isPending}>
              {tr("Schedule maintenance")}
            </Button>
          </SubForm>
        </>
      )}
      <Records items={vehicles.data} empty="No vehicles registered yet.">
        {item => (
          <Record key={item.id}>
            <Name>
              {item.registrationNumber} · {item.makeModel}
            </Name>
            <span>
              {formatNumber(item.odometerKm)} {tr("km")}
            </span>
          </Record>
        )}
      </Records>
      <Records items={maintenance.data}>
        {item => (
          <Record key={item.id}>
            <Name>
              {label(item.vehicleId)} · {item.maintenanceType}
            </Name>
            <span>{formatDate(item.dueDate)}</span>
          </Record>
        )}
      </Records>
    </Section>
  );
}

function FuelLog() {
  const { tr } = useLanguage();
  const saved = useSaved();
  const utils = trpc.useUtils();
  const { label, options } = useVehicles();
  const fuel = trpc.expansion.fleet.fuel.list.useQuery();
  const record = trpc.expansion.fleet.fuel.record.useMutation(
    saved("Fuel log recorded", () => utils.expansion.fleet.invalidate())
  );
  return (
    <Section eyebrow="Fuel log" title="Manual refueling records" icon={Fuel}>
      <SubForm
        title="New refuelling"
        onSubmit={onForm((form, reset) =>
          record.mutate(
            {
              vehicleId: form.vehicleId,
              filledAt: new Date(),
              odometerKm: Number(form.odometer),
              liters: Number(form.liters),
              totalCost: Number(form.totalCost),
            },
            { onSuccess: reset }
          )
        )}
      >
        <Choice
          label="Vehicle"
          name="vehicleId"
          empty="Choose a vehicle"
          options={options}
        />
        <Field label="Odometer km">
          <Input name="odometer" required type="number" min="0" step="1" />
        </Field>
        <Field label="Liters">
          <Input name="liters" required type="number" min="0.01" step="0.01" />
        </Field>
        <Field label="Total cost">
          <Input name="totalCost" required type="number" min="0" step="0.01" />
        </Field>
        <Button disabled={record.isPending}>{tr("Record fuel")}</Button>
      </SubForm>
      <Records items={fuel.data} empty="No manual fuel entries yet.">
        {item => (
          <Record key={item.id}>
            <span>
              <Name>{label(item.vehicleId)}</Name> · {formatDate(item.filledAt)}{" "}
              · {formatNumber(item.liters)} {tr("L")} ·{" "}
              {formatNumber(item.odometerKm)} {tr("km")}
            </span>
            <b>{formatCurrency(item.totalCost, item.currency)}</b>
          </Record>
        )}
      </Records>
    </Section>
  );
}

const eventTypes = {
  medical_conference: "Medical conference",
  webinar: "Webinar",
  product_launch: "Product launch",
  training: "Training",
  other: "Other",
} as const;

function Events({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const utils = trpc.useUtils();
  const refresh = () => utils.expansion.events.invalidate();
  const events = trpc.expansion.events.list.useQuery();
  const attendees = trpc.expansion.events.attendees.useQuery();
  const accounts = trpc.crm.accounts.list.useQuery(undefined, {
    enabled: canManage,
  });
  const create = trpc.expansion.events.create.useMutation(
    saved("Event created", refresh)
  );
  const invite = trpc.expansion.events.addAttendee.useMutation(
    saved("Attendee added", refresh)
  );
  return (
    <Section
      eyebrow="Events"
      title="Medical events, webinars & launches"
      icon={CalendarDays}
    >
      {canManage && (
        <>
          <SubForm
            title="New event"
            onSubmit={onForm((form, reset) =>
              create.mutate(
                {
                  name: form.name,
                  eventType: form.type as keyof typeof eventTypes,
                  startsAt: new Date(form.startsAt),
                  endsAt: new Date(form.endsAt),
                  locationOrUrl: form.location || undefined,
                },
                { onSuccess: reset }
              )
            )}
          >
            <Field label="Event name">
              <Input name="name" required minLength={2} />
            </Field>
            <Field label="Type">
              <select name="type" className={selectClass}>
                {Object.entries(eventTypes).map(([value, label]) => (
                  <option key={value} value={value}>
                    {tr(label)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="From">
              <Input name="startsAt" required type="datetime-local" />
            </Field>
            <Field label="To">
              <Input name="endsAt" required type="datetime-local" />
            </Field>
            <Field label="Venue or webinar URL">
              <Input name="location" />
            </Field>
            <Button disabled={create.isPending}>{tr("Create event")}</Button>
          </SubForm>
          <SubForm
            title="New attendee"
            onSubmit={onForm((form, reset) =>
              invite.mutate(
                { eventId: form.eventId, accountId: form.accountId },
                { onSuccess: reset }
              )
            )}
          >
            <Choice
              label="Event"
              name="eventId"
              empty="Choose an event"
              options={(events.data ?? []).map(item => ({
                value: item.id,
                label: item.name,
              }))}
            />
            <Choice
              label="Customer"
              name="accountId"
              empty="Choose an account"
              options={(accounts.data ?? []).map(item => ({
                value: item.id,
                label: item.name,
              }))}
            />
            <Button disabled={invite.isPending}>{tr("Add attendee")}</Button>
          </SubForm>
        </>
      )}
      <Records
        items={events.data}
        empty="No events scheduled for this tenant yet."
      >
        {item => (
          <Record key={item.id}>
            <span>
              <b>
                <Name>{item.name}</Name>
              </b>{" "}
              · {tr(eventTypes[item.eventType])}
              <Name>
                <span className="block text-xs text-muted-foreground">
                  {attendees.data
                    ?.filter(row => row.eventId === item.id)
                    .map(row => row.accountName)
                    .join("، ")}
                </span>
              </Name>
            </span>
            <span>{formatDate(item.startsAt)}</span>
          </Record>
        )}
      </Records>
    </Section>
  );
}

const scores = {
  preparationScore: "Preparation",
  productKnowledgeScore: "Product knowledge",
  callQualityScore: "Call quality",
  complianceScore: "Compliance",
  followUpScore: "Follow-up",
} as const;

function Coaching({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const saved = useSaved();
  const utils = trpc.useUtils();
  const refresh = () => utils.expansion.coaching.invalidate();
  const employees = trpc.directory.list.useQuery(undefined, {
    enabled: canManage,
  });
  const visits = trpc.compliance.visits.list.useQuery(undefined, {
    enabled: canManage,
  });
  const notes = trpc.expansion.coaching.list.useQuery();
  const rideAlongs = trpc.expansion.coaching.rideAlongs.list.useQuery();
  const scorecards = trpc.expansion.coaching.scorecards.list.useQuery();
  const addNote = trpc.expansion.coaching.add.useMutation(
    saved("Coaching note recorded", refresh)
  );
  const readNote = trpc.expansion.coaching.acknowledge.useMutation(
    saved("Marked as read", refresh)
  );
  const schedule = trpc.expansion.coaching.rideAlongs.schedule.useMutation(
    saved("Ride-along scheduled.", refresh)
  );
  const complete = trpc.expansion.coaching.rideAlongs.complete.useMutation(
    saved("Ride-along completed.", refresh)
  );
  const addScorecard = trpc.expansion.coaching.scorecards.create.useMutation(
    saved("Scorecard recorded.", refresh)
  );
  const readScorecard =
    trpc.expansion.coaching.scorecards.acknowledge.useMutation(
      saved("Marked as read", refresh)
    );
  const repName = (userId: number) =>
    employees.data?.find(item => item.id === userId)?.name ?? "";
  const reps = (employees.data ?? [])
    .filter(item => item.role === "rep" && item.status === "active")
    .map(item => ({ value: item.id, label: item.name ?? item.email ?? "" }));
  const receipt = (
    item: { id: string; acknowledgementStatus: string },
    read: typeof readNote | typeof readScorecard
  ) =>
    item.acknowledgementStatus === "pending" && !canManage ? (
      <Button
        size="sm"
        variant="outline"
        disabled={read.isPending}
        onClick={() => read.mutate({ id: item.id })}
      >
        {tr("I have read this")}
      </Button>
    ) : (
      <span className="text-xs">
        {tr(item.acknowledgementStatus === "pending" ? "Not read yet" : "Read")}
      </span>
    );
  return (
    <Section
      eyebrow="Manager coaching"
      title="Visit feedback, ride-alongs & scorecards"
      icon={ClipboardCheck}
    >
      {canManage && (
        <>
          <SubForm
            title="Visit feedback"
            onSubmit={onForm((form, reset) =>
              addNote.mutate(
                {
                  visitLogId: form.visitLogId,
                  coachingNote: form.note,
                  complianceFlag: form.flag === "on",
                },
                { onSuccess: reset }
              )
            )}
          >
            <Choice
              label="Visit"
              name="visitLogId"
              empty="Choose a visit"
              options={(visits.data ?? []).map(item => ({
                value: item.id,
                label: `${item.accountName} · ${repName(item.repUserId)} · ${formatDate(item.occurredAt)}`,
              }))}
            />
            <Field label="Specific coaching feedback">
              <Textarea name="note" required minLength={3} />
            </Field>
            <label className="flex gap-2 text-sm">
              <input name="flag" type="checkbox" />
              {tr("Flag for compliance follow-up")}
            </label>
            <Button disabled={addNote.isPending}>
              {tr("Record coaching note")}
            </Button>
          </SubForm>
          <SubForm
            title="Ride-along"
            onSubmit={onForm((form, reset) =>
              schedule.mutate(
                {
                  repUserId: Number(form.repUserId),
                  scheduledFor: new Date(form.scheduledFor),
                  objective: form.objective || undefined,
                },
                { onSuccess: reset }
              )
            )}
          >
            <Choice
              label="Representative"
              name="repUserId"
              empty="Choose a representative"
              options={reps}
            />
            <Field label="Date">
              <Input
                name="scheduledFor"
                required
                type="date"
                defaultValue={today()}
              />
            </Field>
            <Field label="Objective">
              <Input name="objective" />
            </Field>
            <Button disabled={schedule.isPending}>
              {tr("Schedule ride-along")}
            </Button>
          </SubForm>
        </>
      )}
      <Records items={rideAlongs.data}>
        {item => (
          <Record key={item.id}>
            <span>
              <b>{tr("Ride-along")}</b> <Name>{repName(item.repUserId)}</Name> ·{" "}
              {formatDate(item.scheduledFor)}
              {item.completionNote && (
                <Name>
                  <span className="block text-xs">{item.completionNote}</span>
                </Name>
              )}
            </span>
            {item.status === "planned" && canManage ? (
              <form
                className="flex gap-2"
                onSubmit={onForm(form =>
                  complete.mutate({ id: item.id, completionNote: form.note })
                )}
              >
                <Input
                  name="note"
                  required
                  minLength={3}
                  placeholder={tr("What did you observe?")}
                  aria-label={tr("What did you observe?")}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={complete.isPending}
                >
                  {tr("Complete")}
                </Button>
              </form>
            ) : (
              <span>{tr(item.status)}</span>
            )}
          </Record>
        )}
      </Records>
      {canManage && (
        <SubForm
          title="Manager scorecard"
          onSubmit={onForm((form, reset) => {
            const rideAlong = rideAlongs.data?.find(
              item => item.id === form.rideAlongId
            );
            addScorecard.mutate(
              {
                rideAlongId: rideAlong?.id,
                repUserId: rideAlong?.repUserId ?? Number(form.repUserId),
                preparationScore: Number(form.preparationScore),
                productKnowledgeScore: Number(form.productKnowledgeScore),
                callQualityScore: Number(form.callQualityScore),
                complianceScore: Number(form.complianceScore),
                followUpScore: Number(form.followUpScore),
                summary: form.summary,
                actionPlan: form.actionPlan || undefined,
              },
              { onSuccess: reset }
            );
          })}
        >
          <Choice
            label="Representative"
            name="repUserId"
            empty="Choose a representative"
            options={reps}
          />
          <Choice
            label="Completed ride-along (optional)"
            name="rideAlongId"
            empty="None"
            required={false}
            options={(rideAlongs.data ?? [])
              .filter(item => item.status === "completed")
              .map(item => ({
                value: item.id,
                label: `${repName(item.repUserId)} · ${formatDate(item.scheduledFor)}`,
              }))}
          />
          {Object.entries(scores).map(([name, label]) => (
            <Field key={name} label={label}>
              <Input
                name={name}
                required
                type="number"
                min="1"
                max="5"
                placeholder={tr("1 to 5")}
              />
            </Field>
          ))}
          <Field label="Scorecard summary">
            <Textarea name="summary" required minLength={3} />
          </Field>
          <Field label="Action plan">
            <Textarea name="actionPlan" />
          </Field>
          <Button disabled={addScorecard.isPending}>
            {tr("Record scorecard")}
          </Button>
        </SubForm>
      )}
      <Records items={scorecards.data}>
        {item => (
          <Record key={item.id}>
            <span>
              <b>{tr("Scorecard")}</b> <Name>{repName(item.repUserId)}</Name>
              <span className="block text-xs">
                {Object.entries(scores)
                  .map(
                    ([name, label]) =>
                      `${tr(label)} ${formatNumber(item[name as keyof typeof scores])}/${formatNumber(5)}`
                  )
                  .join(" · ")}
              </span>
              <Name>
                <span className="block text-xs text-muted-foreground">
                  {item.summary}
                </span>
              </Name>
            </span>
            {receipt(item, readScorecard)}
          </Record>
        )}
      </Records>
      <Records
        items={notes.data}
        empty="No coaching notes visible for this user yet."
      >
        {item => (
          <Record key={item.id}>
            <span>
              <b>{tr(item.complianceFlag ? "Compliance flag" : "Coaching")}</b>{" "}
              <Name>
                {repName(item.repUserId)}
                <span className="block text-xs text-muted-foreground">
                  {item.coachingNote}
                </span>
              </Name>
            </span>
            {receipt(item, readNote)}
          </Record>
        )}
      </Records>
    </Section>
  );
}

export default function OperationsExpansion() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const has = useFeatures();
  if (!user) return <Empty message="Loading…" />;
  const canManage = managers.includes(user.role);
  return (
    <div className="space-y-6">
      <PageHeader title={tr("Forecast, procure, operate, engage, coach")} />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        {has("purchasing") && <PurchasingSection role={user.role} />}
        {has("forecasts") && (canManage || user.role === "exec") && (
          <Forecasts canManage={canManage} />
        )}
        {has("fleet") && <Fleet canManage={canManage} />}
        {has("fleet") && <FuelLog />}
        {has("events") && <Events canManage={canManage} />}
        {has("coaching") && (canManage || user.role === "rep") && (
          <Coaching canManage={canManage} />
        )}
      </div>
    </div>
  );
}
