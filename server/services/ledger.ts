import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { MySqlColumn } from "drizzle-orm/mysql-core";
import {
  accountingSettings,
  accounts,
  chequeEvents,
  cheques,
  costChanges,
  expenseReports,
  fleetMaintenanceRecords,
  fleetVehicles,
  fuelLogs,
  inventoryStockLedger,
  journalEntries,
  journalLines,
  ledgerAccounts,
  payrollItems,
  payrollRuns,
  purchaseOrders,
  salesInvoices,
  salesOrderLines,
  salesPayments,
  salesReturnLines,
  salesReturns,
  stockValues,
  supplierInvoiceLines,
  supplierInvoices,
  supplierPayments,
  suppliers,
  tenants,
  users,
} from "../../drizzle/schema";
import { startingAccounts, type AccountKey } from "../../shared/accounting";
import { nextPeriod } from "../../shared/incentives";
import { salaryEntry } from "../../shared/payroll";
import { businessDay, nextDay } from "./businessDay";
import type { Transaction } from "./companyLock";
import { chunks, valueStock } from "./costing";
import { fromCents, toCents } from "./sales";

export type EntryLine = {
  accountId: string;
  /** Cents: positive on the debit side, negative on the credit side. */
  amount: number;
  taxRate?: string;
  taxBase?: number;
};

export type NewEntry = {
  date: string;
  sourceType: string;
  sourceId: string;
  description: string;
  createdBy?: number;
  lines: EntryLine[];
};

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

/** The company's accounts by key; the starting ones are added the first time. */
export async function accountsByKey(tx: Transaction, tenantId: string) {
  const load = () =>
    tx
      .select({
        id: ledgerAccounts.id,
        key: ledgerAccounts.systemKey,
        code: ledgerAccounts.code,
      })
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.tenantId, tenantId));
  let rows = await load();
  const missing = (
    Object.entries(startingAccounts) as [
      AccountKey,
      (typeof startingAccounts)[AccountKey],
    ][]
  ).filter(([key]) => !rows.some(row => row.key === key));
  if (missing.length) {
    // The company may already use the number of an account added in a later version.
    const taken = new Set(rows.map(row => row.code));
    await tx.insert(ledgerAccounts).values(
      missing.map(([systemKey, account]) => {
        let code: string = account.code;
        while (taken.has(code)) code = String(Number(code) + 1);
        taken.add(code);
        return { tenantId, systemKey, ...account, code };
      })
    );
    rows = await load();
  }
  return Object.fromEntries(
    rows.filter(row => row.key).map(row => [row.key, row.id])
  ) as Record<AccountKey, string>;
}

/** An active cash box or bank account of this company. */
export async function requireMoneyAccount(
  tx: Transaction,
  tenantId: string,
  accountId: string,
  kind?: "cash" | "bank"
) {
  const [account] = await tx
    .select()
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.tenantId, tenantId),
        eq(ledgerAccounts.id, accountId),
        eq(ledgerAccounts.status, "active")
      )
    )
    .limit(1);
  if (!account?.moneyKind || (kind && account.moneyKind !== kind))
    throw fail(
      kind === "bank"
        ? "Choose an active bank account"
        : "Choose an active cash box or bank account"
    );
  return account;
}

