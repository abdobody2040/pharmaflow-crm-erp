import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  products,
  salesInvoices,
  salesOrders,
  salesPayments,
  salesReturns,
  territories,
} from "../../drizzle/schema";
import { accountTiers, accountTypes } from "../../shared/accountImport";
import type { Feature } from "../../shared/features";
import type { ApiScope } from "../../shared/integrations";
import type { appRouter } from "../routers";
import * as show from "./resources";
import { only, type Database } from "./resources";

export type ApiCall = {
  db: Database;
  tenantId: string;
  /**
   * The screens' own procedures. Every change goes through them, so a connected system meets
   * the same rules, prices and audit trail as a person.
   */
  app: ReturnType<typeof appRouter.createCaller>;
  /** The :id in the address. */
  id: string;
};
type Shape = z.ZodObject;
export type ApiRoute = {
  method: "get" | "post" | "patch";
  path: string;
  summary: string;
  /** Empty for what every key may read. */
  scope: ApiScope | null;
  feature: Feature | null;
  query?: Shape;
  body?: Shape;
  reply: z.ZodType;
  status: number;
  run: (
    call: ApiCall,
    input: never
  ) => Promise<unknown | { created: boolean; record: unknown }>;
};

const fail = (
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT",
  message: string
) => new TRPCError({ code, message });
const id = z.string().uuid();
const text = (max: number) => z.string().trim().min(1).max(max);
const amount = z.number().min(0).max(9_999_999).multipleOf(0.01);
const percent = z.number().min(0).max(100).multipleOf(0.01);

const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  cursor: id.optional().describe("nextCursor of the previous page"),
  changedSince: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      "Only records added or changed since this time. Use asOf of the last time you read the list."
    ),
});
type ListQuery = z.infer<typeof listQuery>;
const page = (record: z.ZodType) =>
  z.object({
    data: z.array(record),
    nextCursor: id.nullable().describe("Empty on the last page"),
    asOf: z
      .string()
      .datetime()
      .describe("Send it as changedSince next time to read only what changed"),
  });

type List = (
  db: Database,
  tenantId: string,
  options: show.ListOptions & { where?: SQL }
) => Promise<{ id: string }[]>;

async function readPage(
  { db, tenantId }: ApiCall,
  list: List,
  { limit, cursor, changedSince }: ListQuery,
  where?: SQL
) {
  // A little back, so a change that was still being saved is read again rather than missed.
  const asOf = new Date(Date.now() - 10_000).toISOString();
  const rows = await list(db, tenantId, {
    limit: limit + 1,
    cursor,
    changedSince: changedSince ? new Date(changedSince) : undefined,
    where,
  });
  const data = rows.slice(0, limit);
  return {
    data,
    nextCursor: rows.length > limit ? data[data.length - 1].id : null,
    asOf,
  };
}

async function readOne<T>(rows: Promise<T[]>, name: string): Promise<T> {
  const [row] = await rows;
  if (!row) throw fail("NOT_FOUND", `${name} not found`);
  return row;
}

/** Keeps the type of the input that run receives next to the shapes that check it. */
const route = <Q extends Shape, B extends Shape>(
  definition: Omit<ApiRoute, "run" | "status" | "query" | "body"> & {
    query?: Q;
    body?: B;
    status?: number;
    run: (call: ApiCall, input: z.infer<Q> & z.infer<B>) => Promise<unknown>;
  }
): ApiRoute => ({ status: 200, ...definition }) as ApiRoute;

/**
 * The caller's own reference as a request id, so sending the same order or payment twice, after
 * a lost answer for example, adds it once.
 */
