import { readCsv } from "@shared/bankStatement";

// Loaded only when someone opens or downloads a sheet: the library is large.
const newWorkbook = async () =>
  new (await import("exceljs")).default.Workbook();

/** The cells of a CSV file or of the first sheet of an Excel file, as text. */
export async function readRows(file: File): Promise<string[][]> {
  if (!/\.xlsx$/i.test(file.name)) return readCsv(await readText(file));
  const workbook = await newWorkbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  const rows: string[][] = [];
  sheet?.eachRow({ includeEmpty: true }, row => {
    rows.push(
      Array.from({ length: sheet.columnCount }, (_, index) => {
        const cell = row.getCell(index + 1);
        const value = cell.type === 6 ? cell.result : cell.value;
        return value instanceof Date
          ? value.toISOString().slice(0, 10)
          : (cell.text ?? "");
      })
    );
  });
  return rows;
}

/** Arabic Windows programs often save CSV files in their own encoding instead of UTF-8. */
async function readText(file: File) {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1256").decode(bytes);
  }
}

export async function downloadSheet(
  name: string,
  headers: string[],
  rows: (string | number)[][]
) {
  const workbook = await newWorkbook();
  const sheet = workbook.addWorksheet(name.slice(0, 31), {
    views: [{ rightToLeft: document.documentElement.dir === "rtl" }],
  });
  sheet.addRow(headers).font = { bold: true };
  rows.forEach(row => sheet.addRow(row));
  sheet.columns.forEach(column => (column.width = 24));
  const url = URL.createObjectURL(
    new Blob([await workbook.xlsx.writeBuffer()])
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.xlsx`;
  link.click();
  URL.revokeObjectURL(url);
}
