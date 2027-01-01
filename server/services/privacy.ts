import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, like, ne, or, sql } from "drizzle-orm";
import { alias as aliasOf } from "drizzle-orm/mysql-core";
import {
  accounts,
  accountTaxDetails,
  aiCallAssistDrafts,
  aiNextBestActions,
  analyticsQueries,
  campaignDeliveries,
  cheques,
  collectionFollowUps,
  contacts,
  distributorFiles,
  distributorNames,
  distributorSalesRows,
  fieldEventAttendees,
  fieldEvents,
  geofences,
  marketingCampaigns,
  messageConsents,
  plannedVisits,
  privacySettings,
  products,
  salesInvoices,
  salesOrders,
  salesPayments,
  sampleTransactions,
  users,
  visitProposalLines,
  visitLogs,
} from "../../drizzle/schema";
import { messageChannels } from "../../shared/privacy";
import { getDb } from "../db";
import { inCompanyLock } from "./companyLock";
import { addressOf, recordDecision } from "./messageConsent";
import { rowsToXlsxBase64 } from "./xlsx";

export type Person = { kind: "contact" | "account"; id: string };

/** Shown wherever an erased person's name used to be. */
export const ERASED = "—";
/** One person or their own shop. A hospital is not a person whose data can be erased. */
const personAccountTypes = ["hcp", "pharmacy"] as const;

const productNames = aliasOf(distributorNames, "productNames");

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

export async function privacySettingsOf(tenantId: string) {
  const [row] = await (await database())
    .select()
    .from(privacySettings)
    .where(eq(privacySettings.tenantId, tenantId))
    .limit(1);
  return row ?? null;
}

/** A marketing message must name its sender and an address to reach them. */
export async function requireSender(tenantId: string) {
  const settings = await privacySettingsOf(tenantId);
  if (!settings)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Write the sender name and address on the Data protection page first.",
    });
  return settings;
}

const notFound = () =>
  new TRPCError({ code: "NOT_FOUND", message: "This person was not found." });

const containing = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

export async function searchPeople(tenantId: string, text: string) {
  const db = await database();
  const pattern = containing(text);
  const [foundAccounts, foundContacts] = await Promise.all([
    db
      .select({ id: accounts.id, name: accounts.name, detail: accounts.specialty })
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, tenantId),
          inArray(accounts.accountType, personAccountTypes),
          ne(accounts.name, ERASED),
          or(
            like(accounts.name, pattern),
            like(accounts.email, pattern),
            like(accounts.phone, pattern)
          )
        )
      )
      .orderBy(asc(accounts.name))
      .limit(20),
    db
      .select({
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        detail: accounts.name,
      })
      .from(contacts)
      .innerJoin(accounts, eq(contacts.accountId, accounts.id))
      .where(
        and(
          eq(contacts.tenantId, tenantId),
          ne(contacts.firstName, ERASED),
          or(
            like(contacts.firstName, pattern),
            like(contacts.lastName, pattern),
            like(contacts.email, pattern),
            like(contacts.phone, pattern)
          )
        )
      )
      .orderBy(asc(contacts.firstName))
      .limit(20),
  ]);
  return [
    ...foundAccounts.map(row => ({ kind: "account" as const, ...row })),
    ...foundContacts.map(({ id, firstName, lastName, detail }) => ({
      kind: "contact" as const,
      id,
      name: `${firstName} ${lastName}`.trim(),
      detail,
    })),
  ];
}

/** The records that make up one person: the account with its contacts, or one contact alone. */
async function recordsOf(tenantId: string, person: Person) {
  const db = await database();
  if (person.kind === "contact") {
    const own = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, person.id)));
    if (!own.length) throw notFound();
    return { account: null, people: own };
  }
  const [account] = await db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.tenantId, tenantId),
        eq(accounts.id, person.id),
        inArray(accounts.accountType, personAccountTypes)
      )
    );
  if (!account) throw notFound();
  const people = await db
    .select()
    .from(contacts)
    .where(
      and(eq(contacts.tenantId, tenantId), eq(contacts.accountId, account.id))
    );
  return { account, people };
}

