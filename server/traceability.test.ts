import { describe, expect, it } from "vitest";
import {
  barcodeText,
  checkDigit,
  codeAddresses,
  epttsColumns,
  expiryDay,
  isGln,
  isSscc,
  makeSscc,
  normalGtin,
  readCode,
  readCodeList,
  separator,
  writtenCode,
} from "../shared/gs1";
import { csvFile, epcisFile, type FileEvent } from "./services/epttsFiles";

// Codes printed in the drug authority's own guides.
const gtin = "04065270805843";
const gln = "5413868000009";
const carton = "035045800000002012";
const pallet = "035045800000002111";
const pack = {
  gtin,
  serial: "B3-0001",
  lotNumber: "BATCH003",
  expiryDate: "2028-02-01",
};

describe("GS1 codes", () => {
  it("accepts the codes in the authority's guides and refuses a changed digit", () => {
    expect(normalGtin(gtin)).toBe(gtin);
    expect(normalGtin("04065270805844")).toBeNull();
    expect(isGln(gln)).toBe(true);
    expect(isGln("5413868000008")).toBe(false);
    expect(isSscc(carton)).toBe(true);
    expect(isSscc("035045800000002013")).toBe(false);
  });

  it("reads the product barcode of 13 digits as the same product", () => {
    expect(readCode("4065270805843")).toEqual({ type: "product", gtin });
  });

  it("reads a pack however the scanner sends it", () => {
    const expected = { type: "pack", ...pack };
    for (const text of [
      barcodeText(pack),
      `]d2${barcodeText(pack)}`,
      `]d2${separator}${barcodeText(pack)}`,
      barcodeText(pack).replace(separator, "|"),
      barcodeText(pack).replace(separator, "{GS}"),
      writtenCode(pack),
      `01${gtin}17280201` + `10BATCH003${separator}21B3-0001`,
    ])
      expect(readCode(text), text).toEqual(expected);
  });

  it("refuses a pack whose separator the scanner dropped", () => {
    expect(() => readCode(barcodeText(pack).replace(separator, ""))).toThrow(
      "drops the separator"
    );
  });

  it("refuses letters typed by an Arabic keyboard and unfinished scans", () => {
    for (const text of [
      "",
      "لا-0001",
      `01${gtin}21`,
      `01${gtin}21سيريال`,
      "99123",
    ])
      expect(() => readCode(text), text).toThrow("not complete");
  });

  it("reads carton labels", () => {
    for (const text of [
      carton,
      `00${carton}`,
      `(00)${carton}`,
      `]C100${carton}`,
    ])
      expect(readCode(text)).toEqual({ type: "container", sscc: carton });
  });

  it("takes day 00 as the last day of the month", () => {
    expect(expiryDay("280200")).toBe("2028-02-29");
    expect(expiryDay("281301")).toBeNull();
    expect(expiryDay("270230")).toBeNull();
  });

  it("numbers cartons without repeating", () => {
    const sscc = makeSscc("6221234", 1);
    expect(sscc).toHaveLength(18);
    expect(isSscc(sscc)).toBe(true);
    expect(makeSscc("6221234", 2)).not.toBe(sscc);
    expect(() => makeSscc("622123456789", 10_000)).toThrow("No carton numbers");
    expect(checkDigit("629104150021")).toBe("3");
  });
});

const made = new Date("2026-03-05T10:00:00.000Z");
const event = (values: Partial<FileEvent>): FileEvent => ({
  id: "0b0e7a52-3c55-4a30-8f2e-0a2b9c1d4e5f",
  kind: "commissioning",
  occurredAt: made,
  gln,
  toGln: null,
  imported: true,
  manufacturedOn: "2026-02-01",
  codes: [
    { type: "pack", ...pack, parent: null },
    { type: "container", sscc: carton, parent: null },
  ],
  ...values,
});
const packing = event({
  kind: "packing",
  occurredAt: new Date(made.getTime() + 1000),
  codes: [
    { type: "pack", ...pack, parent: carton },
    { type: "container", sscc: carton, parent: pallet },
  ],
});

