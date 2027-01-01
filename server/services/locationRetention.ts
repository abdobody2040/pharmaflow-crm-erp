import { sql } from "drizzle-orm";
import { appendAuditEvent, getDb } from "../db";

const SIX_HOURS = 6 * 60 * 60_000;

/**
 * Empties the coordinates that representatives agreed to share for a limited time. The rows
 * stay, because attendance and geofence records point to them and the application's database
 * user cannot delete.
 */
export async function clearExpiredLocations() {
  const db = await getDb();
  if (!db) return;
  const [rows] = (await db.execute(sql`
    SELECT DISTINCT l.tenantId FROM repLocationEvents l
      JOIN repShifts s ON s.id = l.shiftId
      JOIN repLocationConsents c ON c.id = s.consentId
    WHERE l.latitude IS NOT NULL
      AND l.capturedAt < NOW() - INTERVAL c.retentionDays DAY`)) as unknown as [
    Array<{ tenantId: string }>,
  ];
  for (const { tenantId } of rows) {
    // Attendance first: it is found through the locations that still have to be emptied.
    await db.execute(sql`
      UPDATE attendanceRecords a
        JOIN repLocationEvents l ON l.id = a.locationEventId
        JOIN repShifts s ON s.id = l.shiftId
        JOIN repLocationConsents c ON c.id = s.consentId
      SET a.latitude = NULL, a.longitude = NULL
      WHERE l.tenantId = ${tenantId} AND l.latitude IS NOT NULL
        AND l.capturedAt < NOW() - INTERVAL c.retentionDays DAY`);
    const [{ affectedRows }] = (await db.execute(sql`
      UPDATE repLocationEvents l
        JOIN repShifts s ON s.id = l.shiftId
        JOIN repLocationConsents c ON c.id = s.consentId
      SET l.latitude = NULL, l.longitude = NULL
      WHERE l.tenantId = ${tenantId} AND l.latitude IS NOT NULL
        AND l.capturedAt < NOW() - INTERVAL c.retentionDays DAY`)) as unknown as [
      { affectedRows: number },
    ];
    await appendAuditEvent({
      tenantId,
      actorUserId: null,
      entityType: "rep_location_event",
      entityId: tenantId,
      eventType: "privacy.locations_cleared",
      operation: "status_change",
      oldValue: null,
      newValue: { count: affectedRows },
      reason: "The period the representatives agreed to is over",
    });
  }
}

export function startLocationCleanup() {
  const run = () =>
    void clearExpiredLocations().catch(error =>
      console.error("[Location cleanup]", error)
    );
  run();
  setInterval(run, SIX_HOURS).unref();
}
