import { codeAddresses, epttsColumns } from "../../shared/gs1";

/**
 * Files for the Egyptian drug authority's track-and-trace system (EPTTS / Masar).
 * CSV: guide EDREX:NP.CIP.004 version 2/2026, commissioning and packing.
 * XML: guide EDREX:NP.CIP.011 version 1/2026, EPCIS 1.2, shipping and receiving too.
 */
export type FileCode =
  | {
      type: "pack";
      gtin: string;
      serial: string;
      lotNumber: string;
      expiryDate: string;
      parent: string | null;
    }
  | { type: "container"; sscc: string; parent: string | null };

export type FileEvent = {
  id: string;
  kind: "commissioning" | "packing" | "shipping" | "receiving";
  occurredAt: Date;
  /** The location number of the warehouse where it happened. */
  gln: string;
  /** Where a shipment goes. */
  toGln: string | null;
  imported: boolean;
  manufacturedOn: string | null;
  codes: FileCode[];
};

const maxSerials = 50_000;
const maxLots = 5;

/** The time difference in Egypt at a moment, with summer time, as +02:00. */
export function cairoOffset(at: Date) {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    timeZoneName: "longOffset",
  })
    .formatToParts(at)
    .find(item => item.type === "timeZoneName")!.value;
  return name.replace("GMT", "") || "+00:00";
}

const written = (code: FileCode) =>
  code.type === "pack"
    ? `(01)${code.gtin}(21)${code.serial}`
    : `(00)${code.sscc}`;