describe("files for the drug authority", () => {
  it("writes the CSV rows as the guide shows them, oldest first", () => {
    expect(csvFile([packing, event({})]).split("\r\n")).toEqual([
      epttsColumns,
      `1,commissioning,2026-03-05T10:00:00.000Z,+02:00,${gln},${gln},(01)${gtin}(21)B3-0001,(10)BATCH003,I,2028-02-01T,2026-02-01T`,
      `2,commissioning,2026-03-05T10:00:00.000Z,+02:00,${gln},${gln},(00)${carton},,,,`,
      `3,packing,2026-03-05T10:00:01.000Z,+02:00,${gln},${gln},(01)${gtin}(21)B3-0001,(00)${carton},,,`,
      `4,packing,2026-03-05T10:00:01.000Z,+02:00,${gln},${gln},(00)${carton},(00)${pallet},,,`,
      "",
    ]);
  });

  it("uses Egypt's summer time and refuses more than five batches", () => {
    expect(
      csvFile([event({ occurredAt: new Date("2026-07-05T10:00:00Z") })])
    ).toContain(",+03:00,");
    const codes = Array.from({ length: 6 }, (_, index) => ({
      type: "pack" as const,
      ...pack,
      serial: `S${index}`,
      lotNumber: `L${index}`,
      parent: null,
    }));
    expect(() => csvFile([event({ codes })])).toThrow("at most 5 batches");
  });

  it("reads the same CSV back with its cartons", () => {
    const list = readCodeList(
      csvFile([
        event({
          codes: [
            ...event({}).codes,
            { type: "container", sscc: pallet, parent: null },
          ],
        }),
        packing,
      ])
    );
    expect(list).toEqual({
      packs: [{ ...pack, parent: carton }],
      containers: [
        { sscc: carton, parent: pallet },
        { sscc: pallet, parent: null },
      ],
    });
  });

  it("reads one barcode a line, each carton before its packs", () => {
    const other = { ...pack, serial: "b3-0001" };
    expect(
      readCodeList(
        [writtenCode(other), carton, barcodeText(pack), ""].join("\n")
      ).packs
    ).toEqual([
      { ...other, parent: null },
      { ...pack, parent: carton },
    ]);
    expect(() =>
      readCodeList([writtenCode(pack), writtenCode(pack)].join("\n"))
    ).toThrow("Line 2: This serial number is repeated");
  });

  it("writes EPCIS files with addresses split after the known prefix", () => {
    const prefixes = ["5413868", "4065270", "3504580"];
    const shipping = epcisFile(
      event({
        kind: "shipping",
        toGln: "5413868000016",
        codes: [
          { type: "container", sscc: carton, parent: null },
          { type: "pack", ...pack, serial: "A/1&2", parent: null },
        ],
      }),
      prefixes,
      made
    );
    expect(shipping).toContain("<epc>urn:epc:id:sscc:3504580.0000000201</epc>");
    expect(shipping).toContain(
      "<epc>urn:epc:id:sgtin:4065270.080584.A%2F1%262</epc>"
    );
    expect(shipping).toContain(
      'type="urn:epcglobal:cbv:sdt:owning_party">urn:epc:id:sgln:5413868.00001.0</destination>'
    );
    expect(shipping).toContain(
      "<eventTime>2026-03-05T12:00:00+02:00</eventTime>"
    );
    expect(shipping).toContain(
      "<sbdh:InstanceIdentifier>0B0E7A523C554A308F2E0A2B9C1D4E5F</sbdh:InstanceIdentifier>"
    );
    expect(epcisFile(event({}), prefixes, made)).toContain(
      "<cbvmda:lotNumber>BATCH003</cbvmda:lotNumber><cbvmda:itemExpirationDate>2028-02-01</cbvmda:itemExpirationDate>"
    );
    expect(() => epcisFile(event({}), ["5413868"], made)).toThrow(
      `this code starts with: ${gtin}`
    );
  });
});
