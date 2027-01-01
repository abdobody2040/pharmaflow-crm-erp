import {
  and,
  asc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { z } from "zod";
import {
  accounts,
  inventorySites,
  inventoryStockLedger,
  products,
  salesInvoices,
  salesOrderLines,
  salesOrders,
  salesPayments,
  salesReturnLines,
  salesReturns,
  territories,
} from "../../drizzle/schema";
import { companyCurrencies } from "../../shared/currency";
import { accountTiers, accountTypes } from "../../shared/accountImport";
import type { WebhookEvent } from "../../shared/integrations";
import type { getDb } from "../db";

/**
 * What other systems see. Every field is named here on purpose: a column added to a table later
 * (a cost, for example) stays inside PharmaFlow until someone adds it.
 */
export type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const id = z.string().uuid();
const time = z.string().datetime();
const day = z.string().date();
const money = z.number();
const currency = z.enum(companyCurrencies);

export const customer = z.object({
  id,
  externalId: z
    .string()
    .nullable()
    .describe("The customer's number in your own system"),
  name: z.string(),
  type: z.enum(accountTypes),
  specialty: z.string().nullable(),
  tier: z.enum(accountTiers),
  territoryCode: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  status: z.enum(["active", "inactive", "archived"]),
  createdAt: time,
  updatedAt: time,
});
export const product = z.object({
  id,
  code: z.string(),
  name: z.string(),
  unitPrice: money,
  currency,
  taxRate: z.number().describe("Percent"),
  status: z.enum(["active", "archived"]),
  createdAt: time,
  updatedAt: time,
});
export const warehouse = z.object({
  id,
  code: z.string(),
  name: z.string(),
  type: z.string(),
  status: z.enum(["active", "inactive"]),
});
export const stock = z.object({
  warehouseId: id,
  productName: z.string(),
  productCode: z
    .string()
    .nullable()
    .describe("Empty when the item is not in the product list"),
  lotNumber: z.string().nullable(),
  expiryDate: day.nullable(),
  quantity: z.number(),
});
const buyer = z.object({
  id,
  externalId: z.string().nullable(),
  name: z.string(),
});
const line = z.object({
  id,
  productId: id,
  productCode: z.string(),
  productName: z.string(),
  quantity: z.number(),
  bonusQuantity: z
    .number()
    .describe("Free units on top of quantity; they leave the warehouse too"),
  unitPrice: money,
  discountPercent: z.number(),
  taxRate: z.number(),
  netAmount: money,
  taxAmount: money,
});
export const order = z.object({
  id,
  number: z.number(),
  status: z.enum(["submitted", "invoiced", "cancelled"]),
  customer: buyer,
  note: z.string().nullable(),
  invoiceId: id.nullable(),
  currency,
  netTotal: money,
  taxTotal: money,
  total: money,
  lines: z.array(line),
  createdAt: time,
  updatedAt: time,
});
export const invoice = z.object({
  id,
  number: z.number(),
  orderId: id,
  status: z.enum(["issued", "voided"]),
  customer: buyer,
  warehouseId: id,
  dueDate: day,
  currency,
  netTotal: money,
  taxTotal: money,
  total: money,
  returned: money.describe("Value of goods the customer sent back"),
  paid: money,
  outstanding: money.describe(
    "What the customer still owes; negative when they are owed money"
  ),
  lines: z.array(line),
  issuedAt: time,
  voidedAt: time.nullable(),
});
export const payment = z.object({
  id,
  invoiceId: id,
  amount: money.describe("Negative for a refund or a reversal"),
  currency,
  method: z.enum(["cash", "cheque", "bank_transfer", "other"]),
  reference: z.string().nullable(),
  reversesPaymentId: id.nullable(),
  createdAt: time,
});
export const salesReturn = z.object({
  id,
  number: z.number(),
  invoiceId: id,
  status: z.enum(["issued", "voided"]),
  reason: z.string(),
  currency,
  netTotal: money,
  taxTotal: money,
  total: money,
  lines: z.array(
    z.object({
      orderLineId: id,
      productName: z.string(),
      lotNumber: z.string().nullable(),
      expiryDate: day.nullable(),
      quantity: z.number(),
      bonusQuantity: z.number(),
      condition: z.enum(["sellable", "damaged"]),
      netAmount: money,
      taxAmount: money,
    })
  ),
  createdAt: time,
  voidedAt: time.nullable(),
});

export type ListOptions = {
  limit: number;
  cursor?: string;
  changedSince?: Date;
};
/** Narrows a list; an undefined condition is left out. */
type Filter = ListOptions & { where?: SQL };
export const only = (where: SQL | undefined): Filter => ({ limit: 1, where });

const iso = (value: Date) => value.toISOString();
const isoOrNull = (value: Date | null) => value && iso(value);
/** As text, so the server's time zone cannot move a date by a day. */
const dayText = (column: SQL.Aliased | SQL | object) =>
  sql<string | null>`DATE_FORMAT(${column}, '%Y-%m-%d')`;

const buyerColumns = {
  id: accounts.id,
  externalId: accounts.externalReference,
  name: accounts.name,
};

export async function customers(
  db: Database,
  tenantId: string,
  { limit, cursor, changedSince, where }: Filter
): Promise<z.infer<typeof customer>[]> {
  const rows = await db
    .select({ account: accounts, territoryCode: territories.code })
    .from(accounts)
    .leftJoin(territories, eq(territories.id, accounts.territoryId))
    .where(
      and(
        eq(accounts.tenantId, tenantId),
        cursor ? gt(accounts.id, cursor) : undefined,
        changedSince ? gte(accounts.updatedAt, changedSince) : undefined,
        where
      )
    )
    .orderBy(asc(accounts.id))
    .limit(limit);
  return rows.map(({ account, territoryCode }) => ({
    id: account.id,
    externalId: account.externalReference,
    name: account.name,
    type: account.accountType,
    specialty: account.specialty,
    tier: account.tier,
    territoryCode,
    email: account.email,
    phone: account.phone,
    address: account.address,
    status: account.status,
    createdAt: iso(account.createdAt),
    updatedAt: iso(account.updatedAt),
  }));
}

export async function productList(
  db: Database,
  tenantId: string,
  { limit, cursor, changedSince, where }: Filter
): Promise<z.infer<typeof product>[]> {
  const rows = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.tenantId, tenantId),
        cursor ? gt(products.id, cursor) : undefined,
        changedSince ? gte(products.updatedAt, changedSince) : undefined,
        where
      )
    )
    .orderBy(asc(products.id))
    .limit(limit);
  return rows.map(row => ({
    id: row.id,
    code: row.code,
    name: row.name,
    unitPrice: Number(row.unitPrice),
    currency: row.currency,
    taxRate: Number(row.taxRate),
    status: row.status,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }));
}

