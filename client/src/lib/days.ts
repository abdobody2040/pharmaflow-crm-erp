/** The local calendar day, not the UTC one, as YYYY-MM-DD. */
export function isoDay(daysFromNow = 0) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return localDay(date);
}

export const localDay = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);

/** Noon, so the day does not change when it is shown in another time zone. */
export const atNoon = (day: string) => `${day}T12:00:00`;
