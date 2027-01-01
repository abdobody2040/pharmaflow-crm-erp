import * as SQLite from "expo-sqlite";
import type { OfflineCopy } from "./api";
import type { Operation, QueuedItem, QueueStore } from "./queue";
import type { VisitPayload } from "./visit";

const db = SQLite.openDatabaseSync("pharmaflow-rep.db");
const DAY = 86_400_000;

// Runs on import, because location updates can start the app without its screens.
db.execSync(`
  CREATE TABLE IF NOT EXISTS outbox (
    id TEXT PRIMARY KEY NOT NULL,
    owner TEXT NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    reason TEXT,
    sentAt TEXT
  );
  CREATE TABLE IF NOT EXISTS offline_copy (
    owner TEXT PRIMARY KEY NOT NULL,
    payload TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );
`);

export type SavedVisit = {
  id: string;
  visit: VisitPayload;
  state: "pending" | "refused" | "sent";
  reason: string | null;
  sentAt: string | null;
};

export function enqueue(
  owner: string,
  type: Operation,
  id: string,
  payload: unknown
) {
  // A refused visit is corrected under the same id, so it can never be saved twice.
  db.runSync(
    `INSERT INTO outbox (id, owner, type, payload, createdAt) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET payload = excluded.payload, state = 'pending', reason = NULL
     WHERE outbox.state = 'refused'`,
    id,
    owner,
    type,
    JSON.stringify(payload),
    new Date().toISOString()
  );
}

export const queueFor = (owner: string): QueueStore => ({
  pending: () =>
    db.getAllSync<QueuedItem>(
      `SELECT id, type, payload FROM outbox WHERE owner = ? AND state = 'pending'
       ORDER BY type = 'visit' DESC, createdAt, rowid`,
      owner
    ),
  sent: item =>
    item.type === "visit"
      ? db.runSync(
          "UPDATE outbox SET state = 'sent', reason = NULL, sentAt = ? WHERE id = ?",
          new Date().toISOString(),
          item.id
        )
      : remove(item.id),
  failed: (item, reason) =>
    db.runSync("UPDATE outbox SET reason = ? WHERE id = ?", reason, item.id),
  refused: (item, reason) =>
    item.type === "visit"
      ? db.runSync(
          "UPDATE outbox SET state = 'refused', reason = ? WHERE id = ?",
          reason,
          item.id
        )
      : // Nobody can correct a location point.
        remove(item.id),
});

export const remove = (id: string) =>
  db.runSync("DELETE FROM outbox WHERE id = ?", id);

export const retry = (id: string) =>
  db.runSync(
    "UPDATE outbox SET state = 'pending', reason = NULL WHERE id = ? AND state = 'refused'",
    id
  );

export const isWaiting = (owner: string, type: Operation) =>
  queueFor(owner)
    .pending()
    .some(item => item.type === type);

/** Unsent visits stay until they are sent. Sent ones stay for a week, as a receipt. */
export function savedVisits(owner: string): SavedVisit[] {
  const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
  db.runSync(
    `DELETE FROM outbox WHERE sentAt < ? OR (type <> 'visit' AND createdAt < ?)`,
    weekAgo,
    weekAgo
  );
  return db
    .getAllSync<Omit<SavedVisit, "visit"> & { payload: string }>(
      "SELECT id, payload, state, reason, sentAt FROM outbox WHERE owner = ? AND type = 'visit' ORDER BY createdAt DESC",
      owner
    )
    .map(({ payload, ...row }) => ({ ...row, visit: JSON.parse(payload) }));
}

export function writeOfflineCopy(owner: string, copy: OfflineCopy) {
  db.runSync(
    "INSERT OR REPLACE INTO offline_copy (owner, payload, updatedAt) VALUES (?, ?, ?)",
    owner,
    JSON.stringify(copy),
    new Date().toISOString()
  );
}

export function readOfflineCopy(
  owner: string
): { copy: OfflineCopy; updatedAt: string } | null {
  const row = db.getFirstSync<{ payload: string; updatedAt: string }>(
    "SELECT payload, updatedAt FROM offline_copy WHERE owner = ?",
    owner
  );
  return row && { copy: JSON.parse(row.payload), updatedAt: row.updatedAt };
}

/** The customer list leaves the phone with its owner; unsent visits do not. */
export const clearOfflineCopies = () => db.runSync("DELETE FROM offline_copy");
