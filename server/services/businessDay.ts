const cairo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });

/** The calendar day in Egypt, as YYYY-MM-DD; the books are kept in Egyptian days. */
export const businessDay = (moment = new Date()) => cairo.format(moment);

export const nextDay = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};
