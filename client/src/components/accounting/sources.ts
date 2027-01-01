/** Where an entry in the books came from. */
export const entrySources: Record<string, string> = {
  sales_invoice: "Sales invoice",
  sales_invoice_void: "Voided sales invoice",
  sales_return: "Sales return",
  sales_return_void: "Cancelled sales return",
  sales_payment: "Customer payment",
  supplier_invoice: "Supplier invoice",
  supplier_invoice_void: "Voided supplier invoice",
  supplier_payment: "Supplier payment",
  cheque: "Cheque",
  expense: "Employee expense",
  expense_paid: "Employee expense paid",
  payroll: "Salaries",
  payroll_cancelled: "Cancelled salaries",
  fuel: "Fuel",
  maintenance: "Vehicle maintenance",
  stock: "Stock movement",
  cost_change: "Cost correction",
  manual: "Written by hand",
  reversal: "Reversal of an entry",
};

/** The wording the system itself puts on stock movements; names and notes stay as typed. */
export const entryText = (tr: (english: string) => string, text: string) =>
  text
    .split(" · ")
    .map(part => {
      if (part === "Purchase order received" || part === "Salaries") return tr(part);
      const [, kind, rest] =
        part.match(/^(Sales invoice|Sales return)( \d.*)$/) ?? [];
      return kind ? tr(kind) + rest : part;
    })
    .join(" · ");
