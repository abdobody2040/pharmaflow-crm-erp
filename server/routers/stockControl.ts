import { randomUUID } from "crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  inventorySites,
  inventoryStockLedger,
  stockCountLines,
  stockCounts,
  users,
} from "../../drizzle/schema";
import { resolveTenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import {
  audit,
  businessDay,
  database,
  fail,
  type Reader,
} from "../services/records";
import { lotKey, stockBalances } from "../services/stock";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const readers = ["admin", "manager", "rep", "exec"] as const;
const id = z.string().uuid();
const quantity = z.number().min(0).max(9_999_999).multipleOf(0.01);

const ledgerOf = (db: Reader, tenantId: string, siteId?: string) =>
  db
    .select({
      siteId: inventoryStockLedger.siteId,
      productName: inventoryStockLedger.productName,
      lotNumber: inventoryStockLedger.lotNumber,
      expiryDate: inventoryStockLedger.expiryDate,
      quantityDelta: sql<string>`SUM(${inventoryStockLedger.quantityDelta})`,
    })
    .from(inventoryStockLedger)
    .where(
      and(
        eq(inventoryStockLedger.tenantId, tenantId),
        siteId ? eq(inventoryStockLedger.siteId, siteId) : undefined
      )
    )
    .groupBy(
      inventoryStockLedger.siteId,
      inventoryStockLedger.productName,
      inventoryStockLedger.lotNumber,
      inventoryStockLedger.expiryDate
    );

async function openCount(tx: Transaction, tenantId: string, countId: string) {
  const [count] = await tx
    .select()
    .from(stockCounts)
    .where(and(eq(stockCounts.tenantId, tenantId), eq(stockCounts.id, countId)))
    .limit(1);
  if (!count) throw fail("Stock count not found", "NOT_FOUND");
  if (count.status !== "open") throw fail("This stock count is closed");
  return count;
}

/** Batches in stock that expire within `days`, and those already expired. */
export const expiryReport = tenantRoleProcedure(readers)
  .input(z.object({ days: z.number().int().min(1).max(1095) }))
  .query(async ({ ctx, input }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const today = businessDay();
    const until = businessDay(input.days);
    return stockBalances(await ledgerOf(await database(), tenantId))
      .flatMap(lot => {
        if (!lot.expiryDate || lot.quantity <= 0) return [];
        const expiry = lot.expiryDate.toISOString().slice(0, 10);
        if (expiry > until) return [];
        const daysLeft = Math.round(
          (Date.parse(expiry) - Date.parse(today)) / 86_400_000
        );
        return [{ ...lot, daysLeft, expired: daysLeft <= 0 }];
      })
      .sort((a, b) => a.daysLeft - b.daysLeft);
  });

export const countsRouter = router({
  list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    return (await database())
      .select({
        id: stockCounts.id,
        countNumber: stockCounts.countNumber,
        siteName: inventorySites.name,
        status: stockCounts.status,
        note: stockCounts.note,
        createdAt: stockCounts.createdAt,
        createdByName: users.name,
        lines: sql<number>`(SELECT COUNT(*) FROM stockCountLines l WHERE l.countId = ${stockCounts.id})`,
        counted: sql<number>`(SELECT COUNT(l.countedQuantity) FROM stockCountLines l WHERE l.countId = ${stockCounts.id})`,
        different: sql<number>`(SELECT COUNT(*) FROM stockCountLines l WHERE l.countId = ${stockCounts.id} AND l.countedQuantity <> l.expectedQuantity)`,
      })
      .from(stockCounts)
      .innerJoin(inventorySites, eq(inventorySites.id, stockCounts.siteId))
      .innerJoin(users, eq(users.id, stockCounts.createdBy))
      .where(eq(stockCounts.tenantId, tenantId))
      .orderBy(desc(stockCounts.countNumber))
      .limit(100);
  }),
  get: tenantRoleProcedure(readers)
    .input(z.object({ id }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      return (await database())
        .select()
        .from(stockCountLines)
        .where(
          and(
            eq(stockCountLines.tenantId, tenantId),
            eq(stockCountLines.countId, input.id)
          )
        )
        .orderBy(
          stockCountLines.productName,
          stockCountLines.expiryDate,
          stockCountLines.lotNumber
        );
    }),
  start: tenantRoleProcedure(managers)
    .input(
      z.object({ siteId: id, note: z.string().trim().max(500).optional() })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const countId = randomUUID();
      const countNumber = await inCompanyLock(scope.tenantId, async tx => {
        const [site] = await tx
          .select({ id: inventorySites.id })
          .from(inventorySites)
          .where(
            and(
              eq(inventorySites.tenantId, scope.tenantId),
              eq(inventorySites.id, input.siteId),
              eq(inventorySites.status, "active")
            )
          );
        if (!site) throw fail("Choose an active warehouse");
        const [running] = await tx
          .select({ id: stockCounts.id })
          .from(stockCounts)
          .where(
            and(
              eq(stockCounts.tenantId, scope.tenantId),
              eq(stockCounts.siteId, input.siteId),
              eq(stockCounts.status, "open")
            )
          )
          .limit(1);
        if (running)
          throw fail("This warehouse already has an open count", "CONFLICT");
        const [last] = await tx
          .select({
            value: sql<number>`COALESCE(MAX(${stockCounts.countNumber}), 0)`,
          })
          .from(stockCounts)
          .where(eq(stockCounts.tenantId, scope.tenantId));
        const number = Number(last.value) + 1;
        await tx.insert(stockCounts).values({
          id: countId,
          tenantId: scope.tenantId,
          countNumber: number,
          siteId: input.siteId,
          note: input.note || null,
          createdBy: scope.userId,
        });
        const lots = stockBalances(
          await ledgerOf(tx, scope.tenantId, input.siteId)
        );
        if (lots.length)
          await tx.insert(stockCountLines).values(
            lots.map(lot => ({
              id: randomUUID(),
              tenantId: scope.tenantId,
              countId,
              productName: lot.productName,
              lotNumber: lot.lotNumber,
              expiryDate: lot.expiryDate,
              expectedQuantity: lot.quantity.toFixed(2),
            }))
          );
        return number;
      });
      await audit(
        scope,
        "stock_count",
        countId,
        "stock_count.started",
        { ...input, countNumber },
        "Stock count started"
      );
      return { id: countId };
    }),
  /** Saves what was counted. The book balance is read again, so sales meanwhile are fine. */
  saveLines: tenantRoleProcedure(managers)
    .input(
      z.object({
        id,
        lines: z
          .array(z.object({ id, countedQuantity: quantity.nullable() }))
          .min(1)
          .max(5000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await inCompanyLock(scope.tenantId, async tx => {
        const count = await openCount(tx, scope.tenantId, input.id);
        const lines = await tx
          .select()
          .from(stockCountLines)
          .where(eq(stockCountLines.countId, count.id));
        const books = new Map(
          stockBalances(await ledgerOf(tx, scope.tenantId, count.siteId)).map(
            lot => [lotKey(lot), lot.quantity] as const
          )
        );
        for (const change of input.lines) {
          const line = lines.find(row => row.id === change.id);
          if (!line) throw fail("Choose a line from this stock count");
          await tx
            .update(stockCountLines)
            .set({
              countedQuantity: change.countedQuantity?.toFixed(2) ?? null,
              expectedQuantity: (books.get(lotKey(line)) ?? 0).toFixed(2),
            })
            .where(eq(stockCountLines.id, line.id));
        }
      });
      await audit(
        scope,
        "stock_count",
        input.id,
        "stock_count.counted",
        input,
        "Counted quantities saved",
        "status_change"
      );
      return { success: true } as const;
    }),
  /** Goods on the shelf that the books do not know. */
  addLine: tenantRoleProcedure(managers)
    .input(
      z.object({
        id,
        productName: z.string().trim().min(1).max(255),
        lotNumber: z.string().trim().max(128).optional(),
        expiryDate: z.string().date().optional(),
        countedQuantity: quantity,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const line = {
        productName: input.productName,
        lotNumber: input.lotNumber || null,
        expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
      };
      await inCompanyLock(scope.tenantId, async tx => {
        const count = await openCount(tx, scope.tenantId, input.id);
        const lines = await tx
          .select()
          .from(stockCountLines)
          .where(eq(stockCountLines.countId, count.id));
        if (lines.some(row => lotKey(row) === lotKey(line)))
          throw fail("This product and batch is already on the count");
        const book = stockBalances(
          await ledgerOf(tx, scope.tenantId, count.siteId)
        ).find(lot => lotKey(lot) === lotKey(line));
        await tx.insert(stockCountLines).values({
          id: randomUUID(),
          tenantId: scope.tenantId,
          countId: count.id,
          ...line,
          expectedQuantity: (book?.quantity ?? 0).toFixed(2),
          countedQuantity: input.countedQuantity.toFixed(2),
        });
      });
      await audit(
        scope,
        "stock_count",
        input.id,
        "stock_count.line_added",
        input,
        "Goods found that were not in the books",
        "status_change"
      );
      return { success: true } as const;
    }),
  close: tenantRoleProcedure(managers)
    .input(z.object({ id, approve: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const changed = await inCompanyLock(scope.tenantId, async tx => {
        const count = await openCount(tx, scope.tenantId, input.id);
        const now = new Date();
        const entries: (typeof inventoryStockLedger.$inferInsert)[] = [];
        if (input.approve) {
          const lines = await tx
            .select()
            .from(stockCountLines)
            .where(eq(stockCountLines.countId, count.id));
          if (!lines.some(line => line.countedQuantity !== null))
            throw fail("Enter the counted quantity of at least one product.");
          const books = new Map(
            stockBalances(await ledgerOf(tx, scope.tenantId, count.siteId)).map(
              lot => [lotKey(lot), lot.quantity] as const
            )
          );
          for (const line of lines) {
            if (line.countedQuantity === null) continue;
            const difference =
              Math.round(
                (Number(line.countedQuantity) - Number(line.expectedQuantity)) *
                  100
              ) / 100;
            if (!difference) continue;
            if ((books.get(lotKey(line)) ?? 0) + difference < 0)
              throw fail(
                `Stock moved after it was counted. Count it again: ${line.productName}`
              );
            entries.push({
              id: randomUUID(),
              tenantId: scope.tenantId,
              siteId: count.siteId,
              productName: line.productName,
              lotNumber: line.lotNumber,
              expiryDate: line.expiryDate,
              transactionType: "adjustment",
              quantityDelta: difference.toFixed(2),
              referenceType: "stock_count",
              referenceId: count.id,
              reason: `Stock count ${count.countNumber}`,
              occurredAt: now,
              createdBy: scope.userId,
            });
          }
          if (entries.length)
            await tx.insert(inventoryStockLedger).values(entries);
        }
        await tx
          .update(stockCounts)
          .set({
            status: input.approve ? "approved" : "cancelled",
            closedAt: now,
            closedBy: scope.userId,
          })
          .where(eq(stockCounts.id, count.id));
        return entries.length;
      });
      await audit(
        scope,
        "stock_count",
        input.id,
        input.approve ? "stock_count.approved" : "stock_count.cancelled",
        { corrections: changed },
        input.approve
          ? "Stock corrected to the count"
          : "Stock count cancelled",
        "status_change"
      );
      return { corrections: changed };
    }),
});
