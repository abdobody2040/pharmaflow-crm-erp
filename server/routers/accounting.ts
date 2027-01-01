import { createHash, randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accountingSettings,
  accounts,
  bankStatementLines,
  chequeEvents,
  cheques,
  journalEntries,
  journalLines,
  ledgerAccounts,
  salesInvoices,
  salesPayments,
  supplierInvoices,
  supplierPayments,
  suppliers,
} from "../../drizzle/schema";
import {
  growsOnDebit,
  ledgerAccountTypes,
  type LedgerAccountType,
} from "../../shared/accounting";
import { maxStatementRows } from "../../shared/bankStatement";
import { appendAuditEvent } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { matchStatement } from "../services/bankMatching";
import { businessDay } from "../services/businessDay";
import {
  reverseSalesPayment,
  reverseSupplierPayment,
} from "../services/cheques";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import {
  accountsByKey,
  oppositeLines,
  postPending,
  requireMoneyAccount,
  type EntryLine,
} from "../services/ledger";
import { fromCents, toCents } from "../services/sales";
import { router, tenantRoleProcedure } from "../_core/trpc";

const readers = ["admin", "accountant", "exec"] as const;
const bookkeepers = ["admin", "accountant"] as const;
const id = z.string().uuid();
const day = z.string().date();
const range = z.object({ from: day, to: day });
const amount = z.number().positive().max(999_999_999).multipleOf(0.01);
const text = z.string().trim().min(3).max(500);

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

const audit = (
  scope: TenantScope,
  entityType: string,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string,
  operation: "create" | "status_change" = "create"
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType,
    entityId,
    eventType,
    operation,
    oldValue: null,
    newValue,
    reason,
  });

type Books = Awaited<ReturnType<typeof postPending>>;

/** Runs `work` on books that include everything recorded so far. */
const withBooks = <T>(
  tenantId: string,
  work: (tx: Transaction, books: Books) => Promise<T>
) =>
  inCompanyLock(tenantId, async tx =>
    work(tx, await postPending(tx, tenantId))
  );

const chart = (tx: Transaction, tenantId: string) =>
  tx
    .select()
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.tenantId, tenantId))
    .orderBy(ledgerAccounts.code);

/** Debits and credits of every account in cents, for the days from `from` to `to`. */
async function movements(
  tx: Transaction,
  tenantId: string,
  { from, to }: { from?: string; to?: string }
) {
  const rows = await tx
    .select({
      accountId: journalLines.accountId,
      debit: sql<string>`SUM(${journalLines.debit})`,
      credit: sql<string>`SUM(${journalLines.credit})`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.entryId, journalEntries.id))
    .where(
      and(
        eq(journalLines.tenantId, tenantId),
        from ? gte(journalEntries.entryDate, from) : undefined,
        to ? lte(journalEntries.entryDate, to) : undefined
      )
    )
    .groupBy(journalLines.accountId);
  return new Map(
    rows.map(row => [
      row.accountId,
      { debit: toCents(row.debit), credit: toCents(row.credit) },
    ])
  );
}

