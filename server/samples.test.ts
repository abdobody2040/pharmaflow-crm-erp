import { describe, expect, it } from "vitest";
import {
  addPoint,
  availableLots,
  emptySampleForm,
  lotKey,
  lotsInForm,
  readSampleForm,
  remainingFor,
  sampleFormFrom,
  withQuantity,
  type SampleBag,
  type SampleForm,
} from "../shared/samples";
import { exceedsLimit } from "./services/samples";

const lot = (lotNumber: string, expiryDate: string, quantity: number) => ({
  productName: "Cardio",
  lotNumber,
  expiryDate,
  quantity,
});
const early = lot("L1", "2027-01-31", 3);
const late = lot("L2", "2027-06-30", 10);
const bag: SampleBag = {
  held: [lot("OLD", "2026-12-30", 5), early, late],
  limits: [
    { productName: "", maxQuantity: 9, periodDays: 90 },
    { productName: "Cardio", maxQuantity: 4, periodDays: 30 },
  ],
  given: [{ accountId: "a", productName: "Cardio", quantity: 1 }],
  signatureRequired: true,
};
const drawn = [Array.from({ length: 20 }, (_, index) => index * 10)];
const now = new Date("2026-12-30T10:00:00Z");
const read = (
  form: SampleForm,
  change: Partial<Parameters<typeof readSampleForm>[1]> = {}
) =>
  readSampleForm(form, {
    bag,
    unsent: [],
    accountId: "a",
    day: "2026-12-30",
    language: "ar",
    now,
    ...change,
  });
const giving = (quantity: string, of = late): SampleForm => ({
  quantities: { [lotKey(of)]: quantity },
  signerName: "Dr. Hala",
  strokes: drawn,
});

describe("samples in the visit form", () => {
  it("offers what is held, without expired batches and what unsent visits took", () => {
    const unsent = [{ accountId: "b", samples: [{ ...early, quantity: 3 }] }];
    expect(availableLots(bag, unsent, "2026-12-30")).toEqual([late]);
    expect(read(giving("1", early), { unsent })).toMatchObject({
      problem: "notHeld",
    });
  });

  it("counts unsent visits to the same customer against the limit", () => {
    expect(remainingFor(bag, [], "a", "Cardio")).toBe(3);
    expect(remainingFor(bag, [], "b", "Cardio")).toBe(4);
    expect(remainingFor(bag, [], "b", "Panadol")).toBe(9);
    const unsent = [{ accountId: "a", samples: [{ ...late, quantity: 2 }] }];
    expect(remainingFor(bag, unsent, "a", "Cardio")).toBe(1);
    expect(read(giving("2"), { unsent })).toEqual({
      problem: "overLimit",
      productName: "Cardio",
    });
  });

  it("adds up the batches of one product before comparing with the limit", () => {
    const both = {
      ...giving("2"),
      quantities: { [lotKey(early)]: "2", [lotKey(late)]: "2" },
    };
    expect(read(both)).toMatchObject({ problem: "overLimit" });
  });

  it("asks for a signature and a name, and clears it when a quantity changes", () => {
    const form = giving("٢");
    expect(read(form)).toEqual({
      samples: [{ ...late, quantity: 2 }],
      receipt: {
        signerName: "Dr. Hala",
        language: "ar",
        strokes: drawn,
        signedAt: now.toISOString(),
      },
    });
    expect(read({ ...form, signerName: " " })).toEqual({
      problem: "needSigner",
    });
    expect(read(withQuantity(form, late, "3"))).toEqual({
      problem: "needSignature",
    });
    expect(read({ ...form, strokes: [[1, 1]] })).toEqual({
      problem: "needSignature",
    });
    const optional = { ...bag, signatureRequired: false };
    expect(read({ ...form, strokes: [] }, { bag: optional })).toEqual({
      samples: [{ ...late, quantity: 2 }],
    });
  });

  it("refuses odd quantities and leaves a visit without samples alone", () => {
    for (const text of ["-1", "1.5", "x"])
      expect(read(giving(text))).toMatchObject({ problem: "badQuantity" });
    expect(read(giving("0"))).toEqual({});
    expect(read(emptySampleForm())).toEqual({});
  });

  it("fills the form again from a refused visit", () => {
    const sent = read(giving("2"));
    if ("problem" in sent) throw new Error(sent.problem);
    expect(read(sampleFormFrom(sent.samples, sent.receipt))).toEqual(sent);
  });

  it("still lists a typed batch that is gone, so it can be cleared", () => {
    const gone = lot("GONE", "2027-01-31", 0);
    const form = giving("1", gone);
    expect(lotsInForm([early], form)).toEqual([early, gone]);
    expect(lotsInForm([early], withQuantity(form, gone, ""))).toEqual([early]);
  });

  it("keeps the drawing inside its surface and skips points too close to see", () => {
    expect(addPoint([], -5, 900)).toEqual([0, 400]);
    expect(addPoint([10, 10], 12, 12)).toEqual([10, 10]);
    expect(addPoint([10, 10], 30, 10)).toEqual([10, 10, 30, 10]);
  });
});

describe("sample limit on the server", () => {
  const rule = { maxQuantity: 4, periodDays: 30 };
  const on = (day: number, quantity: number) => ({
    at: new Date(Date.UTC(2026, 0, day)),
    quantity,
  });
  it("counts any 30 days around the visit", () => {
    expect(exceedsLimit([on(1, 3)], on(30, 2), rule)).toBe(true);
    expect(exceedsLimit([on(1, 3)], on(31, 2), rule)).toBe(false);
    expect(exceedsLimit([on(1, 3)], on(20, 1), rule)).toBe(false);
    expect(exceedsLimit([], on(1, 5), rule)).toBe(true);
  });
  it("counts visits that were sent before an earlier one", () => {
    expect(exceedsLimit([on(20, 4)], on(1, 1), rule)).toBe(true);
    expect(exceedsLimit([on(31, 4)], on(1, 1), rule)).toBe(false);
    // Two separate periods, each within the limit.
    expect(exceedsLimit([on(1, 2), on(50, 2)], on(25, 2), rule)).toBe(false);
  });
});