/** Writes entries in order and moves those dated in a closed period to its next open day. */
export async function openJournal(tx: Transaction, tenantId: string) {
  const [last] = await tx
    .select({
      value: sql<number>`COALESCE(MAX(${journalEntries.entryNumber}), 0)`,
    })
    .from(journalEntries)
    .where(eq(journalEntries.tenantId, tenantId));
  const [settings] = await tx
    .select()
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId));
  const closed = settings?.closedThrough;
  let entryNumber = Number(last.value);
  return {
    closedThrough: closed ?? null,
    async write(entries: NewEntry[]) {
      const rows = entries.map(({ lines, date, ...entry }) => {
        if (lines.reduce((sum, line) => sum + line.amount, 0) !== 0)
          throw new Error(
            `Unbalanced entry for ${entry.sourceType} ${entry.sourceId}`
          );
        return {
          ...entry,
          id: randomUUID(),
          tenantId,
          entryNumber: ++entryNumber,
          entryDate: closed && date <= closed ? nextDay(closed) : date,
          description: entry.description.slice(0, 500),
          lines,
        };
      });
      for (const part of chunks(rows))
        await tx
          .insert(journalEntries)
          .values(part.map(({ lines, ...entry }) => entry));
      const lineRows = rows.flatMap(row =>
        row.lines
          // A tax line of zero still tells the tax report what was sold at 0%.
          .filter(line => line.amount || line.taxRate !== undefined)
          .map(line => ({
            tenantId,
            entryId: row.id,
            accountId: line.accountId,
            debit: fromCents(Math.max(line.amount, 0)),
            credit: fromCents(Math.max(-line.amount, 0)),
            taxRate: line.taxRate ?? null,
            taxBase:
              line.taxBase === undefined ? null : fromCents(line.taxBase),
          }))
      );
      for (const part of chunks(lineRows))
        await tx.insert(journalLines).values(part);
      return rows.map(row => ({
        id: row.id,
        entryNumber: row.entryNumber,
        entryDate: row.entryDate,
      }));
    },
  };
}

/** Net and tax of document lines, added up for each tax rate. */
export function byTaxRate(
  lines: { taxRate: string; netAmount: string; taxAmount: string }[]
) {
  const rates = new Map<string, { net: number; tax: number }>();
  for (const line of lines) {
    const rate = Number(line.taxRate).toFixed(2);
    const sum = rates.get(rate) ?? { net: 0, tax: 0 };
    sum.net += toCents(line.netAmount);
    sum.tax += toCents(line.taxAmount);
    rates.set(rate, sum);
  }
  return Array.from(rates, ([taxRate, sum]) => ({ taxRate, ...sum }));
}

/** The lines of an entry with both sides swapped. */
export async function oppositeLines(
  tx: Transaction,
  tenantId: string,
  sourceType: string,
  sourceIds: string[]
) {
  const result = new Map<string, EntryLine[]>();
  for (const ids of chunks(sourceIds)) {
    const rows = await tx
      .select({ sourceId: journalEntries.sourceId, line: journalLines })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalLines.entryId, journalEntries.id))
      .where(
        and(
          eq(journalEntries.tenantId, tenantId),
          eq(journalEntries.sourceType, sourceType),
          inArray(journalEntries.sourceId, ids)
        )
      );
    for (const { sourceId, line } of rows)
      result.set(sourceId, [
        ...(result.get(sourceId) ?? []),
        {
          accountId: line.accountId,
          amount: toCents(line.credit) - toCents(line.debit),
          taxRate: line.taxRate ?? undefined,
          taxBase: line.taxBase === null ? undefined : -toCents(line.taxBase),
        },
      ]);
  }
  return result;
}

function grouped<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

const lastDayOf = (month: string) =>
  new Date(Date.parse(nextPeriod(month, "month")) - 86_400_000)
    .toISOString()
    .slice(0, 10);
const salariesOf = (month: string) => `Salaries · ${month.slice(0, 7)}`;

/**
 * Brings the books up to date: every sale, purchase, payment, cheque, expense, approved
 * month of salaries and stock movement that has no entry yet gets one. Screens and reports call this first, so the
 * other parts of the system do not need to know about accounting, and records from
 * before accounting was opened are included. Must run inside the company lock.
 */