const dayBefore = (date: string) => {
  const before = new Date(`${date}T00:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  return before.toISOString().slice(0, 10);
};

/** Each account of the chosen types with its amount on the side where it grows. */
function amountsOf(
  rows: Awaited<ReturnType<typeof chart>>,
  sums: Awaited<ReturnType<typeof movements>>,
  types: LedgerAccountType[]
) {
  return rows
    .filter(row => types.includes(row.type) && sums.has(row.id))
    .map(row => {
      const { debit, credit } = sums.get(row.id)!;
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        systemKey: row.systemKey,
        type: row.type,
        cents: growsOnDebit(row.type) ? debit - credit : credit - debit,
      };
    })
    .filter(row => row.cents !== 0);
}

const shown = (rows: ReturnType<typeof amountsOf>) =>
  rows.map(({ cents, ...row }) => ({ ...row, amount: fromCents(cents) }));
const sum = (rows: { cents: number }[]) =>
  rows.reduce((total, row) => total + row.cents, 0);

/** Income less expenses, split so the gross profit on goods shows on its own. */
async function profit(
  tx: Transaction,
  tenantId: string,
  days: { from?: string; to?: string }
) {
  const rows = await chart(tx, tenantId);
  const sums = await movements(tx, tenantId, days);
  const income = amountsOf(rows, sums, ["income"]);
  const expenses = amountsOf(rows, sums, ["expense"]);
  const isGoods = (row: { systemKey: string | null }) =>
    row.systemKey === "costOfSales" || row.systemKey === "priceDifference";
  const isSales = (row: { systemKey: string | null }) =>
    row.systemKey === "sales" || row.systemKey === "salesReturns";
  const sales = income.filter(isSales);
  const goods = expenses.filter(isGoods);
  return {
    sales,
    goods,
    otherIncome: income.filter(row => !isSales(row)),
    expenses: expenses.filter(row => !isGoods(row)),
    gross: sum(sales) - sum(goods),
    net: sum(income) - sum(expenses),
  };
}

async function requireAccounts(
  tx: Transaction,
  tenantId: string,
  accountIds: string[]
) {
  const unique = Array.from(new Set(accountIds));
  const rows = await tx
    .select()
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.tenantId, tenantId),
        eq(ledgerAccounts.status, "active"),
        inArray(ledgerAccounts.id, unique)
      )
    );
  if (rows.length !== unique.length) throw fail("Choose an active account");
  return rows;
}

/** An entry written by a person. The closed days stay as they were reported. */
async function writeByHand(
  scope: TenantScope,
  books: Books,
  entry: { date: string; description: string; lines: EntryLine[] },
  source: { type: string; id: string } = { type: "manual", id: randomUUID() }
) {
  const { closedThrough } = books.journal;
  if (closedThrough && entry.date <= closedThrough)
    throw fail("This day is in a closed period");
  const [written] = await books.journal.write([
    {
      ...entry,
      sourceType: source.type,
      sourceId: source.id,
      createdBy: scope.userId,
    },
  ]);
  return written;
}

const lineText = (entry: { description: string; reference: string | null }) =>
  `${entry.description} ${entry.reference ?? ""}`;

/** Lines of a bank account that no statement line has confirmed yet. */
const unmatchedBookLines = (
  tx: Transaction,
  tenantId: string,
  accountId: string
) =>
  tx
    .select({
      id: journalLines.id,
      date: journalEntries.entryDate,
      description: journalEntries.description,
      sourceType: journalEntries.sourceType,
      debit: journalLines.debit,
      credit: journalLines.credit,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.entryId, journalEntries.id))
    .where(
      and(
        eq(journalLines.tenantId, tenantId),
        eq(journalLines.accountId, accountId),
        isNull(journalLines.statementLineId)
      )
    )
    .orderBy(journalEntries.entryDate);

async function linkLines(
  tx: Transaction,
  statementLineId: string,
  journalLineIds: string[]
) {
  await tx
    .update(journalLines)
    .set({ statementLineId })
    .where(inArray(journalLines.id, journalLineIds));
  await tx
    .update(bankStatementLines)
    .set({ status: "matched" })
    .where(eq(bankStatementLines.id, statementLineId));
}

async function autoMatch(tx: Transaction, tenantId: string, accountId: string) {
  const open = await tx
    .select()
    .from(bankStatementLines)
    .where(
      and(
        eq(bankStatementLines.tenantId, tenantId),
        eq(bankStatementLines.accountId, accountId),
        eq(bankStatementLines.status, "open")
      )
    )
    .orderBy(bankStatementLines.lineDate);
  if (!open.length) return 0;
  const books = await unmatchedBookLines(tx, tenantId, accountId);
  const pairs = matchStatement(
    open.map(line => ({
      id: line.id,
      date: line.lineDate,
      text: lineText(line),
      amount: toCents(line.amount),
    })),
    books.map(line => ({
      id: line.id,
      date: line.date,
      text: line.description,
      amount: toCents(line.debit) - toCents(line.credit),
    }))
  );
  for (const pair of pairs)
    await linkLines(tx, pair.statementLineId, [pair.journalLineId]);
  return pairs.length;
}

async function openStatementLine(
  tx: Transaction,
  tenantId: string,
  lineId: string
) {
  const [line] = await tx
    .select()
    .from(bankStatementLines)
    .where(
      and(
        eq(bankStatementLines.tenantId, tenantId),
        eq(bankStatementLines.id, lineId)
      )
    )
    .limit(1);
  if (line?.status !== "open")
    throw fail("This statement line is already matched");
  return line;
}

export const accountingRouter = router({
  overview: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    return withBooks(tenantId, async (tx, books) => {
      const today = businessDay();
      const month = `${today.slice(0, 7)}-01`;
      const rows = await chart(tx, tenantId);
      const sums = await movements(tx, tenantId, {});
      const balance = (accountId: string) => {
        const row = sums.get(accountId);
        return row ? row.debit - row.credit : 0;
      };
      const thisMonth = await profit(tx, tenantId, { from: month, to: today });
      const [otherCurrency] = await tx
        .select({ count: sql<string>`COUNT(*)`.mapWith(Number) })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.tenantId, tenantId),
            sql`${salesInvoices.currency} <> ${books.currency}`
          )
        );
      return {
        currency: books.currency,
        closedThrough: books.journal.closedThrough,
        waiting: books.waiting,
        otherCurrencyInvoices: Number(otherCurrency.count),
        money: rows
          .filter(
            row => row.moneyKind && (row.status === "active" || balance(row.id))
          )
          .map(row => ({
            id: row.id,
            name: row.name,
            systemKey: row.systemKey,
            moneyKind: row.moneyKind!,
            balance: fromCents(balance(row.id)),
          })),
        receivable: fromCents(balance(books.key.receivable)),
        payable: fromCents(-balance(books.key.payable)),
        chequesReceived: fromCents(balance(books.key.chequesReceived)),
        chequesIssued: fromCents(-balance(books.key.chequesIssued)),
        stock: fromCents(balance(books.key.inventory)),
        month: {
          from: month,
          sales: fromCents(sum(thisMonth.sales)),
          gross: fromCents(thisMonth.gross),
          net: fromCents(thisMonth.net),
        },
      };
    });
  }),

  accounts: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      return withBooks(tenantId, async tx => {
        const sums = await movements(tx, tenantId, {});
        return (await chart(tx, tenantId)).map(row => {
          const { debit, credit } = sums.get(row.id) ?? { debit: 0, credit: 0 };
          return {
            ...row,
            balance: fromCents(
              growsOnDebit(row.type) ? debit - credit : credit - debit
            ),
          };
        });
      });
    }),
    /** Cash boxes and bank accounts, for the people who record money. */
    money: tenantRoleProcedure(["admin", "manager", "accountant"]).query(
      async ({ ctx }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return inCompanyLock(tenantId, async tx => {
          await accountsByKey(tx, tenantId);
          return (await chart(tx, tenantId))
            .filter(row => row.moneyKind && row.status === "active")
            .map(({ id, name, systemKey, moneyKind }) => ({
              id,
              name,
              systemKey,
              moneyKind: moneyKind!,
            }));
        });
      }
    ),
    save: tenantRoleProcedure(bookkeepers)
      .input(
        z
          .object({
            /** Left out for a new account. */
            id: id.optional(),
            code: z.string().trim().min(1).max(16),
            name: z.string().trim().min(2).max(160),
            type: z.enum(ledgerAccountTypes),
            moneyKind: z.enum(["cash", "bank"]).optional(),
            bankAccountNumber: z.string().trim().max(64).optional(),
            status: z.enum(["active", "archived"]).default("active"),
          })
          .refine(
            account => !account.moneyKind || account.type === "asset",
            "A cash box or bank account is an asset"
          )
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const accountId = input.id ?? randomUUID();
        await withBooks(scope.tenantId, async tx => {
          const rows = await chart(tx, scope.tenantId);
          if (rows.some(row => row.code === input.code && row.id !== input.id))
            throw fail("Another account already has this number");
          const values = {
            code: input.code,
            name: input.name,
            bankAccountNumber: input.bankAccountNumber || null,
            status: input.status,
          };
          if (!input.id) {
            await tx.insert(ledgerAccounts).values({
              ...values,
              id: accountId,
              tenantId: scope.tenantId,
              type: input.type,
              moneyKind: input.moneyKind ?? null,
            });
            return;
          }
          const current = rows.find(row => row.id === input.id);
          if (!current) throw fail("Account not found");
          if (input.status === "archived") {
            if (current.systemKey)
              throw fail("The system uses this account, so it stays open");
            const balance = (await movements(tx, scope.tenantId, {})).get(
              current.id
            );
            if (balance && balance.debit !== balance.credit)
              throw fail("Only an account with a zero balance can be closed");
          }
          // Its type stays, because past reports were built on it.
          await tx
            .update(ledgerAccounts)
            .set(values)
            .where(eq(ledgerAccounts.id, current.id));
        });
        await audit(
          scope,
          "ledger_account",
          accountId,
          input.id ? "ledger_account.updated" : "ledger_account.created",
          input,
          input.id ? "Account changed" : "Account added",
          input.id ? "status_change" : "create"
        );
        return { id: accountId };
      }),
    /** Every movement of one account with its running balance. */
    statement: tenantRoleProcedure(readers)
      .input(range.extend({ accountId: id }))
      .query(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async (tx, books) => {
          const account = (await chart(tx, tenantId)).find(
            row => row.id === input.accountId
          );
          if (!account) throw fail("Account not found");
          const side = growsOnDebit(account.type) ? 1 : -1;
          const before = (
            await movements(tx, tenantId, { to: dayBefore(input.from) })
          ).get(account.id);
          const opening = before ? (before.debit - before.credit) * side : 0;
          const rows = await tx
            .select({
              id: journalLines.id,
              entryNumber: journalEntries.entryNumber,
              date: journalEntries.entryDate,
              sourceType: journalEntries.sourceType,
              description: journalEntries.description,
              debit: journalLines.debit,
              credit: journalLines.credit,
            })
            .from(journalLines)
            .innerJoin(
              journalEntries,
              eq(journalLines.entryId, journalEntries.id)
            )
            .where(
              and(
                eq(journalLines.tenantId, tenantId),
                eq(journalLines.accountId, account.id),
                gte(journalEntries.entryDate, input.from),
                lte(journalEntries.entryDate, input.to),
                sql`${journalLines.debit} <> ${journalLines.credit}`
              )
            )
            .orderBy(journalEntries.entryDate, journalEntries.entryNumber);
          let balance = opening;
          return {
            account,
            currency: books.currency,
            opening: fromCents(opening),
            rows: rows.map(row => {
              balance += (toCents(row.debit) - toCents(row.credit)) * side;
              return { ...row, balance: fromCents(balance) };
            }),
            closing: fromCents(balance),
          };
        });
      }),
  }),

  entries: router({
    list: tenantRoleProcedure(readers)
      .input(range)
      .query(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async (tx, books) => {
          const limit = 300;
          const entries = await tx
            .select()
            .from(journalEntries)
            .where(
              and(
                eq(journalEntries.tenantId, tenantId),
                gte(journalEntries.entryDate, input.from),
                lte(journalEntries.entryDate, input.to)
              )
            )
            .orderBy(desc(journalEntries.entryNumber))
            .limit(limit + 1);
          const visible = entries.slice(0, limit);
          const ids = visible.map(entry => entry.id);
          const lines = ids.length
            ? await tx
                .select({
                  id: journalLines.id,
                  entryId: journalLines.entryId,
                  debit: journalLines.debit,
                  credit: journalLines.credit,
                  accountName: ledgerAccounts.name,
                  systemKey: ledgerAccounts.systemKey,
                })
                .from(journalLines)
                .innerJoin(
                  ledgerAccounts,
                  eq(journalLines.accountId, ledgerAccounts.id)
                )
                .where(
                  and(
                    inArray(journalLines.entryId, ids),
                    sql`${journalLines.debit} <> ${journalLines.credit}`
                  )
                )
            : [];
          const reversed = ids.length
            ? await tx
                .select({ id: journalEntries.sourceId })
                .from(journalEntries)
                .where(
                  and(
                    eq(journalEntries.tenantId, tenantId),
                    eq(journalEntries.sourceType, "reversal")
                  )
                )
            : [];
          return {
            currency: books.currency,
            more: entries.length > limit,
            entries: visible.map(entry => ({
              ...entry,
              canReverse:
                entry.sourceType === "manual" &&
                !reversed.some(row => row.id === entry.sourceId),
              lines: lines
                .filter(line => line.entryId === entry.id)
                .sort((a, b) => Number(b.debit) - Number(a.debit)),
            })),
          };
        });
      }),
    create: tenantRoleProcedure(bookkeepers)
      .input(
        z.object({
          requestId: id,
          date: day,
          description: text,
          lines: z
            .array(
              z.object({
                accountId: id,
                debit: z.number().min(0).max(999_999_999).multipleOf(0.01),
                credit: z.number().min(0).max(999_999_999).multipleOf(0.01),
              })
            )
            .min(2)
            .max(100),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const lines = input.lines.map(line => {
          if (!line.debit === !line.credit)
            throw fail("Each line needs an amount on one side only");
          return {
            accountId: line.accountId,
            amount: toCents(line.debit) - toCents(line.credit),
          };
        });
        if (lines.reduce((total, line) => total + line.amount, 0))
          throw fail("The two sides of the entry are not equal");
        const { entry, repeated } = await withBooks(
          scope.tenantId,
          async (tx, books) => {
            const saved = await savedEntry(tx, scope.tenantId, input.requestId);
            if (saved) return { entry: saved, repeated: true };
            await requireAccounts(
              tx,
              scope.tenantId,
              lines.map(line => line.accountId)
            );
            const entry = await writeByHand(
              scope,
              books,
              { date: input.date, description: input.description, lines },
              { type: "manual", id: input.requestId }
            );
            return { entry, repeated: false };
          }
        );
        if (!repeated)
          await audit(
            scope,
            "journal_entry",
            entry.id,
            "journal_entry.created",
            input,
            "Entry written by hand"
          );
        return entry;
      }),
    reverse: tenantRoleProcedure(bookkeepers)
      .input(z.object({ id, date: day, reason: text }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const written = await withBooks(scope.tenantId, async (tx, books) => {
          const [entry] = await tx
            .select()
            .from(journalEntries)
            .where(
              and(
                eq(journalEntries.tenantId, scope.tenantId),
                eq(journalEntries.id, input.id)
              )
            )
            .limit(1);
          if (entry?.sourceType !== "manual")
            throw fail(
              "Correct this from the invoice, payment or record it came from"
            );
          if (await savedEntry(tx, scope.tenantId, entry.sourceId, "reversal"))
            throw fail("This entry is already reversed");
          const lines = await oppositeLines(tx, scope.tenantId, "manual", [
            entry.sourceId,
          ]);
          return writeByHand(
            scope,
            books,
            {
              date: input.date,
              description: `${entry.entryNumber} · ${input.reason}`,
              lines: lines.get(entry.sourceId)!,
            },
            { type: "reversal", id: entry.sourceId }
          );
        });
        await audit(
          scope,
          "journal_entry",
          written.id,
          "journal_entry.reversed",
          { reversesEntryId: input.id },
          input.reason
        );
        return written;
      }),
  }),

  /** Everyday money in and out, without writing both sides of an entry. */
  money: router({
    record: tenantRoleProcedure(bookkeepers)
      .input(
        z.object({
          requestId: id,
          kind: z.enum(["paid", "received", "moved"]),
          moneyAccountId: id,
          /** What it was for, or the account it was moved to. */
          accountId: id,
          amount,
          /** The amount includes tax at this rate. */
          taxRate: z.number().min(0).max(100).multipleOf(0.01).default(0),
          date: day,
          description: text,
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.accountId === input.moneyAccountId)
          throw fail("Choose two different accounts");
        const { entry, repeated } = await withBooks(
          scope.tenantId,
          async (tx, books) => {
            const saved = await savedEntry(tx, scope.tenantId, input.requestId);
            if (saved) return { entry: saved, repeated: true };
            await requireMoneyAccount(tx, scope.tenantId, input.moneyAccountId);
            if (input.kind === "moved")
              await requireMoneyAccount(tx, scope.tenantId, input.accountId);
            else await requireAccounts(tx, scope.tenantId, [input.accountId]);
            const total = toCents(input.amount);
            const net =
              input.kind === "paid" && input.taxRate
                ? Math.round(total / (1 + input.taxRate / 100))
                : total;
            const out = input.kind === "received" ? -1 : 1;
            const entry = await writeByHand(
              scope,
              books,
              {
                date: input.date,
                description: input.description,
                lines: [
                  { accountId: input.accountId, amount: net * out },
                  { accountId: input.moneyAccountId, amount: -total * out },
                  ...(net === total
                    ? []
                    : [
                        {
                          accountId: books.key.inputTax,
                          amount: total - net,
                          taxRate: input.taxRate.toFixed(2),
                          taxBase: net,
                        },
                      ]),
                ],
              },
              { type: "manual", id: input.requestId }
            );
            return { entry, repeated: false };
          }
        );
        if (!repeated)
          await audit(
            scope,
            "journal_entry",
            entry.id,
            `money.${input.kind}`,
            input,
            input.description
          );
        return entry;
      }),
  }),

  cheques: router({
    list: tenantRoleProcedure([...readers, "manager"]).query(
      async ({ ctx }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return inCompanyLock(tenantId, async tx => {
          const rows = await tx
            .select({
              cheque: cheques,
              customer: accounts.name,
              invoiceNumber: salesInvoices.invoiceNumber,
              supplier: suppliers.name,
              supplierReference: supplierInvoices.reference,
            })
            .from(cheques)
            .leftJoin(
              salesPayments,
              eq(cheques.salesPaymentId, salesPayments.id)
            )
            .leftJoin(
              salesInvoices,
              eq(salesPayments.invoiceId, salesInvoices.id)
            )
            .leftJoin(accounts, eq(salesInvoices.accountId, accounts.id))
            .leftJoin(
              supplierPayments,
              eq(cheques.supplierPaymentId, supplierPayments.id)
            )
            .leftJoin(suppliers, eq(supplierPayments.supplierId, suppliers.id))
            .leftJoin(
              supplierInvoices,
              eq(supplierPayments.invoiceId, supplierInvoices.id)
            )
            .where(eq(cheques.tenantId, tenantId))
            // Those still open come first, nearest due date first.
            .orderBy(
              sql`${cheques.status} NOT IN ('held', 'deposited')`,
              cheques.dueDate
            )
            .limit(1000);
          return rows.map(row => ({
            ...row.cheque,
            party: row.customer ?? row.supplier ?? "",
            invoice: row.invoiceNumber?.toString() ?? row.supplierReference,
          }));
        });
      }
    ),
    change: tenantRoleProcedure(bookkeepers)
      .input(
        z.object({
          id,
          event: z.enum(["deposited", "cleared", "uncleared", "returned"]),
          moneyAccountId: id.optional(),
          date: day,
          note: z.string().trim().max(500).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.date > businessDay()) throw fail("The date is in the future");
        const reversalId = await inCompanyLock(scope.tenantId, async tx => {
          const [cheque] = await tx
            .select()
            .from(cheques)
            .where(
              and(
                eq(cheques.tenantId, scope.tenantId),
                eq(cheques.id, input.id)
              )
            )
            .limit(1);
          if (!cheque) throw fail("Cheque not found");
          const allowed = {
            deposited: ["held"],
            cleared: ["held", "deposited"],
            uncleared: ["cleared"],
            returned: ["held", "deposited"],
          }[input.event];
          if (
            !allowed.includes(cheque.status) ||
            (input.event === "deposited" && cheque.direction === "issued")
          )
            throw fail("This step does not fit the cheque's current state");
          if (input.event === "returned") {
            const end = {
              status: "returned" as const,
              note: input.note,
              occurredOn: input.date,
            };
            if (cheque.salesPaymentId) {
              const [payment] = await tx
                .select()
                .from(salesPayments)
                .where(eq(salesPayments.id, cheque.salesPaymentId));
              return reverseSalesPayment(tx, scope, payment, end);
            } else {
              const [payment] = await tx
                .select()
                .from(supplierPayments)
                .where(eq(supplierPayments.id, cheque.supplierPaymentId!));
              await reverseSupplierPayment(tx, scope, payment, end);
            }
            return;
          }
          if (input.event === "cleared") {
            if (!input.moneyAccountId) throw fail("Choose a bank account");
            await requireMoneyAccount(
              tx,
              scope.tenantId,
              input.moneyAccountId,
              "bank"
            );
          }
          const moneyAccountId =
            input.event === "cleared"
              ? input.moneyAccountId!
              : cheque.moneyAccountId;
          await tx
            .update(cheques)
            .set(
              input.event === "uncleared"
                ? {
                    status:
                      cheque.direction === "issued" ? "held" : "deposited",
                    moneyAccountId: null,
                  }
                : { status: input.event, moneyAccountId }
            )
            .where(eq(cheques.id, cheque.id));
          await tx.insert(chequeEvents).values({
            tenantId: scope.tenantId,
            chequeId: cheque.id,
            event: input.event,
            moneyAccountId,
            note: input.note || null,
            occurredOn: input.date,
            createdBy: scope.userId,
          });
        });
        await audit(
          scope,
          "cheque",
          input.id,
          `cheque.${input.event}`,
          input,
          input.note || "Cheque state changed",
          "status_change"
        );
        // Connected systems hear about the debt that came back.
        if (reversalId)
          await audit(
            scope,
            "sales_payment",
            reversalId,
            "sales_payment.reversed",
            { chequeId: input.id },
            "The bank returned the customer's cheque"
          );
        return { success: true } as const;
      }),
  }),

  bank: router({
    /** The bank's lines and our own lines that have not been matched with each other. */
    open: tenantRoleProcedure(readers)
      .input(z.object({ accountId: id }))
      .query(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async (tx, books) => {
          await requireMoneyAccount(tx, tenantId, input.accountId, "bank");
          const statement = await tx
            .select()
            .from(bankStatementLines)
            .where(
              and(
                eq(bankStatementLines.tenantId, tenantId),
                eq(bankStatementLines.accountId, input.accountId)
              )
            )
            .orderBy(bankStatementLines.lineDate);
          const book = await unmatchedBookLines(tx, tenantId, input.accountId);
          const balance = (await movements(tx, tenantId, {})).get(
            input.accountId
          );
          return {
            currency: books.currency,
            balance: fromCents(balance ? balance.debit - balance.credit : 0),
            open: statement.filter(line => line.status === "open"),
            matched: statement
              .filter(line => line.status === "matched")
              .slice(-100)
              .reverse(),
            matchedTotal: fromCents(
              statement
                .filter(line => line.status === "matched")
                .reduce((total, line) => total + toCents(line.amount), 0)
            ),
            book: book.map(({ debit, credit, ...line }) => ({
              ...line,
              amount: fromCents(toCents(debit) - toCents(credit)),
            })),
          };
        });
      }),
    import: tenantRoleProcedure(bookkeepers)
      .input(
        z.object({
          accountId: id,
          lines: z
            .array(
              z.object({
                date: day,
                description: z.string().trim().max(500),
                reference: z.string().trim().max(160),
                amount: z
                  .number()
                  .min(-999_999_999)
                  .max(999_999_999)
                  .multipleOf(0.01)
                  .refine(value => value !== 0),
              })
            )
            .min(1)
            .max(maxStatementRows),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const result = await withBooks(scope.tenantId, async tx => {
          await requireMoneyAccount(
            tx,
            scope.tenantId,
            input.accountId,
            "bank"
          );
          // Two equal lines on one day are both kept, so each gets its place among equals.
          const seen = new Map<string, number>();
          const rows = input.lines.map(line => {
            const content = JSON.stringify([
              line.date,
              line.description,
              line.reference,
              line.amount.toFixed(2),
            ]);
            const place = seen.get(content) ?? 0;
            seen.set(content, place + 1);
            return {
              tenantId: scope.tenantId,
              accountId: input.accountId,
              lineDate: line.date,
              description: line.description,
              reference: line.reference || null,
              amount: line.amount.toFixed(2),
              fingerprint: createHash("sha256")
                .update(`${place}|${content}`)
                .digest("hex"),
              createdBy: scope.userId,
            };
          });
          const known = new Set(
            (
              await tx
                .select({ fingerprint: bankStatementLines.fingerprint })
                .from(bankStatementLines)
                .where(eq(bankStatementLines.accountId, input.accountId))
            ).map(row => row.fingerprint)
          );
          const fresh = rows.filter(row => !known.has(row.fingerprint));
          if (fresh.length) await tx.insert(bankStatementLines).values(fresh);
          return {
            added: fresh.length,
            repeated: rows.length - fresh.length,
            matched: await autoMatch(tx, scope.tenantId, input.accountId),
          };
        });
        await audit(
          scope,
          "bank_statement",
          input.accountId,
          "bank_statement.imported",
          result,
          "Bank statement imported"
        );
        return result;
      }),
    autoMatch: tenantRoleProcedure(bookkeepers)
      .input(z.object({ accountId: id }))
      .mutation(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async tx => ({
          matched: await autoMatch(tx, tenantId, input.accountId),
        }));
      }),
    match: tenantRoleProcedure(bookkeepers)
      .input(
        z.object({ lineId: id, journalLineIds: z.array(id).min(1).max(200) })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const line = await openStatementLine(
            tx,
            scope.tenantId,
            input.lineId
          );
          const chosen = (
            await unmatchedBookLines(tx, scope.tenantId, line.accountId)
          ).filter(row => input.journalLineIds.includes(row.id));
          const total = chosen.reduce(
            (all, row) => all + toCents(row.debit) - toCents(row.credit),
            0
          );
          if (
            chosen.length !== new Set(input.journalLineIds).size ||
            total !== toCents(line.amount)
          )
            throw fail("The chosen lines do not add up to the bank's amount");
          await linkLines(tx, line.id, input.journalLineIds);
        });
        await audit(
          scope,
          "bank_statement_line",
          input.lineId,
          "bank_statement.matched",
          input,
          "Bank line matched by hand",
          "status_change"
        );
        return { success: true } as const;
      }),
    unmatch: tenantRoleProcedure(bookkeepers)
      .input(z.object({ lineId: id }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          await tx
            .update(journalLines)
            .set({ statementLineId: null })
            .where(
              and(
                eq(journalLines.tenantId, scope.tenantId),
                eq(journalLines.statementLineId, input.lineId)
              )
            );
          await tx
            .update(bankStatementLines)
            .set({ status: "open" })
            .where(
              and(
                eq(bankStatementLines.tenantId, scope.tenantId),
                eq(bankStatementLines.id, input.lineId)
              )
            );
        });
        await audit(
          scope,
          "bank_statement_line",
          input.lineId,
          "bank_statement.unmatched",
          input,
          "Bank line match removed",
          "status_change"
        );
        return { success: true } as const;
      }),
    /** Enters something only the bank knew about, such as its charges, and matches it. */
    enter: tenantRoleProcedure(bookkeepers)
      .input(z.object({ lineId: id, accountId: id, description: text }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const entry = await withBooks(scope.tenantId, async (tx, books) => {
          const line = await openStatementLine(
            tx,
            scope.tenantId,
            input.lineId
          );
          if (input.accountId === line.accountId)
            throw fail("Choose two different accounts");
          await requireAccounts(tx, scope.tenantId, [input.accountId]);
          const cents = toCents(line.amount);
          const [written] = await books.journal.write([
            {
              // A bank line from a closed month is entered on the next open day.
              date: line.lineDate,
              description: input.description,
              sourceType: "manual",
              sourceId: randomUUID(),
              createdBy: scope.userId,
              lines: [
                { accountId: line.accountId, amount: cents },
                { accountId: input.accountId, amount: -cents },
              ],
            },
          ]);
          const [own] = await tx
            .select({ id: journalLines.id })
            .from(journalLines)
            .where(
              and(
                eq(journalLines.entryId, written.id),
                eq(journalLines.accountId, line.accountId)
              )
            );
          await linkLines(tx, line.id, [own.id]);
          return written;
        });
        await audit(
          scope,
          "journal_entry",
          entry.id,
          "journal_entry.created",
          input,
          "Entered from the bank statement"
        );
        return entry;
      }),
  }),

  reports: router({
    trialBalance: tenantRoleProcedure(readers)
      .input(range)
      .query(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async (tx, books) => {
          const before = await movements(tx, tenantId, {
            to: dayBefore(input.from),
          });
          const during = await movements(tx, tenantId, input);
          const none = { debit: 0, credit: 0 };
          const rows = (await chart(tx, tenantId))
            .map(account => {
              const first = before.get(account.id) ?? none;
              const moved = during.get(account.id) ?? none;
              const opening = first.debit - first.credit;
              return {
                account,
                opening,
                ...moved,
                closing: opening + moved.debit - moved.credit,
              };
            })
            .filter(row => row.opening || row.debit || row.credit);
          const total = (field: "debit" | "credit") =>
            fromCents(rows.reduce((all, row) => all + row[field], 0));
          return {
            currency: books.currency,
            rows: rows.map(({ account, ...row }) => ({
              id: account.id,
              code: account.code,
              name: account.name,
              systemKey: account.systemKey,
              // Above zero is a debit balance and below zero a credit balance.
              opening: fromCents(row.opening),
              debit: fromCents(row.debit),
              credit: fromCents(row.credit),
              closing: fromCents(row.closing),
            })),
            debit: total("debit"),
            credit: total("credit"),
          };
        });
      }),
    profitLoss: tenantRoleProcedure(readers)
      .input(range)
      .query(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async (tx, books) => {
          const result = await profit(tx, tenantId, input);
          return {
            currency: books.currency,
            waiting: books.waiting,
            sales: shown(result.sales),
            salesTotal: fromCents(sum(result.sales)),
            goods: shown(result.goods),
            gross: fromCents(result.gross),
            otherIncome: shown(result.otherIncome),
            expenses: shown(result.expenses),
            expensesTotal: fromCents(sum(result.expenses)),
            net: fromCents(result.net),
          };
        });
      }),
    balanceSheet: tenantRoleProcedure(readers)
      .input(z.object({ on: day }))
      .query(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async (tx, books) => {
          const rows = await chart(tx, tenantId);
          const sums = await movements(tx, tenantId, { to: input.on });
          const assets = amountsOf(rows, sums, ["asset"]);
          const liabilities = amountsOf(rows, sums, ["liability"]);
          const equity = amountsOf(rows, sums, ["equity"]);
          const { net } = await profit(tx, tenantId, { to: input.on });
          return {
            currency: books.currency,
            waiting: books.waiting,
            assets: shown(assets),
            assetsTotal: fromCents(sum(assets)),
            liabilities: shown(liabilities),
            liabilitiesTotal: fromCents(sum(liabilities)),
            equity: shown(equity),
            /** Everything earned until that day; years are not closed into another account. */
            profit: fromCents(net),
            equityTotal: fromCents(sum(equity) + net),
          };
        });
      }),
    /** Tax charged on sales less tax paid on purchases, for each rate. */
    tax: tenantRoleProcedure(readers)
      .input(range)
      .query(async ({ ctx, input }) => {
        const { tenantId } = resolveTenantScope(ctx.user!);
        return withBooks(tenantId, async (tx, books) => {
          const lines = await tx
            .select({
              accountId: journalLines.accountId,
              taxRate: journalLines.taxRate,
              base: sql<string>`COALESCE(SUM(${journalLines.taxBase}), 0)`,
              debit: sql<string>`SUM(${journalLines.debit})`,
              credit: sql<string>`SUM(${journalLines.credit})`,
            })
            .from(journalLines)
            .innerJoin(
              journalEntries,
              eq(journalLines.entryId, journalEntries.id)
            )
            .where(
              and(
                eq(journalLines.tenantId, tenantId),
                inArray(journalLines.accountId, [
                  books.key.outputTax,
                  books.key.inputTax,
                ]),
                gte(journalEntries.entryDate, input.from),
                lte(journalEntries.entryDate, input.to)
              )
            )
            .groupBy(journalLines.accountId, journalLines.taxRate)
            .orderBy(desc(journalLines.taxRate));
          const side = (accountId: string, sign: 1 | -1) => {
            const rows = lines
              .filter(line => line.accountId === accountId)
              .map(line => ({
                /** Empty for tax entered by hand, whose rate is not known. */
                taxRate: line.taxRate,
                base: line.base,
                cents: (toCents(line.debit) - toCents(line.credit)) * sign,
              }));
            return {
              total: sum(rows),
              rows: rows.map(({ cents, ...row }) => ({
                ...row,
                tax: fromCents(cents),
              })),
            };
          };
          const sales = side(books.key.outputTax, -1);
          const purchases = side(books.key.inputTax, 1);
          return {
            currency: books.currency,
            sales: sales.rows,
            salesTax: fromCents(sales.total),
            purchases: purchases.rows,
            purchasesTax: fromCents(purchases.total),
            due: fromCents(sales.total - purchases.total),
          };
        });
      }),
  }),

  period: router({
    /** Closes the days up to `through`. Only an administrator can open closed days again. */
    close: tenantRoleProcedure(bookkeepers)
      .input(z.object({ through: day.nullable() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (input.through && input.through >= businessDay())
          throw fail("Only days that have ended can be closed");
        await withBooks(scope.tenantId, async (tx, books) => {
          const before = books.journal.closedThrough;
          if (
            before &&
            (!input.through || input.through < before) &&
            scope.role !== "admin"
          )
            throw fail("Only an administrator can open a closed period");
          const value = { closedThrough: input.through };
          await tx
            .insert(accountingSettings)
            .values({ tenantId: scope.tenantId, ...value })
            .onDuplicateKeyUpdate({ set: value });
        });
        await audit(
          scope,
          "accounting_period",
          scope.tenantId,
          "accounting_period.closed_through",
          input,
          "Closed days changed",
          "status_change"
        );
        return input;
      }),
  }),
});

/** The entry an earlier copy of the same request already wrote, if there is one. */
async function savedEntry(
  tx: Transaction,
  tenantId: string,
  sourceId: string,
  sourceType = "manual"
) {
  const [saved] = await tx
    .select({
      id: journalEntries.id,
      entryNumber: journalEntries.entryNumber,
      entryDate: journalEntries.entryDate,
    })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.tenantId, tenantId),
        eq(journalEntries.sourceType, sourceType),
        eq(journalEntries.sourceId, sourceId)
      )
    )
    .limit(1);
  return saved;
}
