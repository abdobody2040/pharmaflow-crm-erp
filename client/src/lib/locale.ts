export type DateLike = Date | string | number | null | undefined;

// Western digits in both languages: product names, phones and codes use them too.
function activeLocale() {
  if (typeof document === "undefined") return "en-US";
  return document.documentElement.lang === "ar" ? "ar-EG-u-nu-latn" : "en-US";
}

// Arabic dates carry right-to-left marks. Isolated, they can sit beside a Latin
// product name or batch number without their digits swapping places.
function isolate(text: string) {
  return activeLocale() === "en-US" ? text : `\u2068${text}\u2069`;
}

function asDate(value: DateLike) {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(
  value: DateLike,
  options: Intl.DateTimeFormatOptions = {}
) {
  const date = asDate(value);
  return date
    ? isolate(
        new Intl.DateTimeFormat(activeLocale(), {
          dateStyle: "medium",
          ...options,
        }).format(date)
      )
    : "—";
}

/** The month of a calendar day written as YYYY-MM-DD. */
export function formatMonth(day: string) {
  return isolate(
    new Intl.DateTimeFormat(activeLocale(), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(day))
  );
}

export function formatDateTime(
  value: DateLike,
  options: Intl.DateTimeFormatOptions = {}
) {
  const date = asDate(value);
  return date
    ? isolate(
        new Intl.DateTimeFormat(activeLocale(), {
          dateStyle: "medium",
          timeStyle: "short",
          ...options,
        }).format(date)
      )
    : "—";
}

export function formatTime(
  value: DateLike,
  options: Intl.DateTimeFormatOptions = {}
) {
  const date = asDate(value);
  return date
    ? isolate(
        new Intl.DateTimeFormat(activeLocale(), {
          hour: "2-digit",
          minute: "2-digit",
          ...options,
        }).format(date)
      )
    : "—";
}

export function formatNumber(
  value: number | string | null | undefined,
  options: Intl.NumberFormatOptions = {}
) {
  const numeric = Number(value);
  return Number.isFinite(numeric)
    ? new Intl.NumberFormat(activeLocale(), {
        maximumFractionDigits: 2,
        ...options,
      }).format(numeric)
    : "—";
}

export function formatCurrency(
  value: number | string | null | undefined,
  currency: string
) {
  const numeric = Number(value);
  return Number.isFinite(numeric)
    ? new Intl.NumberFormat(activeLocale(), {
        style: "currency",
        currency,
        maximumFractionDigits: 2,
      }).format(numeric)
    : "—";
}

/** An amount without a currency symbol, always with two decimals. */
export function formatMoney(value: number | string | null | undefined) {
  return formatNumber(value, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
