/**
 * What the visit form checks before samples are handed over. The web screens and the mobile
 * app both use it, and it needs no connection. This file must not import any package,
 * because the mobile app has its own.
 */
export type SampleLot = {
  productName: string;
  lotNumber: string;
  /** "2027-01-31" */
  expiryDate: string;
  quantity: number;
};
export type SampleLimit = {
  /** Empty means every product that has no limit of its own. */
  productName: string;
  maxQuantity: number;
  periodDays: number;
};
export type SampleBag = {
  held: SampleLot[];
  limits: SampleLimit[];
  /** What each customer already received in the period of its limit. */
  given: { accountId: string; productName: string; quantity: number }[];
  signatureRequired: boolean;
};
/** Samples of a visit that the bag does not count yet. */
export type UnsentSamples = { accountId?: string; samples?: SampleLot[] };

export type SampleReceipt = {
  signerName: string;
  language: "ar" | "en";
  strokes: number[][];
  /** ISO text, because unsent visits are stored as JSON. */
  signedAt: string;
};
/** Quantities are kept as typed, by batch. */
export type SampleForm = {
  quantities: Record<string, string>;
  signerName: string;
  strokes: number[][];
};
export type SampleProblem =
  "badQuantity" | "notHeld" | "overLimit" | "needSigner" | "needSignature";

export const receiptStatements = {
  en: "I received the samples listed here.",
  ar: "استلمت العينات المذكورة هنا.",
} as const;

/** Signatures are drawn on a surface of this size, whatever the size of the screen. */
export const signatureSize = { width: 1000, height: 400 };
const MIN_DISTANCE = 6;
/** A tap or a dot is not a signature. */
const MIN_POINTS = 8;

/** Adds a point to a line unless it is too close to the last one to be seen. */
export function addPoint(line: number[], x: number, y: number): number[] {
  const within = (value: number, max: number) =>
    Math.round(Math.min(Math.max(value, 0), max));
  const next = [
    within(x, signatureSize.width),
    within(y, signatureSize.height),
  ];
  const [lastX, lastY] = line.slice(-2);
  return line.length &&
    Math.hypot(next[0] - lastX, next[1] - lastY) < MIN_DISTANCE
    ? line
    : [...line, ...next];
}

const drawnLines = (strokes: number[][]) =>
  strokes.filter(line => line.length >= 4);
export const isSigned = (strokes: number[][]) =>
  drawnLines(strokes).flat().length >= MIN_POINTS * 2;

export const lotKey = (lot: Omit<SampleLot, "quantity">) =>
  JSON.stringify([lot.productName, lot.lotNumber, lot.expiryDate]);

export const limitFor = (limits: SampleLimit[], productName: string) =>
  limits.find(limit => limit.productName === productName) ??
  limits.find(limit => limit.productName === "");

const total = (rows: { quantity: number }[]) =>
  rows.reduce((sum, row) => sum + row.quantity, 0);

/** Batches that can be handed over on this day, less what unsent visits already took. */
export function availableLots(
  bag: SampleBag,
  unsent: UnsentSamples[],
  day: string
): SampleLot[] {
  const taken = unsent.flatMap(visit => visit.samples ?? []);
  return bag.held
    .filter(lot => lot.expiryDate > day)
    .map(lot => ({
      ...lot,
      quantity:
        lot.quantity -
        total(taken.filter(other => lotKey(other) === lotKey(lot))),
    }))
    .filter(lot => lot.quantity > 0);
}

/**
 * The batches to show in the form. One that is typed in but no longer available stays listed
 * with nothing left, so its quantity can be cleared.
 */
export function lotsInForm(available: SampleLot[], form: SampleForm) {
  const shown = new Set(available.map(lotKey));
  const gone = Object.entries(form.quantities)
    .filter(([key, text]) => text.trim() && !shown.has(key))
    .map(([key]): SampleLot => {
      const [productName, lotNumber, expiryDate] = JSON.parse(key);
      return { productName, lotNumber, expiryDate, quantity: 0 };
    });
  return [...available, ...gone];
}

/** How many more units the customer may receive, or null when there is no limit. */
export function remainingFor(
  bag: SampleBag,
  unsent: UnsentSamples[],
  accountId: string,
  productName: string
): number | null {
  const limit = limitFor(bag.limits, productName);
  if (!limit) return null;
  const ofProduct = (row: { productName: string }) =>
    row.productName === productName;
  const given =
    total(
      bag.given.filter(row => row.accountId === accountId && ofProduct(row))
    ) +
    total(
      unsent
        .filter(visit => visit.accountId === accountId)
        .flatMap(visit => visit.samples ?? [])
        .filter(ofProduct)
    );
  return Math.max(0, limit.maxQuantity - given);
}

export const emptySampleForm = (signerName = ""): SampleForm => ({
  quantities: {},
  signerName,
  strokes: [],
});

/** The doctor signs for what is listed, so a changed quantity needs a new signature. */
export const withQuantity = (
  form: SampleForm,
  lot: SampleLot,
  text: string
): SampleForm => ({
  ...form,
  quantities: { ...form.quantities, [lotKey(lot)]: text },
  strokes: [],
});

/** Arabic keyboards type Arabic digits. */
const latinDigits = (text: string) =>
  text.replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));

export const anySamples = (form: SampleForm) =>
  Object.values(form.quantities).some(
    text => text.trim() !== "" && Number(latinDigits(text)) !== 0
  );

export function readSampleForm(
  form: SampleForm,
  {
    bag,
    unsent,
    accountId,
    day,
    language,
    now,
  }: {
    bag: SampleBag;
    unsent: UnsentSamples[];
    accountId: string;
    day: string;
    language: "ar" | "en";
    now: Date;
  }
):
  | { samples?: SampleLot[]; receipt?: SampleReceipt }
  | { problem: SampleProblem; productName?: string } {
  if (!anySamples(form)) return {};
  const available = availableLots(bag, unsent, day);
  const samples: SampleLot[] = [];
  for (const [key, text] of Object.entries(form.quantities)) {
    const typed = latinDigits(text.trim());
    if (!typed || Number(typed) === 0) continue;
    const quantity = Number(typed);
    const [productName, lotNumber, expiryDate] = JSON.parse(key);
    if (!/^\d{1,6}$/.test(typed))
      return { problem: "badQuantity", productName };
    const lot = available.find(item => lotKey(item) === key);
    if (!lot || lot.quantity < quantity)
      return { problem: "notHeld", productName };
    samples.push({ productName, lotNumber, expiryDate, quantity });
  }
  for (const { productName } of samples) {
    const remaining = remainingFor(bag, unsent, accountId, productName);
    const wanted = total(
      samples.filter(lot => lot.productName === productName)
    );
    if (remaining !== null && wanted > remaining)
      return { problem: "overLimit", productName };
  }
  const signed = isSigned(form.strokes);
  const signerName = form.signerName.trim();
  if (!signed && (bag.signatureRequired || form.strokes.length))
    return { problem: "needSignature" };
  if (!signed) return { samples };
  if (signerName.length < 2) return { problem: "needSigner" };
  return {
    samples,
    receipt: {
      signerName,
      language,
      strokes: drawnLines(form.strokes),
      signedAt: now.toISOString(),
    },
  };
}

/** Fills the form again from a visit that has to be corrected. */
export const sampleFormFrom = (
  samples: SampleLot[] = [],
  receipt?: SampleReceipt
): SampleForm => ({
  quantities: Object.fromEntries(
    samples.map(lot => [lotKey(lot), String(lot.quantity)])
  ),
  signerName: receipt?.signerName ?? "",
  strokes: receipt?.strokes ?? [],
});
