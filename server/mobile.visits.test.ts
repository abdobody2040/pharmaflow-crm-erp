import { describe, expect, it } from "vitest";
import {
  sendQueue,
  type QueuedItem,
  type QueueStore,
} from "../mobile/src/queue";
import { ApiError } from "../mobile/src/transport";
import {
  dayBefore,
  dayOf,
  readVisitForm,
  searchable,
  splitProducts,
  toggleProduct,
} from "../mobile/src/visit";

const visit = (id: string): QueuedItem => ({
  id,
  type: "visit",
  payload: "{}",
});

function queue(...waiting: QueuedItem[]) {
  const log: string[] = [];
  const drop = (id: string) =>
    waiting.splice(
      waiting.findIndex(item => item.id === id),
      1
    );
  const store: QueueStore = {
    pending: () => [...waiting],
    sent: ({ id }) => (drop(id), void log.push(`sent ${id}`)),
    failed: ({ id }) => void log.push(`failed ${id}`),
    refused: ({ id }) => (drop(id), void log.push(`refused ${id}`)),
  };
  return { store, log, waiting };
}
const answers =
  (statuses: Record<string, number>) => async (item: QueuedItem) => {
    if (item.id in statuses) throw new ApiError("no", statuses[item.id]);
  };

describe("mobile visit queue", () => {
  it("stops at a lost connection and keeps everything that was not sent", async () => {
    const { store, log, waiting } = queue(visit("a"), visit("b"), visit("c"));
    expect(await sendQueue(store, answers({ b: 0 }))).toBe("offline");
    expect(log).toEqual(["sent a", "failed b"]);
    expect(waiting.map(item => item.id)).toEqual(["b", "c"]);
  });

  it("keeps the queue when the session ended", async () => {
    const { store, log, waiting } = queue(visit("a"));
    expect(await sendQueue(store, answers({ a: 401 }))).toBe("signed-out");
    expect(log).toEqual([]);
    expect(waiting).toHaveLength(1);
  });

  it("does not let one bad visit hold back the others", async () => {
    const { store, log, waiting } = queue(visit("a"), visit("b"), visit("c"));
    expect(await sendQueue(store, answers({ a: 400, b: 500 }))).toBe("done");
    expect(log).toEqual(["refused a", "failed b", "sent c"]);
    expect(waiting.map(item => item.id)).toEqual(["b"]);
  });

  it("sends a visit saved while it runs", async () => {
    const { store, log, waiting } = queue(visit("a"));
    await sendQueue(store, async ({ id }) => {
      if (id === "a") waiting.push(visit("b"));
    });
    expect(log).toEqual(["sent a", "sent b"]);
  });
});

describe("mobile visit form", () => {
  const now = new Date(2026, 11, 30, 14, 0);
  const target = { accountId: "a", accountName: "Dr. A" };
  const form = {
    objective: " Follow up ",
    products: "Cardio، Panadol, Cardio",
    nextSteps: "",
    day: dayOf(now),
    time: "13:45",
  };

  it("reads products, day and time", () => {
    expect(readVisitForm(form, target, now)).toEqual({
      visit: {
        ...target,
        objective: "Follow up",
        productsDiscussed: ["Cardio", "Panadol"],
        nextSteps: undefined,
        occurredAt: new Date(2026, 11, 30, 13, 45).toISOString(),
      },
    });
    expect(
      readVisitForm(
        { ...form, day: dayBefore(now), time: "٢٣:٠٠" },
        target,
        now
      )
    ).toMatchObject({
      visit: { occurredAt: new Date(2026, 11, 29, 23, 0).toISOString() },
    });
  });

  it("stops what the server would refuse", () => {
    const problem = (change: Partial<typeof form>) =>
      readVisitForm({ ...form, ...change }, target, now);
    expect(problem({ objective: "x" })).toEqual({ problem: "needObjective" });
    expect(problem({ products: " , " })).toEqual({ problem: "needProducts" });
    expect(problem({ products: "x".repeat(121) })).toEqual({
      problem: "productTooLong",
    });
    expect(problem({ time: "25:00" })).toEqual({ problem: "badTime" });
    expect(problem({ time: "14:01" })).toEqual({ problem: "futureTime" });
  });

  it("adds and removes products, and finds Arabic names however they are typed", () => {
    expect(splitProducts(toggleProduct("Cardio", "Panadol"))).toEqual([
      "Cardio",
      "Panadol",
    ]);
    expect(toggleProduct("Cardio, Panadol", "Cardio")).toBe("Panadol");
    expect(searchable("أحمد مُصطفى")).toBe(searchable("احمد مصطفي"));
  });
});