export const warehouses = (
  db: Database,
  tenantId: string
): Promise<z.infer<typeof warehouse>[]> =>
  db
    .select({
      id: inventorySites.id,
      code: inventorySites.code,
      name: inventorySites.name,
      type: inventorySites.siteType,
      status: inventorySites.status,
    })
    .from(inventorySites)
    .where(eq(inventorySites.tenantId, tenantId))
    .orderBy(asc(inventorySites.code));

export async function stockBalances(
  db: Database,
  tenantId: string,
  filter: { warehouseId?: string; productCode?: string }
): Promise<z.infer<typeof stock>[]> {
  const ledger = inventoryStockLedger;
  const quantity = sql<string>`SUM(${ledger.quantityDelta})`;
  const rows = await db
    .select({
      warehouseId: ledger.siteId,
      productName: ledger.productName,
      productCode: products.code,
      lotNumber: ledger.lotNumber,
      expiryDate: dayText(ledger.expiryDate),
      quantity,
    })
    .from(ledger)
    .leftJoin(
      products,
      and(
        eq(products.tenantId, ledger.tenantId),
        eq(products.name, ledger.productName)
      )
    )
    .where(
      and(
        eq(ledger.tenantId, tenantId),
        filter.warehouseId ? eq(ledger.siteId, filter.warehouseId) : undefined,
        filter.productCode ? eq(products.code, filter.productCode) : undefined
      )
    )
    .groupBy(
      ledger.siteId,
      ledger.productName,
      products.code,
      ledger.lotNumber,
      ledger.expiryDate
    )
    .having(sql`SUM(${ledger.quantityDelta}) <> 0`)
    .orderBy(ledger.productName, ledger.expiryDate);
  return rows.map(row => ({ ...row, quantity: Number(row.quantity) }));
}

