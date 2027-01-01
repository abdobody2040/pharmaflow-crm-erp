import type { SampleLot, SampleReceipt } from "../../shared/samples";

export type VisitPayload = {
  accountId: string;
  accountName: string;
  plannedVisitId?: string;
  objective: string;
  productsDiscussed: string[];
  nextSteps?: string;
  /** ISO text, because the phone stores the visit as JSON. */
  occurredAt: string;
  samples?: SampleLot[];
  receipt?: SampleReceipt;
};

export type VisitForm = {
  objective: string;
  products: string;
  nextSteps: string;
  /** "2026-12-30", so a form left open past midnight keeps the day it shows. */
  day: string;
  time: string;
};

export type VisitProblem =
  | "needObjective"
  | "needProducts"
  | "productTooLong"
  | "badTime"
  | "futureTime";

const two = (value: number) => String(value).padStart(2, "0");
export const clock = (date: Date) =>
  `${two(date.getHours())}:${two(date.getMinutes())}`;

export const dayOf = (date: Date) =>
  `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
export function dayBefore(date: Date) {
  const before = new Date(date);
  before.setDate(before.getDate() - 1);
  return dayOf(before);
}

export function splitProducts(text: string): string[] {
  const names = text
    .split(/[,،\n]/)
    .map(name => name.trim())
    .filter(Boolean);
  return [...new Set(names)];
}

/** Adds the product, or takes it out when it is already there. */
export function toggleProduct(text: string, name: string): string {
  const names = splitProducts(text);
  return (
    names.includes(name)
      ? names.filter(item => item !== name)
      : [...names, name]
  ).join(", ");
}

const latinDigits = (text: string) =>
  text.replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));

export function visitTime(day: string, time: string): Date | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(latinDigits(time.trim()));
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date, Number(match[1]), Number(match[2]));
}

/** The same limits as the server, so a visit saved without a connection is accepted later. */
export function readVisitForm(
  form: VisitForm,
  account: { accountId: string; accountName: string; plannedVisitId?: string },
  now: Date
): { visit: VisitPayload } | { problem: VisitProblem } {
  const objective = form.objective.trim();
  const productsDiscussed = splitProducts(form.products);
  const occurredAt = visitTime(form.day, form.time);
  if (objective.length < 2) return { problem: "needObjective" };
  if (!productsDiscussed.length || productsDiscussed.length > 40)
    return { problem: "needProducts" };
  if (productsDiscussed.some(name => name.length > 120))
    return { problem: "productTooLong" };
  if (!occurredAt) return { problem: "badTime" };
  if (occurredAt > now) return { problem: "futureTime" };
  return {
    visit: {
      ...account,
      objective,
      productsDiscussed,
      nextSteps: form.nextSteps.trim() || undefined,
      occurredAt: occurredAt.toISOString(),
    },
  };
}

/** Arabic is written with and without hamza, dots and marks, so a search ignores them. */
export const searchable = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