export function requestIdFor(tenantId: string, kind: string, value: string) {
  const hex = createHash("sha256")
    .update(JSON.stringify([tenantId, kind, value]))
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
const reference = (what: string) =>
  text(128).describe(
    `Your own unique number for this ${what}. Sending the same number again returns the first ${what} instead of adding another.`
  );

const customerFields = {
  externalId: text(128).nullable(),
  specialty: text(160).nullable(),
  tier: z.enum(accountTiers),
  territoryCode: text(64).nullable(),
  email: z.string().trim().email().max(320).nullable(),
  phone: text(64).nullable(),
  address: text(3000).nullable(),
};
const newCustomer = z
  .strictObject(customerFields)
  .partial()
  .extend({ name: text(255).min(2), type: z.enum(accountTypes) });
const customerChanges = newCustomer
  .extend({ status: z.enum(["active", "inactive", "archived"]) })
  .partial();

/** Turns the API's customer fields into what the customer screen's procedures take. */
async function accountFields(
  { db, tenantId, id: current }: ApiCall,
  input: z.infer<typeof customerChanges>
) {
  if (input.externalId) {
    const [taken] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, tenantId),
          eq(accounts.externalReference, input.externalId)
        )
      );
    if (taken && taken.id !== current)
      throw fail("CONFLICT", "Another customer already has this externalId");
  }
  let territoryId: string | undefined;
  if (input.territoryCode) {
    const [territory] = await db
      .select({ id: territories.id })
      .from(territories)
      .where(
        and(
          eq(territories.tenantId, tenantId),
          eq(territories.code, input.territoryCode)
        )
      );
    if (!territory) throw fail("BAD_REQUEST", "No territory has this code");
    territoryId = territory.id;
  }
  return {
    territoryId,
    specialty: input.specialty ?? undefined,
    email: input.email ?? undefined,
    phone: input.phone ?? undefined,
    address: input.address ?? undefined,
    externalReference: input.externalId,
  };
}

const customerById = ({ db, tenantId }: ApiCall, customerId: string) =>
  readOne(
    show.customers(db, tenantId, only(eq(accounts.id, customerId))),
    "Customer"
  );
const productById = ({ db, tenantId }: ApiCall, productId: string) =>
  readOne(
    show.productList(db, tenantId, only(eq(products.id, productId))),
    "Product"
  );
const orderWhere = ({ db, tenantId }: ApiCall, where: SQL) =>
  show.orders(db, tenantId, only(where));
const orderById = (call: ApiCall, orderId: string) =>
  readOne(orderWhere(call, eq(salesOrders.id, orderId)), "Order");

const newOrder = z.strictObject({
  reference: reference("order"),
  customerId: id.optional(),
  customerExternalId: text(128)
    .optional()
    .describe("Instead of customerId: the customer's number in your system"),
  note: text(2800).optional(),
  lines: z
    .array(
      z.strictObject({
        productId: id.optional(),
        productCode: text(64).optional().describe("Instead of productId"),
        quantity: z.number().int().positive().max(1_000_000),
        discountPercent: percent.default(0),
      })
    )
    .min(1)
    .max(100),
});

async function createOrder(call: ApiCall, input: z.infer<typeof newOrder>) {
  const { db, tenantId, app } = call;
  if (!input.customerId === !input.customerExternalId)
    throw fail("BAD_REQUEST", "Send either customerId or customerExternalId");
  const customer = await readOne(
    show.customers(
      db,
      tenantId,
      only(
        input.customerId
          ? eq(accounts.id, input.customerId)
          : eq(accounts.externalReference, input.customerExternalId!)
      )
    ),
    "Customer"
  );
  const requestId = requestIdFor(tenantId, "order", input.reference);
  const saved = async () =>
    (await orderWhere(call, eq(salesOrders.requestId, requestId)))[0];
  const earlier = await saved();
  if (earlier && earlier.customer.id !== customer.id)
    throw fail("CONFLICT", "This reference was used for another customer");
  if (earlier) return { created: false, record: earlier };
  const codes = input.lines.flatMap(line => line.productCode ?? []);
  const coded = codes.length
    ? await db
        .select({ id: products.id, code: products.code })
        .from(products)
        .where(
          and(eq(products.tenantId, tenantId), inArray(products.code, codes))
        )
    : [];
  const lines = input.lines.map(({ productCode, productId, ...line }) => {
    if (!productId === !productCode)
      throw fail("BAD_REQUEST", "Send either productId or productCode");
    const found =
      productId ??
      coded.find(row => row.code.toLowerCase() === productCode!.toLowerCase())
        ?.id;
    if (!found)
      throw fail("BAD_REQUEST", `No product has the code ${productCode}`);
    return { ...line, productId: found };
  });
  const { id: orderId } = await app.sales.orders.create({
    requestId,
    accountId: customer.id,
    // People see the other system's number on the order.
    note: [input.reference, input.note].filter(Boolean).join(" · "),
    lines,
  });
  return { created: true, record: await orderById(call, orderId) };
}

const newPayment = z.strictObject({
  reference: reference("payment"),
  invoiceId: id,
  amount: amount.positive(),
  method: z.enum(["cash", "cheque", "bank_transfer", "other"]),
  cheque: z
    .strictObject({
      dueDate: z.string().date(),
      bankName: text(160).optional(),
    })
    .optional()
    .describe(
      "Only for a cheque. Its number is the reference; without a dueDate it is due today."
    ),
});