export async function assertPerson(tenantId: string, person: Person) {
  await recordsOf(tenantId, person);
}

const words = {
  en: {
    section: "Section",
    item: "Item",
    value: "Value",
    customer: "Customer",
    contact: "Contact",
    tax: "Tax details",
    consent: "Message consent",
    message: "Messages sent",
    visit: "Visits",
    event: "Events",
    invoice: "Invoices",
    cheque: "Cheques",
    distributor: "Bought from a distributor",
    distributorName: "Name at the distributor",
    sample: "Samples received",
    followUp: "Payment follow-up",
    name: "Name",
    specialty: "Specialty",
    title: "Job title",
    email: "Email",
    phone: "Phone",
    address: "Address",
    location: "Location",
    added: "Added on",
    registration: "Tax or ID number",
    otherSystem: "Number in another system",
    granted: "Agreed",
    withdrawn: "Refused",
  },
  ar: {
    section: "القسم",
    item: "البيان",
    value: "القيمة",
    customer: "العميل",
    contact: "جهة الاتصال",
    tax: "البيانات الضريبية",
    consent: "الموافقة على الرسائل",
    message: "الرسائل المرسلة",
    visit: "الزيارات",
    event: "الفعاليات",
    invoice: "الفواتير",
    cheque: "الشيكات",
    distributor: "مشتريات من موزع",
    distributorName: "الاسم عند الموزع",
    sample: "عينة مستلمة",
    followUp: "متابعة سداد",
    name: "الاسم",
    specialty: "التخصص",
    title: "الوظيفة",
    email: "البريد الإلكتروني",
    phone: "التليفون",
    address: "العنوان",
    location: "الموقع",
    added: "تاريخ الإضافة",
    registration: "الرقم الضريبي أو القومي",
    otherSystem: "الرقم في نظام آخر",
    granted: "موافق",
    withdrawn: "غير موافق",
  },
};