export function csvFile(events: FileEvent[]) {
  const rows: string[] = [];
  const serials = new Set<string>();
  const lots = new Set<string>();
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()
  );
  for (const event of sorted) {
    if (event.kind !== "commissioning" && event.kind !== "packing")
      throw new Error("The CSV file takes only new codes and packing");
    if (
      event.manufacturedOn &&
      event.manufacturedOn >= event.occurredAt.toISOString().slice(0, 10)
    )
      throw new Error("The manufacturing date must be before the codes' date");
    for (const code of event.codes) {
      const isNewPack = event.kind === "commissioning" && code.type === "pack";
      if (code.type === "pack") {
        // The guide gives no way to write these inside a value.
        if (/[",]/.test(code.serial + code.lotNumber))
          throw new Error(
            `The authority's CSV can't hold a comma or quotation mark: ${code.serial}`
          );
        serials.add(`${code.gtin} ${code.serial}`);
      }
      if (isNewPack) lots.add(`${code.gtin} ${code.lotNumber}`);
      rows.push(
        [
          rows.length + 1,
          event.kind,
          event.occurredAt.toISOString(),
          cairoOffset(event.occurredAt),
          event.gln,
          event.gln,
          written(code),
          isNewPack
            ? `(10)${code.lotNumber}`
            : event.kind === "packing"
              ? `(00)${code.parent}`
              : "",
          isNewPack && event.imported ? "I" : "",
          isNewPack ? `${code.expiryDate}T` : "",
          isNewPack && event.manufacturedOn ? `${event.manufacturedOn}T` : "",
        ].join(",")
      );
    }
  }
  if (serials.size > maxSerials || lots.size > maxLots)
    throw new Error(
      "One file holds at most 5 batches and 50,000 packs. Choose fewer records."
    );
  return [epttsColumns, ...rows, ""].join("\r\n");
}

const xml = (text: string) =>
  text.replace(/[&<>"]/g, character => `&#${character.charCodeAt(0)};`);

const groupBy = <T>(all: T[], key: (item: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const item of all)
    groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return Array.from(groups.values());
};

export function epcisFile(
  event: FileEvent,
  prefixes: readonly string[],
  createdAt: Date
) {
  const address = codeAddresses(prefixes);
  const offset = cairoOffset(event.occurredAt);
  const local = (at: Date) => {
    const zone = cairoOffset(at);
    const minutes =
      (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4))) *
      (zone[0] === "-" ? -1 : 1);
    return new Date(at.getTime() + minutes * 60_000)
      .toISOString()
      .replace(/\.\d+Z$/, zone);
  };
  const epc = (code: FileCode) =>
    `<epc>${xml(
      code.type === "pack"
        ? address.pack(code.gtin, code.serial)
        : address.container(code.sscc)
    )}</epc>`;
  const here = address.location(event.gln);
  const time = `<eventTime>${local(event.occurredAt)}</eventTime><eventTimeZoneOffset>${offset}</eventTimeZoneOffset>`;
  const about = (action: string, disposition: string) =>
    `<action>${action}</action><bizStep>urn:epcglobal:cbv:bizstep:${event.kind}</bizStep>` +
    `<disposition>urn:epcglobal:cbv:disp:${disposition}</disposition>` +
    `<readPoint><id>${here}</id></readPoint><bizLocation><id>${here}</id></bizLocation>`;
  const objects = (
    codes: FileCode[],
    action: string,
    disposition: string,
    more = ""
  ) =>
    `<ObjectEvent>${time}<epcList>${codes.map(epc).join("")}</epcList>${about(action, disposition)}${more}</ObjectEvent>`;

  let body = "";
  if (event.kind === "commissioning") {
    const packs = event.codes.flatMap(code =>
      code.type === "pack" ? code : []
    );
    for (const lot of groupBy(packs, code =>
      [code.gtin, code.lotNumber, code.expiryDate].join("|")
    ))
      body += objects(
        lot,
        "ADD",
        "active",
        `<extension><ilmd><cbvmda:lotNumber>${xml(lot[0].lotNumber)}</cbvmda:lotNumber>` +
          `<cbvmda:itemExpirationDate>${lot[0].expiryDate}</cbvmda:itemExpirationDate></ilmd></extension>` +
          (event.manufacturedOn
            ? `<eptts:lotManufacturingDate>${event.manufacturedOn}</eptts:lotManufacturingDate>`
            : "") +
          `<eptts:manufacturingOrigin>${event.imported ? "I" : "L"}</eptts:manufacturingOrigin>`
      );
    const containers = event.codes.filter(code => code.type === "container");
    if (containers.length) body += objects(containers, "ADD", "active");
  } else if (event.kind === "packing") {
    for (const group of groupBy(event.codes, code => code.parent ?? ""))
      body +=
        `<AggregationEvent>${time}<parentID>${address.container(group[0].parent!)}</parentID>` +
        `<childEPCs>${group.map(epc).join("")}</childEPCs>${about("ADD", "active")}</AggregationEvent>`;
  } else if (event.kind === "shipping") {
    const party = 'type="urn:epcglobal:cbv:sdt:owning_party"';
    body = objects(
      event.codes,
      "OBSERVE",
      "in_transit",
      `<extension><sourceList><source ${party}>${here}</source></sourceList>` +
        `<destinationList><destination ${party}>${address.location(event.toGln!)}</destination></destinationList></extension>`
    );
  } else body = objects(event.codes, "OBSERVE", "active");

  const created = local(createdAt);
  const partner = (name: string, gln: string) =>
    `<sbdh:${name}><sbdh:Identifier Authority="GS1">${gln}</sbdh:Identifier></sbdh:${name}>`;
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<epcis:EPCISDocument schemaVersion="1.2" creationDate="${created}"` +
    ` xmlns:epcis="urn:epcglobal:epcis:xsd:1"` +
    ` xmlns:sbdh="http://www.unece.org/cefact/namespaces/StandardBusinessDocumentHeader"` +
    ` xmlns:cbvmda="urn:epcglobal:cbv:mda" xmlns:eptts="http://eptts.eg/epcis/">` +
    `<EPCISHeader><sbdh:StandardBusinessDocumentHeader><sbdh:HeaderVersion>1.3</sbdh:HeaderVersion>` +
    partner("Sender", event.gln) +
    partner("Receiver", event.toGln ?? event.gln) +
    `<sbdh:DocumentIdentification><sbdh:Standard>EPCGlobal</sbdh:Standard><sbdh:TypeVersion>1.0</sbdh:TypeVersion>` +
    // Made from the record's own number, so sending the same record again is recognised.
    `<sbdh:InstanceIdentifier>${event.id.replaceAll("-", "").toUpperCase()}</sbdh:InstanceIdentifier>` +
    `<sbdh:Type>Events</sbdh:Type><sbdh:CreationDateAndTime>${created}</sbdh:CreationDateAndTime>` +
    `</sbdh:DocumentIdentification></sbdh:StandardBusinessDocumentHeader></EPCISHeader>` +
    `<EPCISBody><EventList>${body}</EventList></EPCISBody></epcis:EPCISDocument>\n`
  );
}
