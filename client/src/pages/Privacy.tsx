import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { badgeTone, PageHeader } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate, formatDateTime } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";
import { dataRequestTypes, egyptDay } from "@shared/privacy";
import { AccessDenied } from "./Tenants";

const requestTypes: Record<(typeof dataRequestTypes)[number], string> = {
  access: "Wants a copy of their data",
  correction: "Wants something corrected",
  erasure: "Wants their data erased",
  objection: "Objects to how it is used",
};
const statuses = {
  open: "Waiting for an answer",
  completed: "Done",
  refused: "Refused",
};
type Person = RouterOutputs["privacy"]["people"]["search"][number];
type Request = RouterOutputs["privacy"]["requests"]["list"][number];
type Breach = RouterOutputs["privacy"]["breaches"]["list"][number];

/** Turns a time into the value of a datetime-local field, in the reader's own time zone. */
const localTime = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);

function useOptions() {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  return (message: string, onDone?: () => void) => ({
    onSuccess: async () => {
      toast.success(tr(message));
      await utils.privacy.invalidate();
      onDone?.();
    },
    onError: (error: { message: string }) => toast.error(tr(error.message)),
  });
}

function PersonPicker({
  person,
  onChange,
}: {
  person: Person | null;
  onChange: (person: Person | null) => void;
}) {
  const { tr } = useLanguage();
  const [text, setText] = useState("");
  const found = trpc.privacy.people.search.useQuery(
    { text: text.trim() },
    { enabled: !person && text.trim().length >= 2 }
  );
  if (person)
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span data-i18n-dynamic="true" className="font-medium">
          {person.name}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange(null)}
        >
          {tr("Choose someone else")}
        </Button>
      </div>
    );
  return (
    <div className="grid gap-2">
      <Field label="Find the person in the records">
        <Input
          type="search"
          placeholder={tr("Name, email or phone")}
          value={text}
          onChange={event => setText(event.target.value)}
        />
      </Field>
      {found.data && (
        <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">
          {found.data.map(item => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(item);
                  setText("");
                }}
                className="w-full px-3 py-2 text-start text-sm hover:bg-muted"
              >
                <span data-i18n-dynamic="true">{item.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {tr(item.kind === "account" ? "Customer" : "Contact")}
                  {item.detail && (
                    <span data-i18n-dynamic="true"> · {item.detail}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {!found.data.length && (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {tr("Nobody was found.")}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function NewRequest() {
  const { tr } = useLanguage();
  const options = useOptions();
  const [person, setPerson] = useState<Person | null>(null);
  const empty = {
    requestType: "access" as (typeof dataRequestTypes)[number],
    personName: "",
    details: "",
    receivedOn: egyptDay(new Date()),
  };
  const [form, setForm] = useState(empty);
  const create = trpc.privacy.requests.create.useMutation(
    options("The request was registered.", () => {
      setForm(empty);
      setPerson(null);
    })
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({
      ...form,
      personName: person?.name ?? form.personName,
      person: person ? { kind: person.kind, id: person.id } : undefined,
    });
  };
  return (
    <Card>
      <CardContent className="p-5">
        <h2 className="text-base font-medium">{tr("Register a request")}</h2>
        <form onSubmit={submit} className="mt-4 grid gap-4">
          <Field label="What the person wants">
            <select
              className={selectClass}
              value={form.requestType}
              onChange={event =>
                setForm({
                  ...form,
                  requestType: event.target.value as typeof form.requestType,
                })
              }
            >
              {dataRequestTypes.map(type => (
                <option key={type} value={type}>
                  {tr(requestTypes[type])}
                </option>
              ))}
            </select>
          </Field>
          <PersonPicker person={person} onChange={setPerson} />
          {!person && form.requestType !== "erasure" && (
            <Field label="Or write the name, if they are not in the records">
              <Input
                required
                maxLength={255}
                value={form.personName}
                onChange={event =>
                  setForm({ ...form, personName: event.target.value })
                }
              />
            </Field>
          )}
          <Field label="Received on">
            <Input
              required
              type="date"
              max={egyptDay(new Date())}
              value={form.receivedOn}
              onChange={event =>
                setForm({ ...form, receivedOn: event.target.value })
              }
            />
          </Field>
          <Field label="Details (optional)">
            <Textarea
              maxLength={3000}
              value={form.details}
              onChange={event =>
                setForm({ ...form, details: event.target.value })
              }
            />
          </Field>
          <Button
            className="w-fit"
            disabled={
              create.isPending || (form.requestType === "erasure" && !person)
            }
          >
            {tr("Register the request")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function RequestRow({
  request,
  isAdmin,
}: {
  request: Request;
  isAdmin: boolean;
}) {
  const { tr, language } = useLanguage();
  const options = useOptions();
  const [answering, setAnswering] = useState<"completed" | "refused" | null>(
    null
  );
  const [answer, setAnswer] = useState("");
  const answered = trpc.privacy.requests.answer.useMutation(
    options("The answer was saved.")
  );
  const erase = trpc.privacy.requests.erase.useMutation(
    options("The person's data was erased.")
  );
  const copy = trpc.privacy.people.export.useMutation({
    onSuccess: file => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob(
          [Uint8Array.from(atob(file.content), char => char.charCodeAt(0))],
          { type: file.mimeType }
        )
      );
      link.download = file.filename;
      link.click();
      URL.revokeObjectURL(link.href);
    },
    onError: error => toast.error(tr(error.message)),
  });
  const linked = request.contactId ?? request.accountId;
  const open = request.status === "open";
  const late = open && request.dueOn < egyptDay(new Date());
  return (
    <li className="grid gap-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium" data-i18n-dynamic="true">
            {request.personName}
          </p>
          <p className="text-sm text-secondary-foreground">
            {tr(requestTypes[request.requestType])}
          </p>
          {request.details && (
            <p
              className="mt-1 text-sm text-muted-foreground"
              data-i18n-dynamic="true"
            >
              {request.details}
            </p>
          )}
        </div>
        <Badge
          className={badgeTone(
            late ? "failed" : open ? "pending" : request.status
          )}
        >
          {tr(late ? "Late" : statuses[request.status])}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {tr("Received on")} {formatDate(request.receivedOn)} · {tr("Answer by")}{" "}
        {formatDate(request.dueOn)}
      </p>
      {request.answer && (
        <p className="text-sm">
          {tr("Answer")}: {tr(request.answer)}
        </p>
      )}
      {isAdmin && open && !answering && (
        <div className="flex flex-wrap gap-2">
          {linked && (
            <Button
              size="sm"
              variant="outline"
              disabled={copy.isPending}
              onClick={() =>
                copy.mutate({
                  kind: request.contactId ? "contact" : "account",
                  id: linked,
                  language: language === "ar" ? "ar" : "en",
                })
              }
            >
              {tr("Download their data")}
            </Button>
          )}
          {request.requestType === "erasure" && linked && (
            <Button
              size="sm"
              variant="destructive"
              disabled={erase.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    tr(
                      "Erase this person's contact details for good? Signed visits, samples and invoices stay, as the law requires. This cannot be undone."
                    )
                  )
                )
                  erase.mutate({ id: request.id });
              }}
            >
              {tr("Erase their data")}
            </Button>
          )}
          {request.requestType !== "erasure" && (
            <Button size="sm" onClick={() => setAnswering("completed")}>
              {tr("Mark as done")}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAnswering("refused")}
          >
            {tr("Refuse")}
          </Button>
        </div>
      )}
      {answering && open && (
        <form
          className="grid gap-3"
          onSubmit={event => {
            event.preventDefault();
            answered.mutate({ id: request.id, status: answering, answer });
          }}
        >
          <Field
            label={
              answering === "completed"
                ? "What was done"
                : "Why it was refused, as told to the person"
            }
          >
            <Textarea
              required
              maxLength={3000}
              value={answer}
              onChange={event => setAnswer(event.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button size="sm" disabled={answered.isPending}>
              {tr("Save the answer")}
            </Button>
            <Button
              size="sm"
              type="button"
              variant="outline"
              onClick={() => setAnswering(null)}
            >
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

function BreachRow({ breach }: { breach: Breach }) {
  const { tr } = useLanguage();
  const options = useOptions();
  const update = trpc.privacy.breaches.update.useMutation(
    options("The record was updated.")
  );
  const authorityLate =
    !breach.authorityNotifiedAt && breach.authorityDueAt < new Date();
  const peopleLate =
    !breach.peopleNotifiedAt &&
    !!breach.peopleDueOn &&
    breach.peopleDueOn < egyptDay(new Date());
  return (
    <li className="grid gap-3 p-5">
      <div>
        <p className="font-medium" data-i18n-dynamic="true">
          {breach.description}
        </p>
        <p
          className="mt-1 text-sm text-muted-foreground"
          data-i18n-dynamic="true"
        >
          {[breach.impact, breach.measures].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("Discovered")} {formatDateTime(breach.discoveredAt)}
          {breach.peopleAffected !== null && (
            <>
              {" · "}
              {tr("People affected")}: {breach.peopleAffected}
            </>
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {breach.authorityNotifiedAt ? (
          <Badge className={badgeTone("completed")}>
            {tr("Authority told on")}{" "}
            {formatDateTime(breach.authorityNotifiedAt)}
          </Badge>
        ) : (
          <>
            <Badge className={badgeTone(authorityLate ? "failed" : "pending")}>
              {tr("Tell the data protection centre before")}{" "}
              {formatDateTime(breach.authorityDueAt)}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              disabled={update.isPending}
              onClick={() =>
                update.mutate({
                  id: breach.id,
                  authorityNotifiedAt: new Date(),
                })
              }
            >
              {tr("The centre was told now")}
            </Button>
          </>
        )}
        {breach.peopleNotifiedAt ? (
          <Badge className={badgeTone("completed")}>
            {tr("People told on")} {formatDateTime(breach.peopleNotifiedAt)}
          </Badge>
        ) : (
          breach.peopleDueOn && (
            <>
              <Badge className={badgeTone(peopleLate ? "failed" : "pending")}>
                {tr("Tell the people by")} {formatDate(breach.peopleDueOn)}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                disabled={update.isPending}
                onClick={() =>
                  update.mutate({ id: breach.id, peopleNotifiedAt: new Date() })
                }
              >
                {tr("The people were told now")}
              </Button>
            </>
          )
        )}
      </div>
    </li>
  );
}

function Breaches() {
  const { tr } = useLanguage();
  const options = useOptions();
  const list = trpc.privacy.breaches.list.useQuery();
  const empty = () => ({
    description: "",
    impact: "",
    measures: "",
    peopleAffected: "",
    discoveredAt: localTime(new Date()),
  });
  const [form, setForm] = useState(empty);
  const create = trpc.privacy.breaches.create.useMutation(
    options("The breach was registered.", () => setForm(empty()))
  );
  const set =
    (field: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({
      description: form.description,
      impact: form.impact,
      measures: form.measures || undefined,
      peopleAffected: form.peopleAffected
        ? Number(form.peopleAffected)
        : undefined,
      discoveredAt: new Date(form.discoveredAt),
    });
  };
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[.75fr_1.25fr]">
      <Card>
        <CardContent className="p-5">
          <h2 className="text-base font-medium">{tr("Register a breach")}</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {tr(
              "A lost phone, a leaked list or a stolen password. The law gives 72 hours to tell the data protection centre."
            )}
          </p>
          <form onSubmit={submit} className="mt-4 grid gap-4">
            <Field label="What happened">
              <Textarea
                required
                maxLength={3000}
                value={form.description}
                onChange={set("description")}
              />
            </Field>
            <Field label="Which data, and what harm it may cause">
              <Textarea
                required
                maxLength={3000}
                value={form.impact}
                onChange={set("impact")}
              />
            </Field>
            <Field label="What was done about it (optional)">
              <Textarea
                maxLength={3000}
                value={form.measures}
                onChange={set("measures")}
              />
            </Field>
            <Field label="People affected (optional)">
              <Input
                type="number"
                min={0}
                value={form.peopleAffected}
                onChange={set("peopleAffected")}
              />
            </Field>
            <Field label="Discovered at">
              <Input
                required
                type="datetime-local"
                max={localTime(new Date())}
                value={form.discoveredAt}
                onChange={set("discoveredAt")}
              />
            </Field>
            <Button className="w-fit" disabled={create.isPending}>
              {tr("Register the breach")}
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          {list.data?.length ? (
            <ul className="divide-y">
              {list.data.map(breach => (
                <BreachRow key={breach.id} breach={breach} />
              ))}
            </ul>
          ) : (
            <p className="p-12 text-center text-sm text-muted-foreground">
              {tr("No breaches registered.")}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function CompanyDetails({
  saved,
  isAdmin,
}: {
  saved: RouterOutputs["privacy"]["settings"]["get"];
  isAdmin: boolean;
}) {
  const { tr } = useLanguage();
  const options = useOptions();
  const [form, setForm] = useState({
    senderName: saved?.senderName ?? "",
    contactAddress: saved?.contactAddress ?? "",
    officerName: saved?.officerName ?? "",
    licenceNumber: saved?.licenceNumber ?? "",
  });
  const save = trpc.privacy.settings.save.useMutation(
    options("The details were saved.")
  );
  const field = (name: keyof typeof form, label: string, required = false) => (
    <Field label={label}>
      <Input
        required={required}
        maxLength={name === "contactAddress" ? 320 : 120}
        disabled={!isAdmin}
        value={form[name]}
        onChange={event => setForm({ ...form, [name]: event.target.value })}
      />
    </Field>
  );
  return (
    <Card>
      <CardContent className="p-5">
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            save.mutate(form);
          }}
          className="grid gap-4 md:grid-cols-2"
        >
          <p className="text-sm leading-6 text-muted-foreground md:col-span-2">
            {tr(
              "The sender name and address appear in every marketing message and on the opt-out page. Marketing messages also need a licence from the data protection centre."
            )}
          </p>
          {field("senderName", "Sender name", true)}
          {field(
            "contactAddress",
            "Email, phone or address to reach you",
            true
          )}
          {field("officerName", "Data protection officer (optional)")}
          {field("licenceNumber", "Licence number (optional)")}
          {isAdmin && (
            <Button className="w-fit" disabled={save.isPending}>
              {tr("Save details")}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

export default function PrivacyPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const allowed = !!user && ["admin", "manager"].includes(user.role);
  const requests = trpc.privacy.requests.list.useQuery(undefined, {
    enabled: allowed,
  });
  const settings = trpc.privacy.settings.get.useQuery(undefined, {
    enabled: allowed,
  });
  if (!user || !allowed) return <AccessDenied />;
  const isAdmin = user.role === "admin";
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Data protection")}
        description={tr(
          "Requests from people about their data, breaches, and what your marketing messages say about you."
        )}
      />
      <Tabs defaultValue="requests" className="space-y-5">
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-muted p-1">
          <TabsTrigger value="requests">{tr("Requests")}</TabsTrigger>
          {isAdmin && (
            <TabsTrigger value="breaches">{tr("Breaches")}</TabsTrigger>
          )}
          <TabsTrigger value="details">{tr("Company details")}</TabsTrigger>
        </TabsList>
        <TabsContent
          value="requests"
          className="grid items-start gap-5 xl:grid-cols-[.75fr_1.25fr]"
        >
          <NewRequest />
          <Card className="overflow-hidden">
            <CardContent className="p-0">
              {requests.data?.length ? (
                <ul className="divide-y">
                  {requests.data.map(request => (
                    <RequestRow
                      key={request.id}
                      request={request}
                      isAdmin={isAdmin}
                    />
                  ))}
                </ul>
              ) : (
                <p className="p-12 text-center text-sm text-muted-foreground">
                  {tr("No requests registered.")}
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        {isAdmin && (
          <TabsContent value="breaches">
            <Breaches />
          </TabsContent>
        )}
        <TabsContent value="details">
          {settings.data !== undefined && (
            <CompanyDetails saved={settings.data} isAdmin={isAdmin} />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