/** Everything held about one person, in one sheet they can read. */
export async function exportPerson(
  tenantId: string,
  person: Person,
  language: keyof typeof words
) {
  const db = await database();
  const { account, people } = await recordsOf(tenantId, person);
  const t = words[language];
  const rows: Array<[section: string, item: string, value: unknown]> = [];
  const day = (date: Date) => date.toISOString().slice(0, 10);
  if (account) {
    rows.push(
      [t.customer, t.name, account.name],
      [t.customer, t.otherSystem, account.externalReference],
      [t.customer, t.specialty, account.specialty],
      [t.customer, t.email, account.email],
      [t.customer, t.phone, account.phone],
      [t.customer, t.address, account.address],
      [
        t.customer,
        t.location,
        account.latitude && `${account.latitude}, ${account.longitude}`,
      ],
      [t.customer, t.added, day(account.createdAt)]
    );
    const [[tax], visits, invoices, paidByCheque, samples, followUps, distributorAliases, bought] = await Promise.all([
      db
        .select()
        .from(accountTaxDetails)
        .where(eq(accountTaxDetails.accountId, account.id)),
      db
        .select({
          occurredAt: visitLogs.occurredAt,
          objective: visitLogs.objective,
          nextSteps: visitLogs.nextSteps,
          rep: users.name,
        })
        .from(visitLogs)
        .innerJoin(users, eq(visitLogs.repUserId, users.id))
        .where(
          and(
            eq(visitLogs.tenantId, tenantId),
            eq(visitLogs.accountId, account.id)
          )
        )
        .orderBy(desc(visitLogs.occurredAt)),
      db
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.tenantId, tenantId),
            eq(salesInvoices.accountId, account.id)
          )
        )
        .orderBy(desc(salesInvoices.createdAt)),
      db
        .select({
          number: cheques.number,
          bankName: cheques.bankName,
          amount: cheques.amount,
          currency: cheques.currency,
          createdAt: cheques.createdAt,
        })
        .from(cheques)
        .innerJoin(salesPayments, eq(cheques.salesPaymentId, salesPayments.id))
        .innerJoin(salesInvoices, eq(salesPayments.invoiceId, salesInvoices.id))
        .where(
          and(
            eq(cheques.tenantId, tenantId),
            eq(salesInvoices.accountId, account.id)
          )
        )
        .orderBy(desc(cheques.createdAt)),
      db
        .select()
        .from(sampleTransactions)
        .where(
          and(
            eq(sampleTransactions.tenantId, tenantId),
            eq(sampleTransactions.accountId, account.id)
          )
        )
        .orderBy(desc(sampleTransactions.occurredAt)),
      db
        .select()
        .from(collectionFollowUps)
        .where(
          and(
            eq(collectionFollowUps.tenantId, tenantId),
            eq(collectionFollowUps.accountId, account.id)
          )
        )
        .orderBy(desc(collectionFollowUps.createdAt)),
      db
        .select({ name: distributorNames.name, code: distributorNames.code })
        .from(distributorNames)
        .where(
          and(
            eq(distributorNames.tenantId, tenantId),
            eq(distributorNames.accountId, account.id)
          )
        ),
      db
        .select({
          month: distributorFiles.month,
          product: sql<string>`COALESCE(${products.name}, ${productNames.name})`,
          quantity: distributorSalesRows.quantity,
        })
        .from(distributorSalesRows)
        .innerJoin(
          distributorFiles,
          eq(distributorSalesRows.fileId, distributorFiles.id)
        )
        .innerJoin(
          distributorNames,
          eq(distributorSalesRows.customerNameId, distributorNames.id)
        )
        .innerJoin(
          productNames,
          eq(distributorSalesRows.productNameId, productNames.id)
        )
        .leftJoin(products, eq(productNames.productId, products.id))
        .where(
          and(
            eq(distributorNames.tenantId, tenantId),
            eq(distributorNames.accountId, account.id),
            eq(distributorFiles.status, "active")
          )
        )
        .orderBy(desc(distributorFiles.month)),
    ]);
    if (tax)
      rows.push(
        [t.tax, t.name, tax.legalName],
        [t.tax, t.registration, tax.registrationId],
        [
          t.tax,
          t.address,
          [tax.buildingNumber, tax.street, tax.city, tax.governorate].join(", "),
        ]
      );
    for (const visit of visits)
      rows.push([
        t.visit,
        day(visit.occurredAt),
        [visit.rep, visit.objective, visit.nextSteps].filter(Boolean).join(" - "),
      ]);
    for (const invoice of invoices)
      rows.push([
        t.invoice,
        `${invoice.invoiceNumber} (${day(invoice.createdAt)})`,
        `${invoice.total} ${invoice.currency}`,
      ]);
    for (const cheque of paidByCheque)
      rows.push([
        t.cheque,
        day(cheque.createdAt),
        [cheque.number, cheque.bankName, `${cheque.amount} ${cheque.currency}`]
          .filter(Boolean)
          .join(" - "),
      ]);
    for (const sample of samples)
      rows.push([
        t.sample,
        day(sample.occurredAt),
        `${sample.productName} (${sample.quantity})`,
      ]);
    for (const followUp of followUps)
      rows.push([t.followUp, day(followUp.createdAt), followUp.note]);
    for (const alias of distributorAliases)
      rows.push([
        t.distributor,
        t.distributorName,
        [alias.name, alias.code].filter(Boolean).join(" - "),
      ]);
    for (const sale of bought)
      rows.push([
        t.distributor,
        sale.month.slice(0, 7),
        `${sale.product} (${Number(sale.quantity)})`,
      ]);
  }
  for (const contact of people)
    rows.push(
      [t.contact, t.name, `${contact.firstName} ${contact.lastName}`],
      [t.contact, t.title, contact.title],
      [t.contact, t.email, contact.email],
      [t.contact, t.phone, contact.phone],
      [t.contact, t.added, day(contact.createdAt)]
    );
  const ids = people.map(contact => contact.id);
  const attended = [
    ...(ids.length ? [inArray(fieldEventAttendees.contactId, ids)] : []),
    ...(account ? [eq(fieldEventAttendees.accountId, account.id)] : []),
  ];
  const [consents, messages, events] = await Promise.all([
    ids.length
      ? db
          .select()
          .from(messageConsents)
          .where(
            and(
              eq(messageConsents.tenantId, tenantId),
              inArray(messageConsents.contactId, ids)
            )
          )
          .orderBy(desc(messageConsents.occurredAt))
      : [],
    ids.length
      ? db
          .select({
            channel: campaignDeliveries.channel,
            name: marketingCampaigns.name,
            sentAt: campaignDeliveries.updatedAt,
          })
          .from(campaignDeliveries)
          .innerJoin(
            marketingCampaigns,
            eq(campaignDeliveries.campaignId, marketingCampaigns.id)
          )
          .where(
            and(
              eq(campaignDeliveries.tenantId, tenantId),
              inArray(campaignDeliveries.contactId, ids),
              inArray(campaignDeliveries.status, ["sent", "delivered"])
            )
          )
      : [],
    db
      .select({ name: fieldEvents.name, startsAt: fieldEvents.startsAt })
      .from(fieldEventAttendees)
      .innerJoin(fieldEvents, eq(fieldEventAttendees.eventId, fieldEvents.id))
      .where(and(eq(fieldEventAttendees.tenantId, tenantId), or(...attended))),
  ]);
  for (const consent of consents)
    rows.push([
      t.consent,
      `${consent.channel} (${day(consent.occurredAt)})`,
      t[consent.decision],
    ]);
  for (const message of messages)
    rows.push([
      t.message,
      `${message.channel} (${day(message.sentAt)})`,
      message.name,
    ]);
  for (const event of events)
    rows.push([t.event, day(event.startsAt), event.name]);

  return rowsToXlsxBase64(
    language === "ar" ? "بياناتي" : "My data",
    [t.section, t.item, t.value],
    rows
      .filter(([, , value]) => value !== null && value !== "")
      .map(([section, item, value]) => ({
        [t.section]: section,
        [t.item]: item,
        [t.value]: String(value),
      }))
  );
}