async function orderLines(db: Database, orderIds: string[]) {
  const rows = orderIds.length
    ? await db
        .select({ line: salesOrderLines, productCode: products.code })
        .from(salesOrderLines)
        .innerJoin(products, eq(products.id, salesOrderLines.productId))
        .where(inArray(salesOrderLines.orderId, orderIds))
    : [];
  return (orderId: string): z.infer<typeof line>[] =>
    rows
      .filter(row => row.line.orderId === orderId)
      .map(({ line, productCode }) => ({
        id: line.id,
        productId: line.productId,
        productCode,
        productName: line.productName,
        quantity: line.quantity,
        bonusQuantity: line.bonusQuantity,
        unitPrice: Number(line.unitPrice),
        discountPercent: Number(line.discountPercent),
        taxRate: Number(line.taxRate),
        netAmount: Number(line.netAmount),
        taxAmount: Number(line.taxAmount),
      }));
}

const totals = (row: {
  netTotal: string;
  taxTotal: string;
  total: string;
}) => ({
  netTotal: Number(row.netTotal),
  taxTotal: Number(row.taxTotal),
  total: Number(row.total),
});

export async function orders(
  db: Database,
  tenantId: string,
  { limit, cursor, changedSince, where }: Filter
): Promise<z.infer<typeof order>[]> {
  const rows = await db
    .select({
      order: salesOrders,
      customer: buyerColumns,
      invoiceId: salesInvoices.id,
    })
    .from(salesOrders)
    .innerJoin(accounts, eq(accounts.id, salesOrders.accountId))
    .leftJoin(salesInvoices, eq(salesInvoices.orderId, salesOrders.id))
    .where(
      and(
        eq(salesOrders.tenantId, tenantId),
        cursor ? gt(salesOrders.id, cursor) : undefined,
        changedSince ? gte(salesOrders.updatedAt, changedSince) : undefined,
        where
      )
    )
    .orderBy(asc(salesOrders.id))
    .limit(limit);
  const linesOf = await orderLines(
    db,
    rows.map(row => row.order.id)
  );
  return rows.map(({ order, customer, invoiceId }) => ({
    id: order.id,
    number: order.orderNumber,
    status: order.status,
    customer,
    note: order.note,
    invoiceId,
    currency: order.currency,
    ...totals(order),
    lines: linesOf(order.id),
    createdAt: iso(order.createdAt),
    updatedAt: iso(order.updatedAt),
  }));
}

export async function invoices(
  db: Database,
  tenantId: string,
  { limit, cursor, changedSince, where }: Filter
): Promise<z.infer<typeof invoice>[]> {
  const paid = alias(salesPayments, "paid");
  const back = alias(salesReturns, "back");
  const rows = await db
    .select({
      invoice: salesInvoices,
      customer: buyerColumns,
      paid: sql<string>`COALESCE((SELECT SUM(p.amount) FROM salesPayments p WHERE p.invoiceId = ${salesInvoices.id}), 0)`,
      returned: sql<string>`COALESCE((SELECT SUM(r.total) FROM salesReturns r WHERE r.invoiceId = ${salesInvoices.id} AND r.status = 'issued'), 0)`,
    })
    .from(salesInvoices)
    .innerJoin(accounts, eq(accounts.id, salesInvoices.accountId))
    .where(
      and(
        eq(salesInvoices.tenantId, tenantId),
        cursor ? gt(salesInvoices.id, cursor) : undefined,
        // A payment or a return changes what is left on the invoice.
        changedSince
          ? or(
              gte(salesInvoices.createdAt, changedSince),
              gte(salesInvoices.voidedAt, changedSince),
              exists(
                db
                  .select({ id: paid.id })
                  .from(paid)
                  .where(
                    and(
                      eq(paid.invoiceId, salesInvoices.id),
                      gte(paid.createdAt, changedSince)
                    )
                  )
              ),
              exists(
                db
                  .select({ id: back.id })
                  .from(back)
                  .where(
                    and(
                      eq(back.invoiceId, salesInvoices.id),
                      or(
                        gte(back.createdAt, changedSince),
                        gte(back.voidedAt, changedSince)
                      )
                    )
                  )
              )
            )
          : undefined,
        where
      )
    )
    .orderBy(asc(salesInvoices.id))
    .limit(limit);
  const linesOf = await orderLines(
    db,
    rows.map(row => row.invoice.orderId)
  );
  return rows.map(({ invoice, customer, paid, returned }) => ({
    id: invoice.id,
    number: invoice.invoiceNumber,
    orderId: invoice.orderId,
    status: invoice.status,
    customer,
    warehouseId: invoice.siteId,
    dueDate: invoice.dueDate,
    currency: invoice.currency,
    ...totals(invoice),
    returned: Number(returned),
    paid: Number(paid),
    outstanding:
      invoice.status === "voided"
        ? 0
        : Number(
            (Number(invoice.total) - Number(returned) - Number(paid)).toFixed(2)
          ),
    lines: linesOf(invoice.orderId),
    issuedAt: iso(invoice.createdAt),
    voidedAt: isoOrNull(invoice.voidedAt),
  }));
}

