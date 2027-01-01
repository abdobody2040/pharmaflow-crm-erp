/**
 * What the platform operator can open or close for each company.
 *
 * `procedures` are the tRPC path prefixes a feature owns and `pages` its screens; the
 * longest matching prefix wins. `requires` lists features it cannot work without.
 * To add a feature, add it here: the server check, the menu and the operator's screen
 * all read this list.
 */
type FeatureDefinition = {
  label: string;
  group: "field" | "sales" | "team" | "insight";
  procedures: readonly string[];
  pages: readonly string[];
  requires: readonly string[];
};

const definitions = {
  visits: {
    label: "Visits and visit planning",
    group: "field",
    procedures: [
      "crm.plans",
      "rep",
      "visitRecords",
      "compliance.visits",
      "compliance.signatures",
    ],
    pages: [
      "/rep",
      "/crm/plans",
      "/crm/cycles",
      "/visits",
      "/visits/new",
      "/signatures",
    ],
    requires: [],
  },
  samples: {
    label: "Medical samples",
    group: "field",
    procedures: ["samples", "compliance.samples", "compliance.custody"],
    pages: ["/samples"],
    requires: ["visits", "inventory"],
  },
  tracking: {
    label: "GPS tracking",
    group: "field",
    procedures: ["tracking", "rep.shift", "rep.location"],
    pages: ["/tracking"],
    requires: ["visits"],
  },
  routes: {
    label: "Daily routes",
    group: "field",
    procedures: ["routing"],
    pages: ["/routes"],
    requires: ["visits"],
  },
  coaching: {
    label: "Coaching and ride-alongs",
    group: "field",
    procedures: ["expansion.coaching"],
    pages: ["/operations"],
    requires: ["visits"],
  },
  marketing: {
    label: "Marketing and approved content",
    group: "field",
    procedures: ["marketing"],
    pages: ["/marketing"],
    requires: [],
  },
  events: {
    label: "Conferences and events",
    group: "field",
    procedures: ["expansion.events"],
    pages: ["/operations"],
    requires: [],
  },
  inventory: {
    label: "Warehouses and stock",
    group: "sales",
    procedures: ["inventory"],
    pages: ["/inventory"],
    requires: [],
  },
  sales: {
    label: "Sales, invoices and collections",
    group: "sales",
    procedures: ["sales"],
    pages: ["/sales"],
    requires: ["inventory"],
  },
  creditControl: {
    label: "Credit limits and collection reminders",
    group: "sales",
    procedures: ["sales.credit"],
    pages: [],
    requires: ["sales"],
  },
  priceLists: {
    label: "Price lists and bonus offers",
    group: "sales",
    procedures: ["sales.pricing"],
    pages: [],
    requires: ["sales"],
  },
  stockControl: {
    label: "Expiry alerts and stock counts",
    group: "sales",
    procedures: ["inventory.expiry", "inventory.counts"],
    pages: [],
    requires: ["inventory"],
  },
  traceability: {
    label: "Barcodes and drug track-and-trace",
    group: "sales",
    procedures: ["traceability"],
    pages: ["/traceability"],
    requires: ["sales"],
  },
  eInvoicing: {
    label: "Egyptian e-invoicing",
    group: "sales",
    procedures: ["eInvoicing"],
    pages: ["/e-invoicing"],
    requires: ["sales"],
  },
  distributorSales: {
    label: "Distributor sales compared with visits",
    group: "sales",
    procedures: ["distributorSales"],
    pages: ["/distributor-sales"],
    requires: ["visits"],
  },
  purchasing: {
    label: "Purchasing",
    group: "sales",
    procedures: ["expansion.procurement"],
    pages: ["/operations"],
    requires: ["inventory"],
  },
  suppliers: {
    label: "Suppliers, their invoices and payments",
    group: "sales",
    procedures: ["suppliers"],
    pages: ["/suppliers"],
    requires: ["purchasing"],
  },
  costing: {
    label: "Product cost and profit margin",
    group: "sales",
    procedures: ["costing"],
    pages: ["/costs"],
    requires: ["sales"],
  },
  accounting: {
    label: "Accounts, banks and cheques",
    group: "sales",
    procedures: ["accounting"],
    pages: ["/accounting"],
    requires: ["sales", "suppliers"],
  },
  opportunities: {
    label: "Opportunities",
    group: "sales",
    procedures: ["crm.opportunities"],
    pages: ["/crm/opportunities"],
    requires: [],
  },
  forecasts: {
    label: "Sales forecasts",
    group: "sales",
    procedures: ["expansion.forecasts"],
    pages: ["/operations"],
    requires: [],
  },
  hr: {
    label: "Attendance, leave and expenses",
    group: "team",
    procedures: ["hr"],
    pages: ["/hr"],
    requires: [],
  },
  payroll: {
    label: "Salaries with Egyptian tax and insurance",
    group: "team",
    procedures: ["payroll"],
    pages: ["/payroll"],
    requires: ["hr"],
  },
  incentives: {
    label: "Sales targets and incentives",
    group: "team",
    procedures: ["incentives"],
    pages: ["/incentives"],
    requires: [],
  },
  fleet: {
    label: "Vehicles and fuel",
    group: "team",
    procedures: ["expansion.fleet"],
    pages: ["/operations"],
    requires: [],
  },
  documents: {
    label: "Document register",
    group: "team",
    procedures: ["documents"],
    pages: ["/documents"],
    requires: [],
  },
  analytics: {
    label: "Analytics and alerts",
    group: "insight",
    procedures: ["analytics"],
    pages: ["/analytics"],
    requires: [],
  },
  bi: {
    label: "Performance dashboards",
    group: "insight",
    procedures: ["bi"],
    pages: ["/bi"],
    requires: ["visits"],
  },
  visitBrief: {
    label: "Summary before a visit",
    group: "field",
    procedures: ["ai.brief"],
    pages: [],
    requires: ["visits"],
  },
  noteCheck: {
    label: "Compliance check of visit notes",
    group: "field",
    procedures: ["ai.noteCheck"],
    pages: [],
    requires: ["visits"],
  },
  ai: {
    label: "AI assistant",
    group: "insight",
    procedures: ["ai"],
    pages: ["/ai", "/rep/assistant"],
    requires: ["visits"],
  },
  compliance: {
    label: "Compliance review",
    group: "insight",
    procedures: ["compliance"],
    pages: ["/compliance"],
    requires: [],
  },
  integrations: {
    label: "Integrations",
    group: "insight",
    procedures: ["integrations"],
    pages: ["/integrations"],
    requires: [],
  },
} satisfies Record<string, FeatureDefinition>;

