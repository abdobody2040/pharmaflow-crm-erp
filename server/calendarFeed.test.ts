import { describe, expect, it } from "vitest";
import { visitCalendar } from "./services/calendarFeed";

const visit = {
  id: "visit-a",
  accountName: "د. أحمد فؤاد ".repeat(8).trim(),
  address: "1, Main; St\\2",
  objective: "First\r\nBEGIN:VEVENT",
  plannedStartAt: new Date("2026-12-30T08:00:00Z"),
  plannedEndAt: null,
  updatedAt: new Date("2026-12-29T08:00:00Z"),
};

describe("calendar of planned visits", () => {
  const text = visitCalendar([visit]);

  it("writes times in UTC, half an hour long when no end is planned", () => {
    expect(text).toContain("DTSTART:20261230T080000Z\r\n");
    expect(text).toContain("DTEND:20261230T083000Z\r\n");
  });

  it("keeps lines within 75 bytes without breaking Arabic letters", () => {
    for (const line of text.split("\r\n"))
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(text.replace(/\r\n /g, "")).toContain(
      `SUMMARY:${visit.accountName}`
    );
  });

  it("does not let a visit's text add calendar lines", () => {
    expect(text).toContain("DESCRIPTION:First\\nBEGIN:VEVENT\r\n");
    expect(text).toContain("LOCATION:1\\, Main\\; St\\\\2\r\n");
    expect(text.match(/^BEGIN:VEVENT/gm)).toHaveLength(1);
  });
});
