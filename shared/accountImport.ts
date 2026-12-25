import { z } from "zod";

export const accountTypes = [
  "hcp",
  "pharmacy",
  "hospital",
  "distributor",
  "organization",
] as const;
export const accountTiers = ["a", "b", "c", "unclassified"] as const;
export const maxImportRows = 2000;

const optionalText = (max: number) => z.string().trim().max(max).optional();

export const importedAccount = z.object({
  /** The row number in the user's file, so a problem can be found there. */
  row: z.number().int().positive(),
  name: z.string().trim().min(2).max(255),
  accountType: z.enum(accountTypes),
  specialty: optionalText(160),
  tier: z.enum(accountTiers),
  territoryCode: optionalText(64),
  phone: optionalText(64),
  email: z.string().trim().email().max(320).optional(),
  address: optionalText(3000),
});
export type ImportedAccount = z.infer<typeof importedAccount>;
type Field = Exclude<keyof ImportedAccount, "row">;

/** The first two names are the English and Arabic titles used in the template. */
export const importColumns: Record<Field, readonly string[]> = {
  name: ["Name", "الاسم", "اسم العميل"],
  accountType: ["Type", "النوع", "نوع العميل"],
  specialty: ["Specialty", "التخصص"],
  tier: ["Class", "التصنيف", "Tier", "الفئة"],
  territoryCode: ["Territory code", "كود المنطقة"],
  phone: ["Phone", "التليفون", "الهاتف", "الموبايل", "Mobile"],
  email: ["Email", "البريد الإلكتروني", "الإيميل"],
  address: ["Address", "العنوان"],
};

const typeNames: Record<string, (typeof accountTypes)[number]> = {
  hcp: "hcp",
  doctor: "hcp",
  طبيب: "hcp",
  دكتور: "hcp",
  pharmacy: "pharmacy",
  صيدلية: "pharmacy",
  hospital: "hospital",
  مستشفى: "hospital",
  مستشفي: "hospital",
  distributor: "distributor",
  موزع: "distributor",
  organization: "organization",
  مؤسسة: "organization",
  شركة: "organization",
};

const normalize = (value: string) => value.trim().toLowerCase();
/** Two customers with the same type and name are treated as the same customer. */
export const accountKey = (account: { name: string; accountType: string }) =>
  `${account.accountType}:${normalize(account.name).replace(/\s+/g, " ")}`;

export type ImportProblem = { row: number; column: string };

/** Turns sheet rows (the first one holds the titles) into customers. */
export function readAccountRows(sheet: string[][]) {
  const titles = (sheet[0] ?? []).map(normalize);
  const position = Object.fromEntries(
    Object.entries(importColumns).map(([field, names]) => [
      field,
      titles.findIndex(title => names.some(name => normalize(name) === title)),
    ])
  ) as Record<Field, number>;
  const accounts: ImportedAccount[] = [];
  const problems: ImportProblem[] = [];
  const missingColumns = (["name", "accountType"] as const)
    .filter(field => position[field] < 0)
    .map(field => importColumns[field][0]);
  if (missingColumns.length) return { accounts, problems, missingColumns };

  sheet.slice(1).forEach((cells, index) => {
    if (cells.every(cell => !cell.trim())) return;
    const cell = (field: Field) => cells[position[field]]?.trim() || undefined;
    const type = normalize(cell("accountType") ?? "");
    const parsed = importedAccount.safeParse({
      row: index + 2,
      name: cell("name") ?? "",
      accountType: typeNames[type] ?? type,
      specialty: cell("specialty"),
      tier: normalize(cell("tier") ?? "unclassified"),
      territoryCode: cell("territoryCode"),
      phone: cell("phone"),
      email: cell("email"),
      address: cell("address"),
    });
    if (parsed.success) accounts.push(parsed.data);
    else
      for (const issue of parsed.error.issues)
        problems.push({
          row: index + 2,
          column: importColumns[issue.path[0] as Field][0],
        });
  });
  return { accounts, problems, missingColumns };
}
