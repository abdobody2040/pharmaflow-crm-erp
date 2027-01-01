import { maxSheetRows } from "@shared/distributorSales";

/** Reads the first sheet in the browser, so the server never opens the file. */
export async function readSheet(file: File): Promise<string[][]> {
  // Loaded only when someone chooses a file: the library is large.
  const workbook = new (await import("exceljs")).default.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if ((sheet?.rowCount ?? 0) > maxSheetRows) throw new Error("too many rows");
  const rows: string[][] = [];
  for (let row = 1; row <= (sheet?.rowCount ?? 0); row++) {
    const cells: string[] = [];
    for (let column = 1; column <= Math.min(sheet.columnCount, 60); column++) {
      const cell = sheet.getRow(row).getCell(column);
      // The stored number, not its rounded or formatted look.
      const value = cell.result ?? cell.value;
      cells.push(typeof value === "number" ? String(value) : (cell.text ?? ""));
    }
    rows.push(cells);
  }
  return rows;
}
