import { randomUUID } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  accountSalesTerms,
  bonusOffers,
  priceListItems,
  priceLists,
  products,
} from "../../drizzle/schema";
import { resolveTenantScope } from "../security/access";
import { companyCurrency } from "../services/currency";
import { audit, database, fail, type Database } from "../services/records";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const readers = ["admin", "manager", "exec", "accountant"] as const;
const id = z.string().uuid();
const units = z.number().int().positive().max(1_000_000);

async function assertProduct(
  db: Database,
  tenantId: string,
  productId: string
) {
  const [row] = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.id, productId)))
    .limit(1);
  if (!row) throw fail("Product not found", "NOT_FOUND");
}

async function assertList(db: Database, tenantId: string, listId: string) {
  const [row] = await db
    .select({ status: priceLists.status })
    .from(priceLists)
    .where(and(eq(priceLists.tenantId, tenantId), eq(priceLists.id, listId)))
    .limit(1);
  if (row?.status !== "active") throw fail("Choose an active price list");
}

export const pricingRouter = router({
  lists: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await database();
    const [lists, items, customers] = await Promise.all([
      db
        .select()
        .from(priceLists)
        .where(eq(priceLists.tenantId, tenantId))
        .orderBy(priceLists.name),
      db
        .select({
          priceListId: priceListItems.priceListId,
          productId: priceListItems.productId,
          unitPrice: priceListItems.unitPrice,
          currency: priceListItems.currency,
        })
        .from(priceListItems)
        .where(eq(priceListItems.tenantId, tenantId)),
      db
        .select({
          priceListId: accountSalesTerms.priceListId,
          accountId: accounts.id,
          name: accounts.name,
        })
        .from(accountSalesTerms)
        .innerJoin(accounts, eq(accounts.id, accountSalesTerms.accountId))
        .where(eq(accountSalesTerms.tenantId, tenantId))
        .orderBy(accounts.name),
    ]);
    return lists.map(list => ({
      ...list,
      items: items.filter(row => row.priceListId === list.id && row.unitPrice),
      customers: customers.filter(row => row.priceListId === list.id),
    }));
  }),
  createList: tenantRoleProcedure(managers)
    .input(z.object({ name: z.string().trim().min(2).max(160) }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      const [existing] = await db
        .select({ id: priceLists.id })
        .from(priceLists)
        .where(
          and(
            eq(priceLists.tenantId, scope.tenantId),
            eq(priceLists.name, input.name)
          )
        );
      if (existing)
        throw fail("A price list with this name already exists", "CONFLICT");
      const listId = randomUUID();
      await db.insert(priceLists).values({
        id: listId,
        tenantId: scope.tenantId,
        name: input.name,
        createdBy: scope.userId,
      });
      await audit(
        scope,
        "price_list",
        listId,
        "price_list.created",
        input,
        "Price list created"
      );
      return { id: listId };
    }),
  /** Customers of a stopped list pay the usual prices until it runs again. */
  setListStatus: tenantRoleProcedure(managers)
    .input(z.object({ id, status: z.enum(["active", "archived"]) }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const [result] = await (
        await database()
      )
        .update(priceLists)
        .set({ status: input.status })
        .where(
          and(
            eq(priceLists.tenantId, scope.tenantId),
            eq(priceLists.id, input.id)
          )
        );
      if (!result.affectedRows) throw fail("Price list not found", "NOT_FOUND");
      await audit(
        scope,
        "price_list",
        input.id,
        "price_list.status_changed",
        input,
        "Price list started or stopped",
        "status_change"
      );
      return { success: true } as const;
    }),
  setPrice: tenantRoleProcedure(managers)
    .input(
      z.object({
        priceListId: id,
        productId: id,
        /** Null returns the product to its usual price. */
        unitPrice: z.number().min(0).max(9_999_999).multipleOf(0.01).nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      await assertList(db, scope.tenantId, input.priceListId);
      await assertProduct(db, scope.tenantId, input.productId);
      const values = {
        unitPrice: input.unitPrice?.toFixed(2) ?? null,
        currency: await companyCurrency(scope.tenantId),
        updatedBy: scope.userId,
      };
      await db
        .insert(priceListItems)
        .values({
          id: randomUUID(),
          tenantId: scope.tenantId,
          priceListId: input.priceListId,
          productId: input.productId,
          ...values,
        })
        .onDuplicateKeyUpdate({ set: values });
      await audit(
        scope,
        "price_list",
        input.priceListId,
        "price_list.price_set",
        { ...input, currency: values.currency },
        "Special price changed",
        "status_change"
      );
      return { success: true } as const;
    }),
  assign: tenantRoleProcedure(managers)
    .input(z.object({ accountId: id, priceListId: id.nullable() }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      if (input.priceListId)
        await assertList(db, scope.tenantId, input.priceListId);
      const [account] = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.tenantId, scope.tenantId),
            eq(accounts.id, input.accountId)
          )
        );
      if (!account) throw fail("Customer not found", "NOT_FOUND");
      const values = {
        priceListId: input.priceListId,
        updatedBy: scope.userId,
      };
      await db
        .insert(accountSalesTerms)
        .values({
          accountId: input.accountId,
          tenantId: scope.tenantId,
          ...values,
        })
        .onDuplicateKeyUpdate({ set: values });
      await audit(
        scope,
        "account",
        input.accountId,
        "account.price_list_changed",
        input,
        "Customer's price list changed",
        "status_change"
      );
      return { success: true } as const;
    }),

  offers: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    return (await database())
      .select({
        id: bonusOffers.id,
        productName: products.name,
        priceListName: priceLists.name,
        buyQuantity: bonusOffers.buyQuantity,
        freeQuantity: bonusOffers.freeQuantity,
        startsOn: bonusOffers.startsOn,
        endsOn: bonusOffers.endsOn,
        status: bonusOffers.status,
      })
      .from(bonusOffers)
      .innerJoin(products, eq(products.id, bonusOffers.productId))
      .leftJoin(priceLists, eq(priceLists.id, bonusOffers.priceListId))
      .where(eq(bonusOffers.tenantId, tenantId))
      .orderBy(bonusOffers.status, desc(bonusOffers.createdAt))
      .limit(500);
  }),
  createOffer: tenantRoleProcedure(managers)
    .input(
      z
        .object({
          productId: id,
          priceListId: id.nullable(),
          buyQuantity: units,
          freeQuantity: units,
          startsOn: z.string().date(),
          endsOn: z.string().date().nullable(),
        })
        .refine(offer => !offer.endsOn || offer.endsOn >= offer.startsOn, {
          message: "The offer must end after it starts",
        })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      await assertProduct(db, scope.tenantId, input.productId);
      if (input.priceListId)
        await assertList(db, scope.tenantId, input.priceListId);
      const offerId = randomUUID();
      await db.insert(bonusOffers).values({
        id: offerId,
        tenantId: scope.tenantId,
        ...input,
        createdBy: scope.userId,
      });
      await audit(
        scope,
        "bonus_offer",
        offerId,
        "bonus_offer.created",
        input,
        "Bonus offer created"
      );
      return { id: offerId };
    }),
  stopOffer: tenantRoleProcedure(managers)
    .input(z.object({ id }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const [result] = await (
        await database()
      )
        .update(bonusOffers)
        .set({ status: "stopped" })
        .where(
          and(
            eq(bonusOffers.tenantId, scope.tenantId),
            eq(bonusOffers.id, input.id)
          )
        );
      if (!result.affectedRows) throw fail("Offer not found", "NOT_FOUND");
      await audit(
        scope,
        "bonus_offer",
        input.id,
        "bonus_offer.stopped",
        { status: "stopped" },
        "Bonus offer stopped",
        "status_change"
      );
      return { success: true } as const;
    }),
});
