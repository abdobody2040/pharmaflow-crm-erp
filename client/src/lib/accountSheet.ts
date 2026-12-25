import {
  accountTypes,
  importColumns,
  maxImportRows,
  readAccountRows,
} from "@shared/accountImport";

// Loaded only when someone imports or downloads a sheet: the library is large.
const newWorkbook = async () =>
  new (await import("exceljs")).default.Workbook();

/** Reads the first sheet in the browser, so the server never opens the file. */
export async function readAccountSheet(file: File) {
  const workbook = await newWorkbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  const rows: string[][] = [];
  for (let row = 1; row <= (sheet?.rowCount ?? 0); row++) {
    if (row > maxImportRows + 1) throw new Error("too many rows");
    const cells: string[] = [];
    for (let column = 1; column <= sheet.columnCount; column++)
      cells.push(sheet.getRow(row).getCell(column).text ?? "");
    rows.push(cells);
  }
  return readAccountRows(rows);
}

export async function downloadAccountTemplate(arabic: boolean) {
  const workbook = await newWorkbook();
  const sheet = workbook.addWorksheet(arabic ? "العملاء" : "Customers", {
    views: [{ rightToLeft: arabic }],
  });
  sheet.columns = Object.values(importColumns).map(names => ({
    header: names[arabic ? 1 : 0],
    width: 22,
  }));
  sheet.getRow(1).font = { bold: true };
  const types = arabic
    ? ["طبيب", "صيدلية", "مستشفى", "موزع", "مؤسسة"]
    : accountTypes;
  const list = (column: string, values: readonly string[]) => {
    for (let row = 2; row <= 500; row++)
      sheet.getCell(`${column}${row}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`"${values.join(",")}"`],
      };
  };
  list("B", types);
  list("D", ["A", "B", "C"]);
  // Phone numbers stay text, so Excel keeps their leading zero.
  sheet.getColumn(6).numFmt = "@";
  const url = URL.createObjectURL(
    new Blob([await workbook.xlsx.writeBuffer()])
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "customers.xlsx";
  link.click();
  URL.revokeObjectURL(url);
}