export async function payments(
  db: Database,
  tenantId: string,
  { limit, cursor, changedSince, where }: Filter
): Promise<z.infer<typeof payment>[]> {
  const rows = await db
    .select({ payment: salesPayments, currency: salesInvoices.currency })
    .from(salesPayments)
    .innerJoin(salesInvoices, eq(salesInvoices.id, salesPayments.invoiceId))
    .where(
      and(
        eq(salesPayments.tenantId, tenantId),
        cursor ? gt(salesPayments.id, cursor) : undefined,
        changedSince ? gte(salesPayments.createdAt, changedSince) : undefined,
        where
      )
    )
    .orderBy(asc(salesPayments.id))
    .limit(limit);
  return rows.map(({ payment, currency }) => ({
    id: payment.id,
    invoiceId: payment.invoiceId,
    amount: Number(payment.amount),
    currency,
    method: payment.method,
    reference: payment.reference,
    reversesPaymentId: payment.reversesPaymentId,
    createdAt: iso(payment.createdAt),
  }));
}

export async function returns(
  db: Database,
  tenantId: string,
  { limit, cursor, changedSince, where }: Filter
): Promise<z.infer<typeof salesReturn>[]> {
  const rows = await db
    .select({ row: salesReturns, currency: salesInvoices.currency })
    .from(salesReturns)
    .innerJoin(salesInvoices, eq(salesInvoices.id, salesReturns.invoiceId))
    .where(
      and(
        eq(salesReturns.tenantId, tenantId),
        cursor ? gt(salesReturns.id, cursor) : undefined,
        changedSince
          ? or(
              gte(salesReturns.createdAt, changedSince),
              gte(salesReturns.voidedAt, changedSince)
            )
          : undefined,
        where
      )
    )
    .orderBy(asc(salesReturns.id))
    .limit(limit);
  const lines = rows.length
    ? await db
        .select({
          returnId: salesReturnLines.returnId,
          orderLineId: salesReturnLines.orderLineId,
          productName: salesReturnLines.productName,
          lotNumber: salesReturnLines.lotNumber,
          expiryDate: dayText(salesReturnLines.expiryDate),
          quantity: salesReturnLines.quantity,
          bonusQuantity: salesReturnLines.bonusQuantity,
          condition: salesReturnLines.condition,
          netAmount: salesReturnLines.netAmount,
          taxAmount: salesReturnLines.taxAmount,
        })
        .from(salesReturnLines)
        .where(
          inArray(
            salesReturnLines.returnId,
            rows.map(({ row }) => row.id)
          )
        )
    : [];
  return rows.map(({ row, currency }) => ({
    id: row.id,
    number: row.returnNumber,
    invoiceId: row.invoiceId,
    status: row.status,
    reason: row.reason,
    currency,
    ...totals(row),
    lines: lines
      .filter(line => line.returnId === row.id)
      .map(({ returnId: _return, ...line }) => ({
        ...line,
        netAmount: Number(line.netAmount),
        taxAmount: Number(line.taxAmount),
      })),
    createdAt: iso(row.createdAt),
    voidedAt: isoOrNull(row.voidedAt),
  }));
}

const loaders = {
  customer: (db: Database, tenantId: string, id: string) =>
    customers(db, tenantId, only(eq(accounts.id, id))),
  product: (db: Database, tenantId: string, id: string) =>
    productList(db, tenantId, only(eq(products.id, id))),
  order: (db: Database, tenantId: string, id: string) =>
    orders(db, tenantId, only(eq(salesOrders.id, id))),
  invoice: (db: Database, tenantId: string, id: string) =>
    invoices(db, tenantId, only(eq(salesInvoices.id, id))),
  payment: (db: Database, tenantId: string, id: string) =>
    payments(db, tenantId, only(eq(salesPayments.id, id))),
  return: (db: Database, tenantId: string, id: string) =>
    returns(db, tenantId, only(eq(salesReturns.id, id))),
};

/** The record a webhook message is about, as it is now and as the API shows it. */
export async function eventRecord(
  db: Database,
  tenantId: string,
  event: WebhookEvent,
  recordId: string
) {
  const kind = event.slice(0, event.indexOf(".")) as keyof typeof loaders;
  return (await loaders[kind](db, tenantId, recordId))[0] ?? null;
}
