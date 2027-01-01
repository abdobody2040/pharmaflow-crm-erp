import { and, eq, gte, isNull, lte, or } from "drizzle-orm";
import {
  accountSalesTerms,
  bonusOffers,
  priceListItems,
  priceLists,
  type products,
} from "../../drizzle/schema";
import type { Feature } from "../../shared/features";
import { businessDay, type Reader } from "./records";

export type Offer = { buyQuantity: number; freeQuantity: number };
type Product = typeof products.$inferSelect;

/** "Buy 10, get 1 free" gives 2 free units for 25. */
export const bonusUnits = (offer: Offer | null, quantity: number) =>
  offer ? Math.floor(quantity / offer.buyQuantity) * offer.freeQuantity : 0;

/**
 * An offer made for the customer's price list replaces the general ones. Between two
 * offers of the same kind the newest one counts.
 */
export function chooseOffer<
  T extends Offer & { priceListId: string | null; createdAt: Date },
>(offers: T[], priceListId: string | null): T | null {
  const newest = (rows: T[]) =>
    rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return (
    (priceListId &&
      newest(offers.filter(offer => offer.priceListId === priceListId))) ||
    newest(offers.filter(offer => !offer.priceListId)) ||
    null
  );
}

/** Answers what one customer pays for any product today, and the offer they get. */
export async function customerPricing(
  db: Reader,
  tenantId: string,
  accountId: string,
  features: readonly Feature[]
) {
  const standard = ({ unitPrice, currency }: Product) => ({
    unitPrice,
    currency,
    offer: null as Offer | null,
  });
  if (!features.includes("priceLists")) return standard;
  const [assigned] = await db
    .select({ id: priceLists.id })
    .from(accountSalesTerms)
    .innerJoin(priceLists, eq(priceLists.id, accountSalesTerms.priceListId))
    .where(
      and(
        eq(accountSalesTerms.tenantId, tenantId),
        eq(accountSalesTerms.accountId, accountId),
        eq(priceLists.status, "active")
      )
    )
    .limit(1);
  const listId = assigned?.id ?? null;
  const items = listId
    ? await db
        .select()
        .from(priceListItems)
        .where(
          and(
            eq(priceListItems.tenantId, tenantId),
            eq(priceListItems.priceListId, listId)
          )
        )
    : [];
  const special = new Map(items.map(item => [item.productId, item]));
  const today = businessDay();
  const offers = await db
    .select()
    .from(bonusOffers)
    .where(
      and(
        eq(bonusOffers.tenantId, tenantId),
        eq(bonusOffers.status, "active"),
        lte(bonusOffers.startsOn, today),
        or(isNull(bonusOffers.endsOn), gte(bonusOffers.endsOn, today))
      )
    );
  return (product: Product) => {
    const item = special.get(product.id);
    const offer = chooseOffer(
      offers.filter(row => row.productId === product.id),
      listId
    );
    return {
      unitPrice: item?.unitPrice ?? product.unitPrice,
      currency: item?.unitPrice ? item.currency : product.currency,
      offer: offer && {
        buyQuantity: offer.buyQuantity,
        freeQuantity: offer.freeQuantity,
      },
    };
  };
}
