/** Tax categories of the Egyptian Tax Authority that this app can put on an invoice line. */
export const taxSubtypes = {
  V009: { type: "T1", taxed: true, label: "Standard VAT rate" },
  V010: { type: "T1", taxed: true, label: "Another VAT rate" },
  Tbl01: { type: "T2", taxed: true, label: "Table tax (percentage)" },
  V003: { type: "T1", taxed: false, label: "Exempt goods or services" },
  V004: { type: "T1", taxed: false, label: "Not subject to VAT" },
  V005: { type: "T1", taxed: false, label: "Exemption for diplomats" },
  V006: {
    type: "T1",
    taxed: false,
    label: "Exemption for defence and security",
  },
  V007: { type: "T1", taxed: false, label: "Exemption by agreement" },
  V008: { type: "T1", taxed: false, label: "Special exemption" },
} as const;
export type TaxSubtype = keyof typeof taxSubtypes;
export const taxSubtypeCodes = Object.keys(taxSubtypes) as [
  TaxSubtype,
  ...TaxSubtype[],
];

export const itemTypes = ["GS1", "EGS"] as const;

/** Units of the tax authority that fit packed medicine. */
export const unitTypes = {
  EA: "Each",
  BOX: "Box",
  PK: "Pack",
  BO: "Bottle",
  VI: "Vial",
  CT: "Carton",
  KGM: "Kilogram",
} as const;
export type UnitType = keyof typeof unitTypes;
export const unitTypeCodes = Object.keys(unitTypes) as [
  UnitType,
  ...UnitType[],
];

export const receiverTypes = {
  B: "Company in Egypt",
  P: "Person in Egypt",
  F: "Foreigner",
} as const;

/** From this total in EGP, an invoice to a person must carry their national ID. */
export const nationalIdThreshold = 25_000;
