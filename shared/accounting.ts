export const ledgerAccountTypes = [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
] as const;
export type LedgerAccountType = (typeof ledgerAccountTypes)[number];

type StartingAccount = {
  code: string;
  name: string;
  type: LedgerAccountType;
  moneyKind?: "cash" | "bank";
};

/**
 * The accounts every company starts with. The system posts to most of them by key, so a
 * key never changes; the company can rename an account and add its own.
 */
export const startingAccounts = {
  cash: {
    code: "1000",
    name: "Main cash box",
    type: "asset",
    moneyKind: "cash",
  },
  bank: {
    code: "1010",
    name: "Main bank account",
    type: "asset",
    moneyKind: "bank",
  },
  chequesReceived: {
    code: "1050",
    name: "Cheques under collection",
    type: "asset",
  },
  receivable: { code: "1100", name: "Customers", type: "asset" },
  inventory: { code: "1200", name: "Stock", type: "asset" },
  staffLoans: { code: "1120", name: "Loans to employees", type: "asset" },
  transit: {
    code: "1210",
    name: "Stock moving between warehouses",
    type: "asset",
  },
  inputTax: { code: "1300", name: "Tax paid on purchases", type: "asset" },
  fixedAssets: { code: "1500", name: "Equipment and vehicles", type: "asset" },
  payable: { code: "2000", name: "Suppliers", type: "liability" },
  notInvoiced: {
    code: "2010",
    name: "Goods received, not invoiced yet",
    type: "liability",
  },
  chequesIssued: {
    code: "2020",
    name: "Cheques not cashed yet",
    type: "liability",
  },
  outputTax: { code: "2100", name: "Tax charged on sales", type: "liability" },
  employees: {
    code: "2200",
    name: "Expenses owed to employees",
    type: "liability",
  },
  salariesOwed: {
    code: "2210",
    name: "Salaries owed to employees",
    type: "liability",
  },
  salaryTax: { code: "2220", name: "Salary tax to pay", type: "liability" },
  socialInsurance: {
    code: "2230",
    name: "Social insurance to pay",
    type: "liability",
  },
  /** Penalties belong to the workers' fund and the martyrs fund to the state, so none of it is income. */
  salaryDeductions: {
    code: "2240",
    name: "Salary deductions to pass on",
    type: "liability",
  },
  loans: { code: "2300", name: "Loans", type: "liability" },
  capital: { code: "3000", name: "Capital", type: "equity" },
  opening: { code: "3100", name: "Opening balances", type: "equity" },
  sales: { code: "4000", name: "Sales", type: "income" },
  salesReturns: { code: "4010", name: "Sales returns", type: "income" },
  otherIncome: { code: "4900", name: "Other income", type: "income" },
  costOfSales: { code: "5000", name: "Cost of goods sold", type: "expense" },
  priceDifference: {
    code: "5010",
    name: "Purchase price differences",
    type: "expense",
  },
  stockLoss: {
    code: "5020",
    name: "Stock losses and corrections",
    type: "expense",
  },
  samples: { code: "5030", name: "Medical samples given", type: "expense" },
  salaries: { code: "6000", name: "Salaries", type: "expense" },
  rent: { code: "6010", name: "Rent", type: "expense" },
  utilities: { code: "6020", name: "Utilities and office", type: "expense" },
  travel: {
    code: "6030",
    name: "Employee travel and expenses",
    type: "expense",
  },
  vehicles: { code: "6040", name: "Vehicles and fuel", type: "expense" },
  marketing: { code: "6050", name: "Marketing", type: "expense" },
  bankCharges: { code: "6060", name: "Bank charges", type: "expense" },
  otherExpenses: { code: "6900", name: "Other expenses", type: "expense" },
} as const satisfies Record<string, StartingAccount>;

export type AccountKey = keyof typeof startingAccounts;

/** These grow on the debit side; the others grow on the credit side. */
export const growsOnDebit = (type: LedgerAccountType) =>
  type === "asset" || type === "expense";
