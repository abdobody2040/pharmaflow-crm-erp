const DAY = 86_400_000;
const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });
const clockFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo",
  hour: "2-digit",
  hourCycle: "h23",
});

/** The calendar day in Egypt, as "2026-12-30". */
export const cairoDay = (date: Date) => dayFormat.format(date);

export const addDays = (day: string, count: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY)
    .toISOString()
    .slice(0, 10);

/** The first moment of a day in Egypt, which is two or three hours ahead of UTC. */
export function cairoDayStart(day: string): Date {
  const midnightUtc = Date.parse(`${day}T00:00:00Z`);
  for (const offset of [3, 2]) {
    const start = new Date(midnightUtc - offset * 3_600_000);
    if (cairoDay(start) === day && Number(clockFormat.format(start)) < 2)
      return start;
  }
  return new Date(midnightUtc - 2 * 3_600_000);
}
