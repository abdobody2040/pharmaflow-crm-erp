export type StatementRow = {
  date: string;
  description: string;
  reference: string;
  /** Positive when money came in. */
  amount: number;
};

export const statementFields = [
  "date",
  "description",
  "reference",
  "moneyIn",
  "moneyOut",
  "amount",
] as const;
export type StatementField = (typeof statementFields)[number];
/** The column of each field, counted from zero, or -1 when the file does not have it. */
export type StatementColumns = Record<StatementField, number>;

export const maxStatementRows = 2000;

// The value date comes last, because many statements print it beside the posting date.
const names: Record<StatementField, RegExp[]> = {
  date: [
    /^(transaction |posting )?date$/,
    /^(ال)?تاريخ( العملية)?$/,
    /date|تاريخ/,
  ],
  description: [/desc|details|narrative|particular/, /بيان|وصف|تفاصيل/],
  reference: [/ref|cheque|check/, /مرجع|شيك/],
  // On a bank's own statement money coming in is a credit and money going out a debit.
  moneyIn: [/credit|deposit|money in|paid in/, /دائن|إيداع|ايداع|وارد/],
  moneyOut: [/debit|withdraw|money out|paid out/, /مدين|سحب|صادر/],
  amount: [/^amount|amount$/, /مبلغ|قيمة/],
};

/** Finds the heading row and guesses which column is which; the person can correct it. */
export function guessColumns(rows: string[][]) {
  for (const [headerRow, cells] of Array.from(rows.slice(0, 30).entries())) {
    const taken = new Set<number>();
    const columns = Object.fromEntries(
      statementFields.map(field => {
        for (const name of names[field]) {
          const found = cells.findIndex(
            (cell, index) =>
              !taken.has(index) && name.test(cell.trim().toLowerCase())
          );
          if (found >= 0) {
            taken.add(found);
            return [field, found];
          }
        }
        return [field, -1];
      })
    ) as StatementColumns;
    if (
      columns.date >= 0 &&
      (columns.amount >= 0 || columns.moneyIn >= 0 || columns.moneyOut >= 0)
    )
      return { headerRow, columns };
  }
  return null;
}

const westernDigits = (text: string) =>
  text.replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

/** Reads 2026-12-31, 31/12/2026, 31-12-26 and 31 Dec 2026. The day comes before the month. */
export function readDate(text: string): string | null {
  const parts = westernDigits(text)
    .trim()
    .replace(/[T ]\d{1,2}:.*$/, "")
    .split(/[\s\/.\-]+/);
  if (parts.length !== 3) return null;
  const [first, middle, last] = parts;
  const [year, day] = first.length === 4 ? [first, last] : [last, first];
  const named = months.indexOf(middle.slice(0, 3).toLowerCase());
  const month = named >= 0 ? named + 1 : Number(middle);
  const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year);
  const date = new Date(Date.UTC(fullYear, month - 1, Number(day)));
  return date.getUTCFullYear() === fullYear &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === Number(day)
    ? date.toISOString().slice(0, 10)
    : null;
}

/** Reads 1,234.50, (1,234.50), 1234.50- and Arabic digits; an empty cell is zero. */
export function readAmount(text: string): number | null {
  const plain = westernDigits(text)
    .replace(/٫/g, ".")
    .replace(/[,٬\s\u200e\u200f]|EGP|USD|ج\.?م\.?/gi, "");
  if (!plain || plain === "-") return 0;
  const negative = /^\(.*\)$|^-|-$/.test(plain);
  const value = Number(plain.replace(/[()+-]/g, ""));
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100 * (negative ? -1 : 1)) / 100;
}

/** Turns the file's rows into statement lines; rows that are not movements are counted. */
export function readStatement(
  rows: string[][],
  headerRow: number,
  columns: StatementColumns
) {
  const lines: StatementRow[] = [];
  let skipped = 0;
  for (const cells of rows.slice(headerRow + 1)) {
    if (cells.every(cell => !cell.trim())) continue;
    const cell = (field: StatementField) => cells[columns[field]]?.trim() ?? "";
    const date = readDate(cell("date"));
    const moneyIn = readAmount(cell("moneyIn"));
    const moneyOut = readAmount(cell("moneyOut"));
    const signed = readAmount(cell("amount"));
    const amount =
      moneyIn === null || moneyOut === null || signed === null
        ? 0
        : columns.moneyIn >= 0 || columns.moneyOut >= 0
          ? Math.round((Math.abs(moneyIn) - Math.abs(moneyOut)) * 100) / 100
          : signed;
    if (!date || !amount) {
      skipped += 1;
      continue;
    }
    lines.push({
      date,
      description: cell("description").slice(0, 500),
      reference: cell("reference").slice(0, 160),
      amount,
    });
  }
  return { lines, skipped };
}

/** Splits a CSV file, including quoted cells that hold commas or line breaks. */
export function readCsv(text: string): string[][] {
  const plain = text.replace(/^\uFEFF/, "");
  // The first line is often a title without any separator, so more lines are looked at.
  const firstLines = plain.split(/\r?\n/, 30);
  const most = (separator: string) =>
    Math.max(...firstLines.map(line => line.split(separator).length));
  const separator = [",", ";", "\t"].sort((a, b) => most(b) - most(a))[0];
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let index = 0; index < plain.length; index++) {
    const char = plain[index];
    const row = rows[rows.length - 1];
    if (char === '"') {
      if (quoted && plain[index + 1] === '"') {
        row[row.length - 1] += '"';
        index++;
      } else quoted = !quoted;
    } else if (!quoted && char === separator) row.push("");
    else if (!quoted && char === "\n") rows.push([""]);
    else if (quoted || char !== "\r") row[row.length - 1] += char;
  }
  return rows;
}
