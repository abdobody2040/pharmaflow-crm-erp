import { ApiError } from "./transport";

/** Visits and tracking are kept on the phone first and sent from there, in this order. */
export type Operation = "visit" | "location" | "shift_stop";
export type QueuedItem = { id: string; type: Operation; payload: string };

export type QueueStore = {
  /** Waiting items, visits first, each kind oldest first. */
  pending(): QueuedItem[];
  sent(item: QueuedItem): void;
  /** Stays in the queue and is tried again later. */
  failed(item: QueuedItem, reason: string): void;
  /** The server will never accept it as it is, so trying again is up to the representative. */
  refused(item: QueuedItem, reason: string): void;
};

export type SyncResult = "done" | "offline" | "signed-out";

const refusedStatuses = [400, 404, 409, 413, 422];
const unreachableStatuses = [0, 429, 502, 503, 504];

export async function sendQueue(
  store: QueueStore,
  send: (item: QueuedItem) => Promise<unknown>
): Promise<SyncResult> {
  const tried = new Set<string>();
  while (true) {
    // Read again after each round, because a visit may be saved while this runs.
    const items = store.pending().filter(item => !tried.has(item.id));
    if (!items.length) return "done";
    for (const item of items) {
      tried.add(item.id);
      try {
        await send(item);
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        const reason = error instanceof Error ? error.message : String(error);
        if (status === 401) return "signed-out";
        if (unreachableStatuses.includes(status)) {
          store.failed(item, reason);
          return "offline";
        }
        // One bad record must not hold back the others.
        if (refusedStatuses.includes(status)) store.refused(item, reason);
        else store.failed(item, reason);
        continue;
      }
      store.sent(item);
    }
  }
}
