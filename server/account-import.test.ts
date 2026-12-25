import { describe, expect, it } from "vitest";
import { readAccountRows } from "../shared/accountImport";

describe("customer sheet", () => {
  it("reads Arabic titles and types in any column order, and ignores empty rows", () => {
    const result = readAccountRows([
      ["النوع", "الاسم", "التليفون", "عمود آخر"],
      ["صيدلية", " صيدلية النور ", "01001234567", "x"],
      ["", "", "", ""],
      ["طبيب", "د. منى", "", ""],
    ]);
    expect(result.problems).toEqual([]);
    expect(result.accounts).toMatchObject([
      {
        row: 2,
        name: "صيدلية النور",
        accountType: "pharmacy",
        phone: "01001234567",
      },
      { row: 4, name: "د. منى", accountType: "hcp", tier: "unclassified" },
    ]);
  });

  it("names the row and column of each problem", () => {
    const result = readAccountRows([
      ["Name", "Type", "Email", "Class"],
      ["Good", "Pharmacy", "a@b.co", "A"],
      ["", "Shop", "not-an-email", "Z"],
    ]);
    expect(result.accounts).toHaveLength(1);
    expect(result.problems).toEqual([
      { row: 3, column: "Name" },
      { row: 3, column: "Type" },
      { row: 3, column: "Class" },
      { row: 3, column: "Email" },
    ]);
    expect(readAccountRows([["Name"]]).missingColumns).toEqual(["Type"]);
  });
});
