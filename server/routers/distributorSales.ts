import { createHash, randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, like, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  distributorFiles,
  distributorNames,
  distributorSalesRows,
  products,
  territories,
} from "../../drizzle/schema";
import {
  maxUploadRows,
  nameKey,
  nameKinds,
  plainName,
  salesRowSchema,
  type NameKind,
} from "../../shared/distributorSales";
import { isPeriodStart, periodAt } from "../../shared/incentives";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import { companyCurrency } from "../services/currency";
import { compareMonth } from "../services/distributorSales";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const readers = ["admin", "manager", "exec"] as const;
const id = z.string().uuid();
const month = z
  .string()
  .date()
  .refine(
    value =>
      isPeriodStart(value, "month") && value <= periodAt(new Date(), "month"),
    "Choose a month from the list"
  );

const fail = (
  message: string,
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" = "BAD_REQUEST"
) => new TRPCError({ code, message });

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

const audit = (
  scope: TenantScope,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string
) =>
  appendAuditEvent({
    tenantId: scope.tenantId,
    actorUserId: scope.userId,
    entityType: "distributor_sales",
    entityId,
    eventType,
    operation: "status_change",
    oldValue: null,
    newValue,
    reason,
  });

type Name = { code: string | null; name: string };
const hash = (name: Name) =>
  createHash("sha256").update(nameKey(name)).digest("hex");

/** Finds the one record with a name. Two records with the same name are left to a person. */
function byName<T extends { id: string }>(
  rows: T[],
  names: (row: T) => string[]
) {
  const found = new Map<string, string | null>();
  for (const row of rows)
    for (const name of Array.from(new Set(names(row).map(plainName))))
      found.set(name, found.has(name) ? null : row.id);
  return (name: Name) =>
    found.get(plainName(name.name)) ??
    (name.code ? found.get(plainName(name.code)) : null) ??
    null;
}

/** Saves the names seen for the first time, linked where the company has the same name. */
async function saveNames(
  tx: Transaction,
  tenantId: string,
  distributorId: string,
  kind: NameKind,
  names: Name[]
) {
  const known = new Map(
    (
      await tx
        .select({ id: distributorNames.id, hash: distributorNames.nameHash })
        .from(distributorNames)
        .where(
          and(
            eq(distributorNames.distributorId, distributorId),
            eq(distributorNames.kind, kind)
          )
        )
    ).map(row => [row.hash, row.id])
  );
  const fresh = new Map(
    names
      .map(name => [hash(name), name] as const)
      .filter(([key]) => !known.has(key))
  );
  if (!fresh.size) return known;
  let link: (name: Name) => object;
  if (kind === "customer") {
    const find = byName(
      await tx
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .where(
          and(
            eq(accounts.tenantId, tenantId),
            eq(accounts.status, "active"),
            ne(accounts.accountType, "distributor")
          )
        ),
      row => [row.name]
    );
    // A customer code is the distributor's own, so only the name can match.
    link = name => ({ accountId: find({ ...name, code: null }) });
  } else if (kind === "area") {
    const find = byName(
      await tx
        .select({
          id: territories.id,
          name: territories.name,
          code: territories.code,
        })
        .from(territories)
        .where(eq(territories.tenantId, tenantId)),
      row => [row.name, row.code]
    );
    link = name => ({ territoryId: find(name) });
  } else {
    const find = byName(
      await tx
        .select({ id: products.id, name: products.name, code: products.code })
        .from(products)
        .where(eq(products.tenantId, tenantId)),
      row => [row.name, row.code]
    );
    link = name => ({ productId: find(name) });
  }
  const rows = Array.from(fresh, ([nameHash, name]) => ({
    id: randomUUID() as string,
    tenantId,
    distributorId,
    kind,
    nameHash,
    ...name,
    ...link(name),
  }));
  for (let start = 0; start < rows.length; start += 500)
    await tx.insert(distributorNames).values(rows.slice(start, start + 500));
  for (const row of rows) known.set(row.nameHash, row.id);
  return known;
}

const targetColumns = {
  customer: "accountId",
  area: "territoryId",
  product: "productId",
} as const;

async function assertTarget(
  tx: Transaction,
  tenantId: string,
  kind: NameKind,
  targetId: string
) {
  const table = { customer: accounts, area: territories, product: products }[
    kind
  ];
  const [found] = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, targetId), eq(table.tenantId, tenantId)));
  if (!found) throw fail("Choose a name from the list", "NOT_FOUND");
}

