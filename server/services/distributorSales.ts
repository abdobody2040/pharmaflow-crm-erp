import { and, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import {
  accounts,
  distributorFiles,
  distributorNames,
  distributorSalesRows,
  products,
  territories,
  users,
} from "../../drizzle/schema";
import { nextPeriod, periodRange } from "../../shared/incentives";
import { plainName } from "../../shared/distributorSales";
import type { Transaction } from "./companyLock";
import { same, visitsIn } from "./incentives";

const round = (value: number) => Math.round(value * 100) / 100;
const total = <T>(rows: T[], pick: (row: T) => number) =>
  round(rows.reduce((sum, row) => sum + pick(row), 0));

function groupBy<T, K>(rows: T[], key: (row: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** The sales of some files, already added up by customer, territory and product. */
async function salesOf(tx: Transaction, fileIds: string[]) {
  if (!fileIds.length) return [];
  const customer = alias(distributorNames, "customerName");
  const area = alias(distributorNames, "areaName");
  const product = alias(distributorNames, "productName");
  // A linked customer's own territory is surer than the area the distributor wrote.
  const territoryId = sql<
    string | null
  >`COALESCE(${accounts.territoryId}, ${area.territoryId})`;
  const productName = sql<string>`COALESCE(${products.name}, ${product.name})`;
  const rows = await tx
    .select({
      accountId: customer.accountId,
      territoryId: territoryId.as("rowTerritoryId"),
      productName: productName.as("rowProductName"),
      units: sql<string>`SUM(${distributorSalesRows.quantity})`,
      free: sql<string>`SUM(${distributorSalesRows.freeQuantity})`,
      value: sql<string>`COALESCE(SUM(${distributorSalesRows.value}), 0)`,
    })
    .from(distributorSalesRows)
    .innerJoin(product, eq(distributorSalesRows.productNameId, product.id))
    .leftJoin(products, eq(product.productId, products.id))
    .leftJoin(customer, eq(distributorSalesRows.customerNameId, customer.id))
    .leftJoin(accounts, eq(customer.accountId, accounts.id))
    .leftJoin(area, eq(distributorSalesRows.areaNameId, area.id))
    .where(inArray(distributorSalesRows.fileId, fileIds))
    .groupBy(customer.accountId, sql`rowTerritoryId`, sql`rowProductName`);
  return rows.map(row => ({
    ...row,
    units: Number(row.units),
    free: Number(row.free),
    value: Number(row.value),
  }));
}

/** Who can buy from a distributor. Doctors are visited but do not buy. */
const buyers = ["pharmacy", "hospital", "organization"];

/**
 * One month of distributor sales beside the visits of the same month. A representative
 * gets their own visits and the sales of their own territory only.
 */
export async function compareMonth(
  tx: Transaction,
  tenantId: string,
  month: string,
  currency: string,
  distributorId: string | null,
  onlyRep: number | null
) {
  const previous = nextPeriod(month, "month", -1);
  const files = await tx
    .select({
      id: distributorFiles.id,
      distributorId: distributorFiles.distributorId,
      month: distributorFiles.month,
      currency: distributorFiles.currency,
    })
    .from(distributorFiles)
    .where(
      and(
        eq(distributorFiles.tenantId, tenantId),
        eq(distributorFiles.status, "active"),
        inArray(distributorFiles.month, [month, previous]),
        distributorId
          ? eq(distributorFiles.distributorId, distributorId)
          : undefined
      )
    );
  const now = files.filter(file => file.month === month);
  const then = files.filter(file => file.month === previous);
  const senders = (list: typeof files) =>
    list
      .map(file => file.distributorId)
      .sort()
      .join();
  // With a distributor missing in one of the months, the change would be false.
  const comparable = now.length > 0 && senders(now) === senders(then);

  const people = await tx
    .select({
      id: users.id,
      name: sql<string>`COALESCE(${users.name}, ${users.email})`,
      territory: users.territory,
      status: users.status,
    })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.role, "rep"),
        onlyRep === null ? undefined : eq(users.id, onlyRep)
      )
    )
    .orderBy(users.name, users.id);
  const allAreas = await tx
    .select({
      id: territories.id,
      name: territories.name,
      code: territories.code,
    })
    .from(territories)
    .where(eq(territories.tenantId, tenantId))
    .orderBy(territories.name);
  // The employee record holds the territory as text, so it is matched by name or code.
  const covers = (
    person: (typeof people)[number],
    area: (typeof allAreas)[number]
  ) => same(area.name, person.territory) || same(area.code, person.territory);
  const areas = allAreas.filter(
    area => onlyRep === null || people.some(person => covers(person, area))
  );
  const areaIds = new Set(areas.map(area => area.id));
  const visible = (row: { territoryId: string | null }) =>
    onlyRep === null ||
    (row.territoryId !== null && areaIds.has(row.territoryId));

  const sold = (
    await salesOf(
      tx,
      now.map(file => file.id)
    )
  ).filter(visible);
  const before = comparable
    ? (
        await salesOf(
          tx,
          then.map(file => file.id)
        )
      ).filter(visible)
    : [];
  const visits = (
    await visitsIn(tx, tenantId, periodRange(month, "month"))
  ).filter(visit => onlyRep === null || visit.repUserId === onlyRep);
  const customers = (
    await tx
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.accountType,
        status: accounts.status,
        territoryId: accounts.territoryId,
      })
      .from(accounts)
      .where(eq(accounts.tenantId, tenantId))
  ).filter(visible);
  const territoryOf = new Map(customers.map(row => [row.id, row.territoryId]));

  type Sales = typeof sold;
  const figures = (now: Sales, earlier: Sales, seen: typeof visits) => ({
    units: total(now, row => row.units),
    free: total(now, row => row.free),
    value: total(now, row => row.value),
    previousUnits: comparable ? total(earlier, row => row.units) : null,
    visits: seen.length,
    customersVisited: new Set(
      seen.map(visit => visit.accountId ?? visit.accountName)
    ).size,
  });
  const some = (row: ReturnType<typeof figures>) =>
    row.units || row.free || row.visits || row.previousUnits;

  const inAreas = (rows: Sales, ids: Set<string | null>) =>
    rows.filter(row => ids.has(row.territoryId));
  const byArea = [...areas, null].map(area => {
    const ids = new Set([area?.id ?? null]);
    return {
      id: area?.id ?? null,
      name: area?.name ?? null,
      reps: area
        ? people
            .filter(
              person => person.status === "active" && covers(person, area)
            )
            .map(person => person.name)
        : [],
      ...figures(
        inAreas(sold, ids),
        inAreas(before, ids),
        visits.filter(visit =>
          ids.has(territoryOf.get(visit.accountId ?? "") ?? null)
        )
      ),
    };
  });
  const byRep = people.map(person => {
    const own = new Set<string | null>(
      areas.filter(area => covers(person, area)).map(area => area.id)
    );
    return {
      id: person.id,
      name: person.name,
      active: person.status === "active",
      territoryMissing: !own.size,
      ...figures(
        inAreas(sold, own),
        inAreas(before, own),
        visits.filter(visit => visit.repUserId === person.id)
      ),
    };
  });

  const soldTo = groupBy(sold, row => row.accountId);
  const soldToBefore = groupBy(before, row => row.accountId);
  const visitsTo = groupBy(visits, visit => visit.accountId);
  const areaNames = new Map(areas.map(area => [area.id, area.name]));
  const byCustomer = customers
    .filter(
      row =>
        soldTo.has(row.id) ||
        soldToBefore.has(row.id) ||
        (buyers.includes(row.type) && visitsTo.has(row.id))
    )
    .map(row => ({
      id: row.id,
      name: row.name,
      territory: areaNames.get(row.territoryId ?? "") ?? null,
      ...figures(
        soldTo.get(row.id) ?? [],
        soldToBefore.get(row.id) ?? [],
        visitsTo.get(row.id) ?? []
      ),
    }))
    .sort((a, b) => b.units - a.units || b.visits - a.visits);

  const sales = groupBy(sold, row => row.productName);
  const salesBefore = groupBy(before, row => row.productName);
  const discussed = groupBy(
    visits.flatMap(visit =>
      Array.isArray(visit.productsDiscussed)
        ? Array.from(
            new Set(
              visit.productsDiscussed
                .filter(item => typeof item === "string")
                .map(plainName)
            )
          ).map(product => ({ product, visit }))
        : []
    ),
    row => row.product
  );
  const byProduct = Array.from(
    new Set([...Array.from(sales.keys()), ...Array.from(salesBefore.keys())])
  )
    .map(name => ({
      name,
      ...figures(
        sales.get(name) ?? [],
        salesBefore.get(name) ?? [],
        (discussed.get(plainName(name)) ?? []).map(row => row.visit)
      ),
    }))
    .sort((a, b) => b.units - a.units);

  return {
    hasFiles: now.length > 0,
    comparable,
    /** Values in another currency than the company's cannot be added up. */
    currency: now.every(file => file.currency === currency) ? currency : null,
    totals: figures(sold, before, visits),
    /** Sold to names that are not linked to a customer yet. */
    unlinkedUnits: total(
      sold.filter(row => !row.accountId),
      row => row.units
    ),
    territories: byArea.filter(some),
    reps: byRep.filter(row => row.active || some(row)),
    customers: {
      soldNotVisited: byCustomer.filter(row => row.units > 0 && !row.visits),
      visitedNotSold: byCustomer.filter(row => row.units <= 0 && row.visits),
      both: byCustomer.filter(row => row.units > 0 && row.visits),
    },
    products: byProduct.filter(some),
  };
}
