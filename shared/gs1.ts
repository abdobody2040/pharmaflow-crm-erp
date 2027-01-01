/** GS1 codes printed on medicine packs and cartons, as the Egyptian Drug Authority uses them. */

/** The character that ends a serial or batch number of varying length inside a barcode. */
export const separator = "\u001d";
const allowed = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]{1,20}$/;
const dropped =
  "The scanner drops the separator between the codes. Set it to send the GS (FNC1) character.";
const unreadable =
  "This barcode is not complete. Scan it again, with the keyboard set to English.";
const incomplete = "Each pack needs its serial number, batch and expiry date";

type Batch = { lotNumber?: string; expiryDate?: string };
export type PackCode = Batch & { type: "pack"; gtin: string; serial: string };
export type ContainerCode = { type: "container"; sscc: string };
export type ProductCode = Batch & { type: "product"; gtin: string };
export type ScannedCode = PackCode | ContainerCode | ProductCode;

/** The last digit that makes a GTIN, GLN or SSCC valid. */
export function checkDigit(body: string) {
  let sum = 0;
  for (let index = 0; index < body.length; index++)
    sum += Number(body[body.length - 1 - index]) * (index % 2 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}

const isValid = (code: string, lengths: number[]) =>
  /^\d+$/.test(code) &&
  lengths.includes(code.length) &&
  /[1-9]/.test(code) &&
  checkDigit(code.slice(0, -1)) === code.slice(-1);

/** The 14-digit form of an international product code, or null when it is wrong. */
export const normalGtin = (code: string) =>
  isValid(code, [8, 12, 13, 14]) ? code.padStart(14, "0") : null;
export const isGln = (code: string) => isValid(code, [13]);
export const isSscc = (code: string) => isValid(code, [18]);
export const isSerial = (text: string) => allowed.test(text);

/** A carton number made from the company's own prefix and a number that is never repeated. */
export function makeSscc(companyPrefix: string, number: number) {
  const width = 16 - companyPrefix.length;
  const serial = String(number).padStart(width, "0");
  if (serial.length > width) throw new Error("No carton numbers are left");
  const body = `0${companyPrefix}${serial}`;
  return body + checkDigit(body);
}

const isDay = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`);
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
};

/** YYMMDD to YYYY-MM-DD. Day 00 means the last day of the month. */
export function expiryDay(text: string) {
  if (!/^\d{6}$/.test(text)) return null;
  const year = 2000 + Number(text.slice(0, 2));
  const month = Number(text.slice(2, 4));
  const day =
    Number(text.slice(4)) || new Date(Date.UTC(year, month, 0)).getUTCDate();
  const result = `${year}-${text.slice(2, 4)}-${String(day).padStart(2, "0")}`;
  return isDay(result) ? result : null;
}

const fixedLengths: Record<string, number> = {
  "00": 18,
  "01": 14,
  "11": 6,
  "17": 6,
};

/** Reads "(01)…(21)…", the way codes are written under a barcode. */
function readWritten(text: string) {
  const values = new Map<string, string>();
  // A serial may itself hold brackets, so only the codes used on packs start a new value.
  const [before, ...parts] = text.split(/\((00|01|10|11|17|21)\)/);
  if (before) throw new Error(unreadable);
  for (let index = 0; index < parts.length; index += 2) {
    if (values.has(parts[index])) throw new Error(unreadable);
    values.set(parts[index], parts[index + 1].trim());
  }
  return values;
}

/** Reads what a scanner sends. */
function readScanned(text: string) {
  const values = new Map<string, string>();
  let rest = text;
  while (rest) {
    if (rest[0] === separator) {
      rest = rest.slice(1);
      continue;
    }
    const code = rest.slice(0, 2);
    if (values.has(code)) throw new Error(unreadable);
    if (code in fixedLengths) {
      const end = 2 + fixedLengths[code];
      values.set(code, rest.slice(2, end));
      rest = rest.slice(end);
      continue;
    }
    if (code !== "10" && code !== "21") throw new Error(unreadable);
    const end = rest.indexOf(separator);
    const value = rest.slice(2, end < 0 ? undefined : end);
    // Without the separator the next code sticks to this one and the serial would be wrong.
    if (
      end < 0 &&
      (value.length > 20 || (!values.has("17") && /17\d{6}/.test(value)))
    )
      throw new Error(dropped);
    values.set(code, value);
    rest = end < 0 ? "" : rest.slice(end);
  }
  return values;
}

/**
 * Reads one barcode: the square code on a pack, a carton label, or the ordinary product
 * barcode. Throws a message for people when it cannot be read.
 */
export function readCode(raw: string): ScannedCode {
  const text = raw
    .trim()
    // Scanners may name the kind of barcode first, and may send a visible separator.
    .replace(/^\][A-Za-z]\d/, "")
    .replace(/\{GS\}|[|~^]/gi, separator);
  if (isSscc(text)) return { type: "container", sscc: text };
  const bare = normalGtin(text);
  if (bare) return { type: "product", gtin: bare };

  const values = text.startsWith("(") ? readWritten(text) : readScanned(text);
  const sscc = values.get("00");
  if (sscc !== undefined) {
    if (!isSscc(sscc)) throw new Error(unreadable);
    return { type: "container", sscc };
  }
  const gtin = values.get("01") ?? "";
  const serial = values.get("21");
  const lotNumber = values.get("10");
  const expiry = values.get("17");
  const expiryDate = expiry === undefined ? undefined : expiryDay(expiry);
  if (
    gtin.length !== 14 ||
    !normalGtin(gtin) ||
    expiryDate === null ||
    (serial !== undefined && !isSerial(serial)) ||
    (lotNumber !== undefined && !isSerial(lotNumber))
  )
    throw new Error(unreadable);
  const details = { gtin, lotNumber, expiryDate };
  return serial === undefined
    ? { type: "product", ...details }
    : { type: "pack", serial, ...details };
}

const yymmdd = (day: string) => day.slice(2).replaceAll("-", "");

export type FullPack = {
  gtin: string;
  serial: string;
  lotNumber: string;
  expiryDate: string;
};

/** What the square code on a pack holds, in the order of the authority's guide. */
export const barcodeText = (pack: FullPack) =>
  `01${pack.gtin}21${pack.serial}${separator}17${yymmdd(pack.expiryDate)}10${pack.lotNumber}`;
/** The same code as it is written for people, and as label programs read it. */
export const writtenCode = (pack: FullPack) =>
  `(01)${pack.gtin}(21)${pack.serial}(17)${yymmdd(pack.expiryDate)}(10)${pack.lotNumber}`;

export type CodeList = {
  packs: (FullPack & { parent: string | null })[];
  containers: { sscc: string; parent: string | null }[];
};

/** The first line of the authority's CSV, as its July 2026 guide spells it. */
export const epttsColumns =
  "seqNo,Bizstep,eventTime,timeOffset,readPointGLN,bizLocationGLN,epc,Parent,import,expiryDate,manufDate";

/**
 * Reads a list of codes: either the authority's own CSV (commissioning and packing), or one
 * barcode on each line, where a carton's line is followed by the packs inside it.
 */
export function readCodeList(text: string): CodeList {
  const lines = text
    .replace(/^\ufeff/, "")
    .split(/\r?\n/)
    .map(line => line.trim());
  const packs = new Map<string, CodeList["packs"][number]>();
  const containers = new Map<string, CodeList["containers"][number]>();
  const container = (sscc: string) => {
    const known = containers.get(sscc) ?? { sscc, parent: null };
    containers.set(sscc, known);
    return known;
  };
  const add = (pack: PackCode, parent: string | null) => {
    const { gtin, serial, lotNumber, expiryDate } = pack;
    if (!lotNumber || !isSerial(lotNumber) || !expiryDate || !isDay(expiryDate))
      throw new Error(incomplete);
    const key = `${gtin} ${serial}`;
    if (packs.has(key)) throw new Error("This serial number is repeated");
    packs.set(key, { gtin, serial, lotNumber, expiryDate, parent });
  };

  let open: string | null = null;
  const readLine = (line: string) => {
    const code = readCode(line);
    if (code.type === "container") open = container(code.sscc).sscc;
    else if (code.type === "pack") add(code, open);
    else throw new Error(incomplete);
  };
  const readRow = (line: string) => {
    const cells = line.split(",").map(cell => cell.trim());
    if (cells.length !== 11) throw new Error("This line is not complete");
    const [, step, , , , , epc, parent, , expiry] = cells;
    const code = readCode(epc);
    if (code.type === "product") throw new Error(unreadable);
    if (step.toLowerCase() === "commissioning") {
      if (code.type === "container") container(code.sscc);
      else
        add(
          {
            ...code,
            lotNumber: /^\(10\)(.+)$/.exec(parent)?.[1],
            expiryDate: expiry.replace(/T$/, ""),
          },
          null
        );
      return;
    }
    if (step.toLowerCase() !== "packing")
      throw new Error("Only commissioning and packing lines are read");
    const outer = readCode(parent);
    if (outer.type !== "container") throw new Error(unreadable);
    container(outer.sscc);
    const child =
      code.type === "container"
        ? container(code.sscc)
        : packs.get(`${code.gtin} ${code.serial}`);
    if (!child)
      throw new Error("This pack is put in a carton before it is listed");
    child.parent = outer.sscc;
  };

  const isAuthority =
    lines[0].toLowerCase().replaceAll(" ", "") === epttsColumns.toLowerCase();
  lines.forEach((line, index) => {
    if (!line || (isAuthority && index === 0)) return;
    try {
      if (isAuthority) readRow(line);
      else readLine(line);
    } catch (error) {
      throw new Error(`Line ${index + 1}: ${(error as Error).message}`);
    }
  });
  if (!packs.size) throw new Error("The list has no packs");
  containers.forEach(({ parent }) => {
    if (parent && containers.get(parent)?.parent)
      throw new Error("Cartons can only be put on a pallet, one level deep");
  });
  const pallets = new Set(
    Array.from(containers.values()).map(row => row.parent)
  );
  packs.forEach(({ parent }) => {
    if (parent && pallets.has(parent))
      throw new Error("Put packs in cartons, and cartons on a pallet");
  });
  return {
    packs: Array.from(packs.values()),
    containers: Array.from(containers.values()),
  };
}

const escaped = (serial: string) =>
  serial.replace(
    /["%&/<>?]/g,
    character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );

/**
 * Codes in the form that EPCIS files use. It splits a code after its owner's GS1 company
 * prefix, whose length cannot be read from the code, so the known prefixes are needed.
 */
export function codeAddresses(prefixes: readonly string[]) {
  const longest = [...prefixes].sort((a, b) => b.length - a.length);
  const split = (digits: string, code: string) => {
    const prefix = longest.find(item => digits.startsWith(item));
    if (!prefix)
      throw new Error(
        `Add the GS1 company prefix that this code starts with: ${code}`
      );
    return [prefix, digits.slice(prefix.length)];
  };
  return {
    pack(gtin: string, serial: string) {
      const [prefix, item] = split(gtin.slice(1, 13), gtin);
      return `urn:epc:id:sgtin:${prefix}.${gtin[0]}${item}.${escaped(serial)}`;
    },
    container(sscc: string) {
      const [prefix, serial] = split(sscc.slice(1, 17), sscc);
      return `urn:epc:id:sscc:${prefix}.${sscc[0]}${serial}`;
    },
    location(gln: string) {
      const [prefix, place] = split(gln.slice(0, 12), gln);
      return `urn:epc:id:sgln:${prefix}.${place}.0`;
    },
  };
}
