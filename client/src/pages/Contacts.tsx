import { FormEvent, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field, selectClass } from "@/components/FormField";
import { badgeTone, PageHeader } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";
import {
  messageChannels,
  staffConsentSources,
  type ConsentDecision,
  type MessageChannel,
} from "@shared/privacy";
import { AccessDenied } from "./Tenants";

const writeRoles = ["admin", "manager"];
const consentRoles = ["admin", "manager", "rep"];
const readRoles = ["admin", "manager", "rep", "exec"];
type Contact = RouterOutputs["crm"]["contacts"]["list"][number];
type Consent = RouterOutputs["marketing"]["consent"]["list"][number];

const channelLabels: Record<MessageChannel, string> = {
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
};
const sourceLabels: Record<string, string> = {
  signed_form: "Signed form",
  in_person: "In person",
  phone: "Phone call",
  email: "Email",
  website: "Website",
  message_link: "Link in a message",
  erasure: "Data erased",
};
const decisionLabels = { granted: "Agreed", withdrawn: "Refused" };
const today = () => new Date().toLocaleDateString("en-CA");

function ContactForm({
  contact,
  onDone,
}: {
  contact: Contact | null;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const accounts = trpc.crm.accounts.list.useQuery(undefined, {
    enabled: !contact,
  });
  const [form, setForm] = useState({
    accountId: contact?.accountId ?? "",
    firstName: contact?.firstName ?? "",
    lastName: contact?.lastName ?? "",
    title: contact?.title ?? "",
    email: contact?.email ?? "",
    phone: contact?.phone ?? "",
    status: contact?.status === "inactive" ? "inactive" : "active",
  });
  const set =
    (field: keyof typeof form) => (event: { target: { value: string } }) =>
      setForm(current => ({ ...current, [field]: event.target.value }));
  const options = (message: string) => ({
    onSuccess: async () => {
      toast.success(tr(message));
      await Promise.all([
        utils.crm.contacts.list.invalidate(),
        utils.marketing.consent.invalidate(),
      ]);
      onDone();
    },
    onError: (error: { message: string }) => toast.error(tr(error.message)),
  });
  const create = trpc.crm.contacts.create.useMutation(
    options("Contact added.")
  );
  const update = trpc.crm.contacts.update.useMutation(
    options("Contact details saved.")
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { accountId, firstName, lastName, title, email, phone } = form;
    if (contact)
      update.mutate({
        id: contact.id,
        firstName,
        lastName,
        title: title || null,
        email: email || null,
        phone: phone || null,
        status: form.status as "active" | "inactive",
      });
    else
      create.mutate({
        accountId,
        firstName,
        lastName,
        title: title || undefined,
        email: email || undefined,
        phone: phone || undefined,
      });
  };
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      {!contact && (
        <div className="sm:col-span-2">
          <Field label="Account">
            <select
              required
              className={selectClass}
              value={form.accountId}
              onChange={set("accountId")}
            >
              <option value="">{tr("Select account")}</option>
              {accounts.data
                ?.filter(account => account.status !== "archived")
                .map(account => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
            </select>
          </Field>
        </div>
      )}
      <Field label="First name">
        <Input required value={form.firstName} onChange={set("firstName")} />
      </Field>
      <Field label="Last name">
        <Input required value={form.lastName} onChange={set("lastName")} />
      </Field>
      <Field label="Email">
        <Input
          type="email"
          dir="ltr"
          value={form.email}
          onChange={set("email")}
        />
      </Field>
      <Field label="Phone">
        <Input
          type="tel"
          dir="ltr"
          maxLength={64}
          value={form.phone}
          onChange={set("phone")}
        />
      </Field>
      <Field label="Job title">
        <Input value={form.title} onChange={set("title")} />
      </Field>
      {contact && (
        <Field label="Status">
          <select
            className={selectClass}
            value={form.status}
            onChange={set("status")}
          >
            <option value="active">{tr("Active")}</option>
            <option value="inactive">{tr("Inactive")}</option>
          </select>
        </Field>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <Button disabled={create.isPending || update.isPending}>
          {tr("Save contact")}
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function ConsentForm({
  contact,
  consents,
  mayRecord,
}: {
  contact: Contact;
  consents: Consent[];
  mayRecord: boolean;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const history = trpc.marketing.consent.history.useQuery({
    contactId: contact.id,
  });
  const [channels, setChannels] = useState<MessageChannel[]>([]);
  const [decision, setDecision] = useState<ConsentDecision>("granted");
  const [source, setSource] =
    useState<(typeof staffConsentSources)[number]>("in_person");
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");
  const record = trpc.marketing.consent.record.useMutation({
    onSuccess: async () => {
      toast.success(tr("The customer's decision was recorded."));
      setChannels([]);
      setNote("");
      await utils.marketing.invalidate();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!channels.length) {
      toast.error(tr("Choose at least one channel."));
      return;
    }
    record.mutate({
      contactId: contact.id,
      channels,
      decision,
      source,
      note: note || undefined,
      // A decision made today counts from now; for an earlier day only the day is known.
      occurredAt: date === today() ? new Date() : new Date(`${date}T00:00:00`),
    });
  };
  return (
    <div className="grid gap-5">
      {!consents.length ? (
        <p className="text-sm text-muted-foreground">
          {tr("Add the contact's email or phone first.")}
        </p>
      ) : (
        mayRecord && (
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <fieldset className="flex flex-wrap gap-4 sm:col-span-2">
              <legend className="mb-2 text-sm font-medium text-secondary-foreground">
                {tr("Channels")}
              </legend>
              {consents.map(({ channel }) => (
                <label
                  key={channel}
                  className="flex items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={channels.includes(channel)}
                    onChange={() =>
                      setChannels(current =>
                        current.includes(channel)
                          ? current.filter(item => item !== channel)
                          : [...current, channel]
                      )
                    }
                  />
                  {tr(channelLabels[channel])}
                </label>
              ))}
            </fieldset>
            <Field label="What the customer said">
              <select
                className={selectClass}
                value={decision}
                onChange={event =>
                  setDecision(event.target.value as ConsentDecision)
                }
              >
                <option value="granted">{tr("Agrees to messages")}</option>
                <option value="withdrawn">
                  {tr("Does not want messages")}
                </option>
              </select>
            </Field>
            <Field label="How they said it">
              <select
                className={selectClass}
                value={source}
                onChange={event =>
                  setSource(event.target.value as typeof source)
                }
              >
                {staffConsentSources.map(value => (
                  <option key={value} value={value}>
                    {tr(sourceLabels[value])}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Date">
              <Input
                required
                type="date"
                max={today()}
                value={date}
                onChange={event => setDate(event.target.value)}
              />
            </Field>
            <Field label="Proof (optional)">
              <Input
                maxLength={500}
                placeholder={tr("Form number, or who was present")}
                value={note}
                onChange={event => setNote(event.target.value)}
              />
            </Field>
            <Button disabled={record.isPending} className="w-fit">
              {tr("Record the decision")}
            </Button>
          </form>
        )
      )}
      {!!history.data?.length && (
        <div>
          <h3 className="text-sm font-medium">{tr("Earlier decisions")}</h3>
          <ul className="mt-2 divide-y text-sm">
            {history.data.map(row => (
              <li key={row.id} className="py-2">
                {tr(channelLabels[row.channel])}:{" "}
                {tr(decisionLabels[row.decision])}
                <span className="block text-xs text-muted-foreground">
                  {formatDate(row.occurredAt)} · {tr(sourceLabels[row.source])}
                  {row.recordedBy && (
                    <span data-i18n-dynamic="true"> · {row.recordedBy}</span>
                  )}
                  {row.note && (
                    <span data-i18n-dynamic="true"> · {row.note}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function ContactsPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const mayRead = !!user && readRoles.includes(user.role);
  const hasMarketing = !!user?.features.includes("marketing");
  const accounts = trpc.crm.accounts.list.useQuery(undefined, {
    enabled: mayRead,
  });
  const contacts = trpc.crm.contacts.list.useQuery(undefined, {
    enabled: mayRead,
  });
  const consents = trpc.marketing.consent.list.useQuery(undefined, {
    enabled: mayRead && hasMarketing,
  });
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<{
    contact: Contact;
    view: "edit" | "consent";
  } | null>(null);
  if (!user || !mayRead) return <AccessDenied />;
  const mayWrite = writeRoles.includes(user.role);
  const consentsOf = (id: string) =>
    consents.data?.filter(consent => consent.contactId === id) ?? [];
  const columns = 4 + Number(hasMarketing);
  return (
    <section className="space-y-6">
      <PageHeader
        title="Contacts"
        description="People associated with each HCP, pharmacy, hospital, or B2B organization."
        actions={
          mayWrite &&
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" />
              {tr("Add contact")}
            </Button>
          )
        }
      />
      {adding && (
        <Card>
          <CardContent className="p-5">
            <ContactForm contact={null} onDone={() => setAdding(false)} />
          </CardContent>
        </Card>
      )}
      <Card className="overflow-hidden">
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-start">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="p-4">Contact</th>
                <th className="p-4">Account</th>
                {hasMarketing && (
                  <th className="p-4">{tr("Agreed to messages")}</th>
                )}
                <th className="p-4">Status</th>
                <th className="p-4 text-end">Action</th>
              </tr>
            </thead>
            <tbody>
              {contacts.data?.length ? (
                contacts.data.map(contact => (
                  <tr key={contact.id} className="border-t">
                    <td className="p-4 font-medium" data-i18n-dynamic="true">
                      {contact.firstName} {contact.lastName}
                      <p className="text-xs font-normal text-muted-foreground">
                        {[contact.title, contact.email, contact.phone]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </p>
                    </td>
                    <td className="p-4" data-i18n-dynamic="true">
                      {accounts.data?.find(
                        account => account.id === contact.accountId
                      )?.name ?? "—"}
                    </td>
                    {hasMarketing && (
                      <td className="p-4">
                        <div className="flex flex-wrap gap-1.5">
                          {messageChannels.flatMap(channel => {
                            const consent = consentsOf(contact.id).find(
                              item => item.channel === channel
                            );
                            if (!consent?.decision) return [];
                            const agreed = consent.decision === "granted";
                            return [
                              <Badge
                                key={channel}
                                className={badgeTone(
                                  agreed ? "approved" : "rejected"
                                )}
                              >
                                {tr(channelLabels[channel])}:{" "}
                                {tr(decisionLabels[consent.decision])}
                              </Badge>,
                            ];
                          })}
                          {!consentsOf(contact.id).some(
                            item => item.decision
                          ) && (
                            <span className="text-sm text-muted-foreground">
                              {tr("Not asked yet")}
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                    <td className="p-4 capitalize text-muted-foreground">
                      {contact.status}
                    </td>
                    <td className="p-4">
                      <div className="flex justify-end gap-2">
                        {hasMarketing && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setOpen({ contact, view: "consent" })
                            }
                          >
                            {tr("Message consent")}
                          </Button>
                        )}
                        {mayWrite && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setOpen({ contact, view: "edit" })}
                          >
                            {tr("Edit")}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={columns}
                    className="p-12 text-center text-sm text-muted-foreground"
                  >
                    No contact relationships recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {open && (
        <Dialog open onOpenChange={next => !next && setOpen(null)}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader className="pr-6 sm:text-start">
              <DialogTitle>
                {tr(open.view === "edit" ? "Edit contact" : "Message consent")}:{" "}
                <span data-i18n-dynamic="true">
                  {open.contact.firstName} {open.contact.lastName}
                </span>
              </DialogTitle>
              <DialogDescription>
                {tr(
                  open.view === "edit"
                    ? "A new email or phone number needs a new agreement before it gets messages."
                    : "Marketing messages go only to people who agreed. Invoices and payment reminders are not marketing."
                )}
              </DialogDescription>
            </DialogHeader>
            {open.view === "edit" ? (
              <ContactForm
                contact={open.contact}
                onDone={() => setOpen(null)}
              />
            ) : (
              <ConsentForm
                contact={open.contact}
                consents={consentsOf(open.contact.id)}
                mayRecord={consentRoles.includes(user.role)}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