export const distributorSalesRouter = router({
  /** The company's customers of type distributor. */
  distributors: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const scope = resolveTenantScope(ctx.user!);
    return (await database())
      .select({ id: accounts.id, name: accounts.name })
      .from(accounts)
      .where(
        and(
          eq(accounts.tenantId, scope.tenantId),
          eq(accounts.accountType, "distributor"),
          eq(accounts.status, "active")
        )
      )
      .orderBy(accounts.name);
  }),

  files: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      return (await database())
        .select({
          id: distributorFiles.id,
          distributorId: distributorFiles.distributorId,
          distributor: accounts.name,
          month: distributorFiles.month,
          fileName: distributorFiles.fileName,
          status: distributorFiles.status,
          createdAt: distributorFiles.createdAt,
          rows: sql<number>`COUNT(${distributorSalesRows.id})`,
          units: sql<string>`COALESCE(SUM(${distributorSalesRows.quantity}), 0)`,
        })
        .from(distributorFiles)
        .innerJoin(accounts, eq(distributorFiles.distributorId, accounts.id))
        .leftJoin(
          distributorSalesRows,
          eq(distributorSalesRows.fileId, distributorFiles.id)
        )
        .where(eq(distributorFiles.tenantId, scope.tenantId))
        .groupBy(distributorFiles.id, accounts.name)
        .orderBy(desc(distributorFiles.month), desc(distributorFiles.createdAt))
        .limit(200);
    }),
    upload: tenantRoleProcedure(managers)
      .input(
        z.object({
          /** Made by the browser once per form, so sending it twice adds one file. */
          id,
          distributorId: id,
          month,
          fileName: z.string().trim().min(1).max(255),
          /** The person saw that this month already has a file and wants the new one. */
          replace: z.boolean(),
          rows: z.array(salesRowSchema).min(1).max(maxUploadRows),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const { tenantId } = scope;
        const currency = await companyCurrency(tenantId);
        const added = await inCompanyLock(tenantId, async tx => {
          const [saved] = await tx
            .select({ tenantId: distributorFiles.tenantId })
            .from(distributorFiles)
            .where(eq(distributorFiles.id, input.id));
          if (saved?.tenantId === tenantId) return false;
          if (saved) throw fail("File not found", "NOT_FOUND");
          const [distributor] = await tx
            .select({ id: accounts.id })
            .from(accounts)
            .where(
              and(
                eq(accounts.id, input.distributorId),
                eq(accounts.tenantId, tenantId),
                eq(accounts.accountType, "distributor")
              )
            );
          if (!distributor)
            throw fail("Choose a distributor from the list", "NOT_FOUND");
          const sameMonth = and(
            eq(distributorFiles.tenantId, tenantId),
            eq(distributorFiles.distributorId, input.distributorId),
            eq(distributorFiles.month, input.month),
            eq(distributorFiles.status, "active")
          );
          const [active] = await tx
            .select({ id: distributorFiles.id })
            .from(distributorFiles)
            .where(sameMonth);
          if (active && !input.replace)
            throw fail(
              "This distributor already has a file for this month",
              "CONFLICT"
            );
          await tx
            .update(distributorFiles)
            .set({ status: "replaced" })
            .where(sameMonth);
          await tx.insert(distributorFiles).values({
            id: input.id,
            tenantId,
            distributorId: input.distributorId,
            month: input.month,
            fileName: input.fileName,
            currency,
            createdBy: scope.userId,
          });
          const ids = (kind: NameKind, names: Name[]) =>
            saveNames(tx, tenantId, input.distributorId, kind, names);
          const areaName = (area: string): Name => ({ code: null, name: area });
          const productIds = await ids(
            "product",
            input.rows.map(row => row.product)
          );
          const customerIds = await ids(
            "customer",
            input.rows.flatMap(row => row.customer ?? [])
          );
          const areaIds = await ids(
            "area",
            input.rows.flatMap(row => (row.area ? areaName(row.area) : []))
          );
          const rows = input.rows.map(row => ({
            tenantId,
            fileId: input.id,
            productNameId: productIds.get(hash(row.product))!,
            customerNameId: row.customer
              ? customerIds.get(hash(row.customer))!
              : null,
            areaNameId: row.area
              ? areaIds.get(hash(areaName(row.area)))!
              : null,
            quantity: row.quantity.toFixed(2),
            freeQuantity: row.freeQuantity.toFixed(2),
            value: row.value === null ? null : row.value.toFixed(2),
          }));
          for (let start = 0; start < rows.length; start += 1000)
            await tx
              .insert(distributorSalesRows)
              .values(rows.slice(start, start + 1000));
          return true;
        });
        if (added)
          await audit(
            scope,
            input.id,
            "distributor_sales.uploaded",
            {
              distributorId: input.distributorId,
              month: input.month,
              fileName: input.fileName,
              rows: input.rows.length,
            },
            "Distributor sales file uploaded"
          );
        return { id: input.id };
      }),
    cancel: tenantRoleProcedure(managers)
      .input(z.object({ id, reason: z.string().trim().min(5).max(500) }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const [result] = await tx
            .update(distributorFiles)
            .set({ status: "cancelled" })
            .where(
              and(
                eq(distributorFiles.id, input.id),
                eq(distributorFiles.tenantId, scope.tenantId),
                eq(distributorFiles.status, "active")
              )
            );
          if (!result.affectedRows) throw fail("File not found", "NOT_FOUND");
        });
        await audit(
          scope,
          input.id,
          "distributor_sales.cancelled",
          { status: "cancelled" },
          input.reason
        );
        return { success: true } as const;
      }),
  }),

  names: router({
    /** Names in the files that are used now, the biggest sellers first. */
    list: tenantRoleProcedure(managers)
      .input(z.object({ kind: z.enum(nameKinds), linked: z.boolean() }))
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const target = distributorNames[targetColumns[input.kind]];
        const rowColumn = {
          customer: distributorSalesRows.customerNameId,
          area: distributorSalesRows.areaNameId,
          product: distributorSalesRows.productNameId,
        }[input.kind];
        const distributor = sql<string>`(SELECT ${accounts.name} FROM ${accounts} WHERE ${accounts.id} = ${distributorNames.distributorId})`;
        const linkedName = {
          customer: sql<
            string | null
          >`(SELECT ${accounts.name} FROM ${accounts} WHERE ${accounts.id} = ${distributorNames.accountId})`,
          area: sql<
            string | null
          >`(SELECT ${territories.name} FROM ${territories} WHERE ${territories.id} = ${distributorNames.territoryId})`,
          product: sql<
            string | null
          >`(SELECT ${products.name} FROM ${products} WHERE ${products.id} = ${distributorNames.productId})`,
        }[input.kind];
        const units = sql<string>`SUM(${distributorSalesRows.quantity})`;
        const rows = await (
          await database()
        )
          .select({
            id: distributorNames.id,
            code: distributorNames.code,
            name: distributorNames.name,
            distributor,
            linkedName,
            units,
          })
          .from(distributorNames)
          .innerJoin(distributorSalesRows, eq(rowColumn, distributorNames.id))
          .innerJoin(
            distributorFiles,
            and(
              eq(distributorSalesRows.fileId, distributorFiles.id),
              eq(distributorFiles.status, "active")
            )
          )
          .where(
            and(
              eq(distributorNames.tenantId, scope.tenantId),
              eq(distributorNames.kind, input.kind),
              input.linked ? sql`${target} IS NOT NULL` : sql`${target} IS NULL`
            )
          )
          .groupBy(distributorNames.id)
          .orderBy(desc(units))
          .limit(201);
        return { rows: rows.slice(0, 200), more: rows.length > 200 };
      }),
    search: tenantRoleProcedure(managers)
      .input(
        z.object({
          kind: z.enum(nameKinds),
          text: z.string().trim().max(100),
        })
      )
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
        const pattern = `%${input.text.replace(/[\\%_]/g, "\\$&")}%`;
        if (input.kind === "customer")
          return db
            .select({
              id: accounts.id,
              name: accounts.name,
              note: accounts.address,
            })
            .from(accounts)
            .where(
              and(
                eq(accounts.tenantId, scope.tenantId),
                eq(accounts.status, "active"),
                ne(accounts.accountType, "distributor"),
                like(accounts.name, pattern)
              )
            )
            .orderBy(accounts.name)
            .limit(20);
        const table = input.kind === "area" ? territories : products;
        return db
          .select({ id: table.id, name: table.name, note: table.code })
          .from(table)
          .where(
            and(
              eq(table.tenantId, scope.tenantId),
              or(like(table.name, pattern), like(table.code, pattern))
            )
          )
          .orderBy(table.name)
          .limit(20);
      }),
    /** Applies to every file of the distributor. Null removes a wrong link. */
    link: tenantRoleProcedure(managers)
      .input(z.object({ id, targetId: id.nullable() }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await inCompanyLock(scope.tenantId, async tx => {
          const [name] = await tx
            .select({ kind: distributorNames.kind })
            .from(distributorNames)
            .where(
              and(
                eq(distributorNames.id, input.id),
                eq(distributorNames.tenantId, scope.tenantId)
              )
            );
          if (!name) throw fail("Name not found", "NOT_FOUND");
          if (input.targetId)
            await assertTarget(tx, scope.tenantId, name.kind, input.targetId);
          await tx
            .update(distributorNames)
            .set({ [targetColumns[name.kind]]: input.targetId })
            .where(eq(distributorNames.id, input.id));
        });
        await audit(
          scope,
          input.id,
          "distributor_sales.name_linked",
          { targetId: input.targetId },
          "Distributor name linked"
        );
        return { success: true } as const;
      }),
  }),

  compare: tenantRoleProcedure(["admin", "manager", "exec", "rep"])
    .input(z.object({ month, distributorId: id.nullable() }))
    .query(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const currency = await companyCurrency(scope.tenantId);
      return (await database()).transaction(tx =>
        compareMonth(
          tx,
          scope.tenantId,
          input.month,
          currency,
          input.distributorId,
          scope.role === "rep" ? scope.userId : null
        )
      );
    }),
});
