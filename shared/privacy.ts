export const messageChannels = ["email", "sms", "whatsapp"] as const;
export type MessageChannel = (typeof messageChannels)[number];

export const consentDecisions = ["granted", "withdrawn"] as const;
export type ConsentDecision = (typeof consentDecisions)[number];

/** The last two are written by the system, not chosen by an employee. */
export const staffConsentSources = [
  "signed_form",
  "in_person",
  "phone",
  "email",
  "website",
] as const;
export const consentSources = [
  ...staffConsentSources,
  "message_link",
  "erasure",
] as const;

export const dataRequestTypes = [
  "access",
  "correction",
  "erasure",
  "objection",
] as const;
export const dataRequestStatuses = ["open", "completed", "refused"] as const;

/** Law 151 of 2020, article 32: the answer is due within six working days. */
export const ANSWER_WORKING_DAYS = 6;
/** Executive regulations: the authority within 72 hours, then the people within 3 working days. */
export const AUTHORITY_NOTICE_HOURS = 72;
export const PEOPLE_NOTICE_WORKING_DAYS = 3;

/** Counts Sunday to Thursday. Public holidays are not known here, so the result is never late. */
export function addWorkingDays(day: string, count: number) {
  const date = new Date(`${day}T00:00:00Z`);
  for (let left = count; left > 0; ) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (![5, 6].includes(date.getUTCDay())) left -= 1;
  }
  return date.toISOString().slice(0, 10);
}

/** The calendar day in Egypt, where the legal periods are counted. */
export const egyptDay = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(date);