async function createPayment(call: ApiCall, input: z.infer<typeof newPayment>) {
  const { db, tenantId, app } = call;
  if (input.cheque && input.method !== "cheque")
    throw fail("BAD_REQUEST", "Send cheque only with the method cheque");
  const requestId = requestIdFor(tenantId, "payment", input.reference);
  const [earlier] = await db
    .select({ id: salesPayments.id })
    .from(salesPayments)
    .where(
      and(
        eq(salesPayments.tenantId, tenantId),
        eq(salesPayments.requestId, requestId)
      )
    );
  // Also refuses a used reference with another invoice or amount.
  const saved = await app.sales.payments.record({ ...input, requestId });
  return {
    created: !earlier,
    record: await readOne(
      show.payments(db, tenantId, only(eq(salesPayments.id, saved.id))),
      "Payment"
    ),
  };
}

export const apiRoutes: ApiRoute[] = [
  route({
    method: "get",
    path: "/company",
    summary: "The company this key belongs to. Use it to test the connection.",
    scope: null,
    feature: null,
    reply: z.object({
      name: z.string(),
      currency: z.string(),
      permissions: z.array(z.string()),
    }),
    // Answered by the server itself, which already holds the key.
    run: async () => null,
  }),
  route({
    method: "get",
    path: "/customers",
    summary: "Customers",
    scope: "crm.read",
    feature: null,
    query: listQuery.extend({
      externalId: text(128)
        .optional()
        .describe("Finds one customer by its number in your system"),
    }),
    reply: page(show.customer),
    run: (call, { externalId, ...query }) =>
      readPage(
        call,
        show.customers,
        query,
        externalId ? eq(accounts.externalReference, externalId) : undefined
      ),
  }),
  route({
    method: "get",
    path: "/customers/:id",
    summary: "One customer",
    scope: "crm.read",
    feature: null,
    reply: show.customer,
    run: call => customerById(call, call.id),
  }),
  route({
    method: "post",
    path: "/customers",
    summary: "Add a customer",
    scope: "crm.write",
    feature: null,
    body: newCustomer,
    reply: show.customer,
    status: 201,
    run: async (call, input) => {
      const { id: created } = await call.app.crm.accounts.create({
        ...(await accountFields(call, input)),
        name: input.name,
        accountType: input.type,
        tier: input.tier,
      });
      return customerById(call, created);
    },
  }),
  route({
    method: "patch",
    path: "/customers/:id",
    summary:
      "Change a customer. Fields you leave out stay as they are; null empties one.",
    scope: "crm.write",
    feature: null,
    body: customerChanges,
    reply: show.customer,
    run: async (call, changes) => {
      const input = { ...(await customerById(call, call.id)), ...changes };
      await call.app.crm.accounts.update({
        ...(await accountFields(call, input)),
        id: call.id,
        name: input.name,
        accountType: input.type,
        tier: input.tier,
        status: input.status,
      });
      return customerById(call, call.id);
    },
  }),
  route({
    method: "get",
    path: "/products",
    summary: "Products and their list prices",
    scope: "products.read",
    feature: "sales",
    query: listQuery.extend({ code: text(64).optional() }),
    reply: page(show.product),
    run: (call, { code, ...query }) =>
      readPage(
        call,
        show.productList,
        query,
        code ? eq(products.code, code) : undefined
      ),
  }),
  route({
    method: "get",
    path: "/products/:id",
    summary: "One product",
    scope: "products.read",
    feature: "sales",
    reply: show.product,
    run: call => productById(call, call.id),
  }),
  route({
    method: "post",
    path: "/products",
    summary: "Add a product, priced in the company's currency",
    scope: "products.write",
    feature: "sales",
    body: z.strictObject({
      code: text(64),
      name: text(255).min(2),
      unitPrice: amount,
      taxRate: percent.default(0),
    }),
    reply: show.product,
    status: 201,
    run: async (call, input) => {
      const { id: created } = await call.app.sales.products.create(input);
      return productById(call, created);
    },
  }),
  route({
    method: "patch",
    path: "/products/:id",
    summary: "Change a product's price, tax or status",
    scope: "products.write",
    feature: "sales",
    body: z
      .strictObject({
        unitPrice: amount,
        taxRate: percent,
        status: z.enum(["active", "archived"]),
      })
      .partial(),
    reply: show.product,
    run: async (call, changes) => {
      const { taxRate, status } = await productById(call, call.id);
      await call.app.sales.products.update({
        id: call.id,
        taxRate,
        status,
        ...changes,
      });
      return productById(call, call.id);
    },
  }),
  route({
    method: "get",
    path: "/warehouses",
    summary: "Warehouses",
    scope: "inventory.read",
    feature: "inventory",
    reply: z.object({ data: z.array(show.warehouse) }),
    run: async ({ db, tenantId }) => ({
      data: await show.warehouses(db, tenantId),
    }),
  }),
  route({
    method: "get",
    path: "/stock",
    summary: "What is in stock now, for each warehouse and batch",
    scope: "inventory.read",
    feature: "inventory",
    query: z.strictObject({
      warehouseId: id.optional(),
      productCode: text(64).optional(),
    }),
    reply: z.object({ data: z.array(show.stock) }),
    run: async ({ db, tenantId }, query) => ({
      data: await show.stockBalances(db, tenantId, query),
    }),
  }),
  route({
    method: "get",
    path: "/orders",
    summary: "Orders",
    scope: "orders.read",
    feature: "sales",
    query: listQuery.extend({
      status: z.enum(["submitted", "invoiced", "cancelled"]).optional(),
    }),
    reply: page(show.order),
    run: (call, { status, ...query }) =>
      readPage(
        call,
        show.orders,
        query,
        status ? eq(salesOrders.status, status) : undefined
      ),
  }),
  route({
    method: "get",
    path: "/orders/:id",
    summary: "One order",
    scope: "orders.read",
    feature: "sales",
    reply: show.order,
    run: call => orderById(call, call.id),
  }),
  route({
    method: "post",
    path: "/orders",
    summary:
      "Submit an order. Prices, free units and tax come from PharmaFlow; a manager issues the invoice.",
    scope: "orders.write",
    feature: "sales",
    body: newOrder,
    reply: show.order,
    status: 201,
    run: createOrder,
  }),
  route({
    method: "post",
    path: "/orders/:id/cancel",
    summary: "Cancel an order that is not invoiced yet",
    scope: "orders.write",
    feature: "sales",
    reply: show.order,
    run: async call => {
      await orderById(call, call.id);
      await call.app.sales.orders.cancel({ id: call.id });
      return orderById(call, call.id);
    },
  }),
  route({
    method: "get",
    path: "/invoices",
    summary: "Invoices, with what is paid and what is left",
    scope: "invoices.read",
    feature: "sales",
    query: listQuery.extend({ customerId: id.optional() }),
    reply: page(show.invoice),
    run: (call, { customerId, ...query }) =>
      readPage(
        call,
        show.invoices,
        query,
        customerId ? eq(salesInvoices.accountId, customerId) : undefined
      ),
  }),
  route({
    method: "get",
    path: "/invoices/:id",
    summary: "One invoice",
    scope: "invoices.read",
    feature: "sales",
    reply: show.invoice,
    run: ({ db, tenantId, id: invoiceId }) =>
      readOne(
        show.invoices(db, tenantId, only(eq(salesInvoices.id, invoiceId))),
        "Invoice"
      ),
  }),
  route({
    method: "get",
    path: "/returns",
    summary: "Returned goods and their credit",
    scope: "invoices.read",
    feature: "sales",
    query: listQuery.extend({ invoiceId: id.optional() }),
    reply: page(show.salesReturn),
    run: (call, { invoiceId, ...query }) =>
      readPage(
        call,
        show.returns,
        query,
        invoiceId ? eq(salesReturns.invoiceId, invoiceId) : undefined
      ),
  }),
  route({
    method: "get",
    path: "/payments",
    summary: "Payments, refunds and reversals",
    scope: "invoices.read",
    feature: "sales",
    query: listQuery.extend({ invoiceId: id.optional() }),
    reply: page(show.payment),
    run: (call, { invoiceId, ...query }) =>
      readPage(
        call,
        show.payments,
        query,
        invoiceId ? eq(salesPayments.invoiceId, invoiceId) : undefined
      ),
  }),
  route({
    method: "post",
    path: "/payments",
    summary: "Record money a customer paid on an invoice",
    scope: "payments.write",
    feature: "sales",
    body: newPayment,
    reply: show.payment,
    status: 201,
    run: createPayment,
  }),
];