export async function postPending(tx: Transaction, tenantId: string) {
  const key = await accountsByKey(tx, tenantId);
  const journal = await openJournal(tx, tenantId);
  const [{ currency }] = await tx
    .select({ currency: tenants.currency })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const { waiting } = await valueStock(tx, tenantId);
  const notPosted = (sourceType: string, id: MySqlColumn): SQL =>
    sql`NOT EXISTS (SELECT 1 FROM ${journalEntries} WHERE ${journalEntries.tenantId} = ${tenantId} AND ${journalEntries.sourceType} = ${sourceType} AND ${journalEntries.sourceId} = ${id})`;

  /** The money side of a payment that is not a cheque. */
  const moneyAccount = (payment: {
    method: string;
    moneyAccountId: string | null;
  }) =>
    payment.moneyAccountId ?? (payment.method === "cash" ? key.cash : key.bank);

  const invoices = await tx
    .select({ invoice: salesInvoices, name: accounts.name })
    .from(salesInvoices)
    .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
    .where(
      and(
        eq(salesInvoices.tenantId, tenantId),
        eq(salesInvoices.currency, currency),
        notPosted("sales_invoice", salesInvoices.id)
      )
    )
    .orderBy(salesInvoices.invoiceNumber);
  for (const part of chunks(invoices)) {
    const lines = grouped(
      await tx
        .select()
        .from(salesOrderLines)
        .where(
          inArray(
            salesOrderLines.orderId,
            part.map(row => row.invoice.orderId)
          )
        ),
      line => line.orderId
    );
    await journal.write(
      part.map(({ invoice, name }) => ({
        date: businessDay(invoice.createdAt),
        sourceType: "sales_invoice",
        sourceId: invoice.id,
        description: `${invoice.invoiceNumber} · ${name}`,
        lines: [
          { accountId: key.receivable, amount: toCents(invoice.total) },
          { accountId: key.sales, amount: -toCents(invoice.netTotal) },
          ...byTaxRate(lines.get(invoice.orderId) ?? []).map(rate => ({
            accountId: key.outputTax,
            amount: -rate.tax,
            taxRate: rate.taxRate,
            taxBase: rate.net,
          })),
        ],
      }))
    );
  }

  const returns = await tx
    .select({ row: salesReturns, invoiceNumber: salesInvoices.invoiceNumber })
    .from(salesReturns)
    .innerJoin(salesInvoices, eq(salesReturns.invoiceId, salesInvoices.id))
    .where(
      and(
        eq(salesReturns.tenantId, tenantId),
        eq(salesInvoices.currency, currency),
        notPosted("sales_return", salesReturns.id)
      )
    )
    .orderBy(salesReturns.returnNumber);
  for (const part of chunks(returns)) {
    const lines = grouped(
      await tx
        .select({
          returnId: salesReturnLines.returnId,
          netAmount: salesReturnLines.netAmount,
          taxAmount: salesReturnLines.taxAmount,
          taxRate: salesOrderLines.taxRate,
        })
        .from(salesReturnLines)
        .innerJoin(
          salesOrderLines,
          eq(salesReturnLines.orderLineId, salesOrderLines.id)
        )
        .where(
          inArray(
            salesReturnLines.returnId,
            part.map(item => item.row.id)
          )
        ),
      line => line.returnId
    );
    await journal.write(
      part.map(({ row, invoiceNumber }) => ({
        date: businessDay(row.createdAt),
        sourceType: "sales_return",
        sourceId: row.id,
        description: `${row.returnNumber} · ${invoiceNumber}`,
        lines: [
          { accountId: key.receivable, amount: -toCents(row.total) },
          { accountId: key.salesReturns, amount: toCents(row.netTotal) },
          ...byTaxRate(lines.get(row.id) ?? []).map(rate => ({
            accountId: key.outputTax,
            amount: rate.tax,
            taxRate: rate.taxRate,
            taxBase: -rate.net,
          })),
        ],
      }))
    );
  }

  const payments = await tx
    .select({
      payment: salesPayments,
      invoiceNumber: salesInvoices.invoiceNumber,
      name: accounts.name,
    })
    .from(salesPayments)
    .innerJoin(salesInvoices, eq(salesPayments.invoiceId, salesInvoices.id))
    .innerJoin(accounts, eq(salesInvoices.accountId, accounts.id))
    .where(
      and(
        eq(salesPayments.tenantId, tenantId),
        eq(salesInvoices.currency, currency),
        notPosted("sales_payment", salesPayments.id)
      )
    )
    .orderBy(salesPayments.createdAt);
  await journal.write(
    payments.map(({ payment, invoiceNumber, name }) => {
      const amount = toCents(payment.amount);
      // A reversal goes back through the account its payment came through.
      const received = payment.reversesPaymentId ? amount < 0 : amount > 0;
      return {
        date: businessDay(payment.createdAt),
        sourceType: "sales_payment",
        sourceId: payment.id,
        // The transfer or cheque number lets the bank statement find it.
        description: [invoiceNumber, name, payment.reference]
          .filter(Boolean)
          .join(" · "),
        lines: [
          {
            accountId:
              payment.method !== "cheque"
                ? moneyAccount(payment)
                : received
                  ? key.chequesReceived
                  : key.chequesIssued,
            amount,
          },
          { accountId: key.receivable, amount: -amount },
        ],
      };
    })
  );

  const bills = await tx
    .select({ invoice: supplierInvoices, name: suppliers.name })
    .from(supplierInvoices)
    .innerJoin(suppliers, eq(supplierInvoices.supplierId, suppliers.id))
    .where(
      and(
        eq(supplierInvoices.tenantId, tenantId),
        eq(supplierInvoices.currency, currency),
        notPosted("supplier_invoice", supplierInvoices.id)
      )
    )
    .orderBy(supplierInvoices.createdAt);
  for (const part of chunks(bills)) {
    const lines = grouped(
      await tx
        .select({
          line: supplierInvoiceLines,
          orderCost: purchaseOrders.unitCost,
        })
        .from(supplierInvoiceLines)
        .leftJoin(
          purchaseOrders,
          eq(supplierInvoiceLines.purchaseOrderId, purchaseOrders.id)
        )
        .where(
          inArray(
            supplierInvoiceLines.invoiceId,
            part.map(item => item.invoice.id)
          )
        ),
      item => item.line.invoiceId
    );
    await journal.write(
      part.map(({ invoice, name }) => {
        const own = lines.get(invoice.id) ?? [];
        return {
          date: invoice.invoiceDate,
          sourceType: "supplier_invoice",
          sourceId: invoice.id,
          description: `${invoice.reference} · ${name}`,
          lines: [
            { accountId: key.payable, amount: -toCents(invoice.total) },
            ...own.flatMap(({ line, orderCost }) => {
              const net = toCents(line.netAmount);
              if (orderCost === null)
                return [
                  {
                    accountId: line.expenseAccountId ?? key.otherExpenses,
                    amount: net,
                  },
                ];
              // Stock was valued at the order's price when it arrived.
              const expected = toCents(orderCost) * line.quantity;
              return [
                { accountId: key.notInvoiced, amount: expected },
                { accountId: key.priceDifference, amount: net - expected },
              ];
            }),
            ...byTaxRate(own.map(item => item.line)).map(rate => ({
              accountId: key.inputTax,
              amount: rate.tax,
              taxRate: rate.taxRate,
              taxBase: rate.net,
            })),
          ],
        };
      })
    );
  }

  const paidOut = await tx
    .select({ payment: supplierPayments, name: suppliers.name })
    .from(supplierPayments)
    .innerJoin(suppliers, eq(supplierPayments.supplierId, suppliers.id))
    .where(
      and(
        eq(supplierPayments.tenantId, tenantId),
        eq(supplierPayments.currency, currency),
        sql`${supplierPayments.method} <> 'advance'`,
        notPosted("supplier_payment", supplierPayments.id)
      )
    )
    .orderBy(supplierPayments.createdAt);
  await journal.write(
    paidOut.map(({ payment, name }) => {
      const amount = toCents(payment.amount);
      return {
        date: payment.paidOn,
        sourceType: "supplier_payment",
        sourceId: payment.id,
        description: [name, payment.reference].filter(Boolean).join(" · "),
        lines: [
          { accountId: key.payable, amount },
          {
            accountId:
              payment.method === "cheque"
                ? key.chequesIssued
                : moneyAccount(payment),
            amount: -amount,
          },
        ],
      };
    })
  );

  // Voided documents: the opposite of what their own entry said.
  const voided = [
    [
      "sales_invoice",
      await tx
        .select({
          id: salesInvoices.id,
          number: sql<string>`${salesInvoices.invoiceNumber}`,
          at: salesInvoices.voidedAt,
          created: salesInvoices.createdAt,
        })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.tenantId, tenantId),
            eq(salesInvoices.status, "voided"),
            notPosted("sales_invoice_void", salesInvoices.id)
          )
        ),
    ],
    [
      "sales_return",
      await tx
        .select({
          id: salesReturns.id,
          number: sql<string>`${salesReturns.returnNumber}`,
          at: salesReturns.voidedAt,
          created: salesReturns.createdAt,
        })
        .from(salesReturns)
        .where(
          and(
            eq(salesReturns.tenantId, tenantId),
            eq(salesReturns.status, "voided"),
            notPosted("sales_return_void", salesReturns.id)
          )
        ),
    ],
    [
      "supplier_invoice",
      await tx
        .select({
          id: supplierInvoices.id,
          number: supplierInvoices.reference,
          at: supplierInvoices.voidedAt,
          created: supplierInvoices.createdAt,
        })
        .from(supplierInvoices)
        .where(
          and(
            eq(supplierInvoices.tenantId, tenantId),
            eq(supplierInvoices.status, "voided"),
            notPosted("supplier_invoice_void", supplierInvoices.id)
          )
        ),
    ],
  ] as const;
  for (const [sourceType, rows] of voided) {
    const lines = await oppositeLines(
      tx,
      tenantId,
      sourceType,
      rows.map(row => row.id)
    );
    await journal.write(
      rows
        .filter(row => lines.has(row.id))
        .map(row => ({
          date: businessDay(row.at ?? row.created),
          sourceType: `${sourceType}_void`,
          sourceId: row.id,
          description: String(row.number),
          lines: lines.get(row.id)!,
        }))
    );
  }

  const chequeSteps = await tx
    .select({ step: chequeEvents, cheque: cheques })
    .from(chequeEvents)
    .innerJoin(cheques, eq(chequeEvents.chequeId, cheques.id))
    .where(
      and(
        eq(chequeEvents.tenantId, tenantId),
        eq(cheques.currency, currency),
        inArray(chequeEvents.event, ["cleared", "uncleared"]),
        notPosted("cheque", chequeEvents.id)
      )
    )
    .orderBy(chequeEvents.createdAt);
  await journal.write(
    chequeSteps.map(({ step, cheque }) => {
      const received = cheque.direction === "received";
      const amount =
        toCents(cheque.amount) *
        (received ? 1 : -1) *
        (step.event === "cleared" ? 1 : -1);
      return {
        date: step.occurredOn,
        sourceType: "cheque",
        sourceId: step.id,
        description: [cheque.number, cheque.bankName]
          .filter(Boolean)
          .join(" · "),
        lines: [
          { accountId: step.moneyAccountId ?? key.bank, amount },
          {
            accountId: received ? key.chequesReceived : key.chequesIssued,
            amount: -amount,
          },
        ],
      };
    })
  );

  const claims = await tx
    .select({ claim: expenseReports, name: users.name })
    .from(expenseReports)
    .innerJoin(users, eq(expenseReports.employeeUserId, users.id))
    .where(
      and(
        eq(expenseReports.tenantId, tenantId),
        eq(expenseReports.currency, currency),
        inArray(expenseReports.status, ["approved", "reimbursed"]),
        // Usually it was already entered when it was approved.
        sql`(${notPosted("expense", expenseReports.id)} OR (${expenseReports.status} = 'reimbursed' AND ${notPosted("expense_paid", expenseReports.id)}))`
      )
    );
  const claimed = claims.length
    ? await tx
        .select({ id: journalEntries.sourceId })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.tenantId, tenantId),
            eq(journalEntries.sourceType, "expense")
          )
        )
    : [];
  const alreadyClaimed = new Set(claimed.map(row => row.id));
  await journal.write(
    claims.flatMap(({ claim, name }) => {
      const amount = toCents(claim.amount);
      const base = {
        sourceId: claim.id,
        description: [name, claim.description].filter(Boolean).join(" · "),
      };
      return [
        ...(alreadyClaimed.has(claim.id)
          ? []
          : [
              {
                ...base,
                date: claim.expenseDate.toISOString().slice(0, 10),
                sourceType: "expense",
                lines: [
                  { accountId: key.travel, amount },
                  { accountId: key.employees, amount: -amount },
                ],
              },
            ]),
        ...(claim.status !== "reimbursed"
          ? []
          : [
              {
                ...base,
                date: businessDay(claim.reviewedAt ?? claim.updatedAt),
                sourceType: "expense_paid",
                lines: [
                  { accountId: key.employees, amount },
                  { accountId: key.cash, amount: -amount },
                ],
              },
            ]),
      ];
    })
  );

  // Salaries are always in Egyptian pounds. The books show a month's totals, not who earns what.
  if (currency === "EGP") {
    const salaries = await tx
      .select({ run: payrollRuns, details: payrollItems.details })
      .from(payrollItems)
      .innerJoin(payrollRuns, eq(payrollItems.runId, payrollRuns.id))
      .where(
        and(
          eq(payrollRuns.tenantId, tenantId),
          eq(payrollRuns.status, "approved"),
          notPosted("payroll", payrollRuns.id)
        )
      )
      .orderBy(payrollRuns.month);
    await journal.write(
      Array.from(grouped(salaries, row => row.run.id).values()).map(
        rows => ({
          date: lastDayOf(rows[0].run.month),
          sourceType: "payroll",
          sourceId: rows[0].run.id,
          description: salariesOf(rows[0].run.month),
          lines: salaryEntry(rows.map(row => row.details)).map(
            ({ account, amount }) => ({ accountId: key[account], amount })
          ),
        })
      )
    );
  }
  // Cancelled months go back on the same date, where the corrected month is entered again.
  const cancelledRuns = await tx
    .select({ id: payrollRuns.id, month: payrollRuns.month })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.tenantId, tenantId),
        eq(payrollRuns.status, "cancelled"),
        notPosted("payroll_cancelled", payrollRuns.id)
      )
    );
  const salaryLines = await oppositeLines(
    tx,
    tenantId,
    "payroll",
    cancelledRuns.map(run => run.id)
  );
  await journal.write(
    cancelledRuns
      .filter(run => salaryLines.has(run.id))
      .map(run => ({
        date: lastDayOf(run.month),
        sourceType: "payroll_cancelled",
        sourceId: run.id,
        description: salariesOf(run.month),
        lines: salaryLines.get(run.id)!,
      }))
  );

  const vehicleCosts = [
    ...(
      await tx
        .select({
          id: fuelLogs.id,
          day: fuelLogs.filledAt,
          cost: fuelLogs.totalCost,
          plate: fleetVehicles.registrationNumber,
        })
        .from(fuelLogs)
        .innerJoin(fleetVehicles, eq(fuelLogs.vehicleId, fleetVehicles.id))
        .where(
          and(
            eq(fuelLogs.tenantId, tenantId),
            eq(fuelLogs.currency, currency),
            sql`${fuelLogs.totalCost} > 0`,
            notPosted("fuel", fuelLogs.id)
          )
        )
    ).map(row => ({ ...row, sourceType: "fuel" })),
    ...(
      await tx
        .select({
          id: fleetMaintenanceRecords.id,
          day: fleetMaintenanceRecords.completedAt,
          cost: fleetMaintenanceRecords.cost,
          plate: fleetVehicles.registrationNumber,
        })
        .from(fleetMaintenanceRecords)
        .innerJoin(
          fleetVehicles,
          eq(fleetMaintenanceRecords.vehicleId, fleetVehicles.id)
        )
        .where(
          and(
            eq(fleetMaintenanceRecords.tenantId, tenantId),
            eq(fleetMaintenanceRecords.status, "completed"),
            sql`${fleetMaintenanceRecords.cost} > 0`,
            notPosted("maintenance", fleetMaintenanceRecords.id)
          )
        )
    ).map(row => ({ ...row, sourceType: "maintenance" })),
  ];
  await journal.write(
    vehicleCosts.map(row => ({
      date: businessDay(row.day ?? undefined),
      sourceType: row.sourceType,
      sourceId: row.id,
      description: row.plate,
      lines: [
        { accountId: key.vehicles, amount: toCents(row.cost!) },
        { accountId: key.cash, amount: -toCents(row.cost!) },
      ],
    }))
  );

  const corrections = await tx
    .select()
    .from(costChanges)
    .where(
      and(
        eq(costChanges.tenantId, tenantId),
        sql`${costChanges.difference} <> 0`,
        notPosted("cost_change", costChanges.id)
      )
    )
    .orderBy(costChanges.createdAt);
  await journal.write(
    corrections.map(row => ({
      date: businessDay(row.createdAt),
      sourceType: "cost_change",
      sourceId: row.id,
      description: row.productName,
      lines: [
        { accountId: key.inventory, amount: toCents(row.difference) },
        { accountId: key.stockLoss, amount: -toCents(row.difference) },
      ],
    }))
  );

  // One entry for all the batches that moved for the same document on the same day.
  const moved = await tx
    .select({
      value: stockValues,
      occurredAt: inventoryStockLedger.occurredAt,
      referenceId: inventoryStockLedger.referenceId,
      productName: inventoryStockLedger.productName,
      reason: inventoryStockLedger.reason,
    })
    .from(stockValues)
    .innerJoin(
      inventoryStockLedger,
      eq(stockValues.ledgerEntryId, inventoryStockLedger.id)
    )
    .where(
      and(
        eq(stockValues.tenantId, tenantId),
        isNull(stockValues.journalEntryId)
      )
    )
    .orderBy(inventoryStockLedger.createdAt);
  const movements = Array.from(
    grouped(moved, row =>
      [
        row.value.counterAccount,
        row.referenceId ?? row.value.ledgerEntryId,
        businessDay(row.occurredAt),
        Number(row.value.value) < 0,
      ].join("|")
    ).values()
  );
  const written = await journal.write(
    movements.map(rows => {
      const amount = rows.reduce(
        (sum, row) => sum + toCents(row.value.value),
        0
      );
      return {
        date: businessDay(rows[0].occurredAt),
        sourceType: "stock",
        sourceId: rows[0].value.ledgerEntryId,
        description: `${Array.from(new Set(rows.map(row => row.productName))).join(", ")} · ${rows[0].reason}`,
        lines: [
          { accountId: key.inventory, amount },
          {
            accountId: key[rows[0].value.counterAccount as AccountKey],
            amount: -amount,
          },
        ],
      };
    })
  );
  for (const [index, rows] of Array.from(movements.entries()))
    for (const part of chunks(rows))
      await tx
        .update(stockValues)
        .set({ journalEntryId: written[index].id })
        .where(
          inArray(
            stockValues.ledgerEntryId,
            part.map(row => row.value.ledgerEntryId)
          )
        );

  return {
    key,
    currency,
    journal,
    /** Products whose stock movements are not in the books, because no cost is known. */
    waiting,
  };
}