export type Feature = keyof typeof definitions;
export const features = Object.keys(definitions) as [Feature, ...Feature[]];
export const featureInfo: Record<Feature, FeatureDefinition> = definitions;

/** Customers, territories, employees, wording, settings and data protection: every company has these. */
const coreProcedures = [
  "system",
  "company",
  "directory",
  "terminology",
  "crm",
  "privacy",
];

export const featureGroups: Record<FeatureDefinition["group"], string> = {
  field: "Field work and promotion",
  sales: "Stock and sales",
  team: "Team and administration",
  insight: "Reports, compliance and integrations",
};

/** Starting points only. The operator changes them for each company. */
export const featurePresets: Record<
  "everything" | "manufacturer" | "importer" | "distributor",
  { label: string; features: readonly Feature[] }
> = {
  everything: { label: "Everything", features },
  manufacturer: {
    label: "Manufacturer",
    features: features.filter(
      feature =>
        !["opportunities", "fleet", "ai", "integrations"].includes(feature)
    ),
  },
  importer: {
    label: "Importer",
    features: features.filter(
      feature =>
        !["tracking", "routes", "fleet", "ai", "integrations"].includes(feature)
    ),
  },
  distributor: {
    label: "Distributor",
    features: [
      "inventory",
      "sales",
      "creditControl",
      "priceLists",
      "stockControl",
      "traceability",
      "eInvoicing",
      "purchasing",
      "suppliers",
      "costing",
      "accounting",
      "opportunities",
      "forecasts",
      "hr",
      "payroll",
      "incentives",
      "fleet",
      "documents",
      "analytics",
    ],
  },
};

const covers = (prefix: string, path: string, separator: string) =>
  path === prefix || path.startsWith(prefix + separator);

/** `null` is a procedure every company has; `undefined` is one that nobody listed. */
export function procedureFeature(path: string): Feature | null | undefined {
  let owner: Feature | null | undefined;
  let longest = 0;
  const consider = (prefix: string, feature: Feature | null) => {
    if (covers(prefix, path, ".") && prefix.length > longest) {
      owner = feature;
      longest = prefix.length;
    }
  };
  for (const prefix of coreProcedures) consider(prefix, null);
  for (const feature of features)
    for (const prefix of featureInfo[feature].procedures)
      consider(prefix, feature);
  return owner;
}

/** A page shared by several features is open while any of them is. */
export function pageIsOpen(path: string, open: readonly Feature[]): boolean {
  let owners: Feature[] = [];
  let longest = 0;
  for (const feature of features)
    for (const page of featureInfo[feature].pages) {
      if (!covers(page, path, "/") || page.length < longest) continue;
      owners = page.length > longest ? [feature] : [...owners, feature];
      longest = page.length;
    }
  return !owners.length || owners.some(feature => open.includes(feature));
}

/** Adds whatever the chosen features need, in the order of the list. */
export function withRequired(chosen: readonly Feature[]): Feature[] {
  const result = new Set<Feature>();
  const add = (feature: Feature) => {
    if (result.has(feature)) return;
    result.add(feature);
    (featureInfo[feature].requires as readonly Feature[]).forEach(add);
  };
  chosen.forEach(add);
  return features.filter(feature => result.has(feature));
}

/** Closing a feature also closes the ones that cannot work without it. */
export function withoutFeature(
  chosen: readonly Feature[],
  closed: Feature
): Feature[] {
  return chosen.filter(feature => !withRequired([feature]).includes(closed));
}

/**
 * A company without a saved choice has everything, so companies created before this
 * setting keep what they had.
 */
export function openFeatures(saved: readonly string[] | null | undefined) {
  return saved ? features.filter(feature => saved.includes(feature)) : features;
}