/**
 * Empties what identifies a person. Signed visits, samples and the audit trail cannot be
 * changed, and a customer who has bought something keeps the name on the invoices, because the
 * tax law asks for it, and the cheques they paid with stay in the accounts. Their addresses are refused for messages first, so an old list imported
 * later does not start them again.
 */
export async function erasePerson(
  tenantId: string,
  userId: number,
  person: Person
) {
  const { account, people } = await recordsOf(tenantId, person);
  return inCompanyLock(tenantId, async tx => {
    for (const contact of people)
      await recordDecision(
        {
          tenantId,
          contactId: contact.id,
          addresses: messageChannels.flatMap(channel => {
            const address = addressOf(contact, channel);
            return address ? [{ channel, address }] : [];
          }),
          decision: "withdrawn",
          source: "erasure",
          occurredAt: new Date(),
          createdBy: userId,
        },
        tx
      );
    const ids = people.map(contact => contact.id);
    if (ids.length) {
      await tx
        .update(contacts)
        .set({
          firstName: ERASED,
          lastName: "",
          title: null,
          email: null,
          phone: null,
          status: "archived",
        })
        .where(and(eq(contacts.tenantId, tenantId), inArray(contacts.id, ids)));
      const deliveries = and(
        eq(campaignDeliveries.tenantId, tenantId),
        inArray(campaignDeliveries.contactId, ids)
      );
      await tx
        .update(campaignDeliveries)
        .set({ status: "cancelled" })
        .where(and(deliveries, eq(campaignDeliveries.status, "queued")));
      await tx
        .update(campaignDeliveries)
        .set({ recipient: "" })
        .where(deliveries);
    }
    // A manager may have typed the name in a question about the company's data.
    const names = [
      account?.name ?? "",
      ...people.map(row => `${row.firstName} ${row.lastName}`),
    ]
      .map(name => name.trim())
      .filter(name => name.length > 2);
    if (names.length)
      await tx
        .update(analyticsQueries)
        .set({ question: ERASED })
        .where(
          and(
            eq(analyticsQueries.tenantId, tenantId),
            or(
              ...names.map(name =>
                like(analyticsQueries.question, containing(name))
              )
            )
          )
        );
    if (!account) return { nameKept: false };

    const [sold] = await tx
      .select({ id: salesOrders.id })
      .from(salesOrders)
      .where(
        and(
          eq(salesOrders.tenantId, tenantId),
          eq(salesOrders.accountId, account.id)
        )
      )
      .limit(1);
    await tx
      .update(accounts)
      .set({
        ...(sold ? {} : { name: ERASED, externalReference: null, specialty: null }),
        email: null,
        phone: null,
        address: null,
        latitude: null,
        longitude: null,
        status: "archived",
      })
      .where(and(eq(accounts.tenantId, tenantId), eq(accounts.id, account.id)));
    if (!sold)
      await tx
        .update(accountTaxDetails)
        .set({
          registrationId: null,
          legalName: ERASED,
          governorate: ERASED,
          city: ERASED,
          street: ERASED,
          buildingNumber: ERASED,
        })
        .where(eq(accountTaxDetails.accountId, account.id));
    // The visit zone around the customer repeats their name and place.
    await tx
      .update(geofences)
      .set({ name: ERASED, latitude: "0", longitude: "0", status: "inactive" })
      .where(
        and(eq(geofences.tenantId, tenantId), eq(geofences.accountId, account.id))
      );
    await tx
      .update(plannedVisits)
      .set({ status: "skipped" })
      .where(
        and(
          eq(plannedVisits.tenantId, tenantId),
          eq(plannedVisits.accountId, account.id),
          eq(plannedVisits.status, "planned")
        )
      );
    // What someone planned to talk about may say something about the person.
    await tx
      .update(plannedVisits)
      .set({ objective: null })
      .where(
        and(
          eq(plannedVisits.tenantId, tenantId),
          eq(plannedVisits.accountId, account.id)
        )
      );
    await tx
      .update(visitProposalLines)
      .set({ objective: null, removedAt: new Date() })
      .where(
        and(
          eq(visitProposalLines.tenantId, tenantId),
          eq(visitProposalLines.accountId, account.id)
        )
      );
    await tx
      .update(collectionFollowUps)
      .set({ note: ERASED })
      .where(
        and(
          eq(collectionFollowUps.tenantId, tenantId),
          eq(collectionFollowUps.accountId, account.id)
        )
      );
    // The link and the hash stay, so a later file does not bring the name back.
    await tx
      .update(distributorNames)
      .set({ name: ERASED, code: null })
      .where(
        and(
          eq(distributorNames.tenantId, tenantId),
          eq(distributorNames.accountId, account.id)
        )
      );
    await tx
      .update(aiNextBestActions)
      .set({ recommendation: ERASED, status: "dismissed" })
      .where(
        and(
          eq(aiNextBestActions.tenantId, tenantId),
          eq(aiNextBestActions.accountId, account.id)
        )
      );
    await tx
      .update(aiCallAssistDrafts)
      .set({ structuredDraft: {}, status: "discarded" })
      .where(
        and(
          eq(aiCallAssistDrafts.tenantId, tenantId),
          eq(aiCallAssistDrafts.accountId, account.id)
        )
      );
    return { nameKept: Boolean(sold) };
  });
}
