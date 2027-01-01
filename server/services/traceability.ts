import { randomUUID } from "crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  inventorySites,
  inventoryStockLedger,
  products,
  traceContainers,
  traceEventItems,
  traceEvents,
  tracePacks,
  traceRecalls,
} from "../../drizzle/schema";
import { readCode, type PackCode } from "../../shared/gs1";
import type { TenantScope } from "../security/access";
import type { Transaction } from "./companyLock";
import { businessDay, fail, type Reader } from "./records";
import { ledgerOf, lotKey, stockBalances } from "./stock";

export type Pack = typeof tracePacks.$inferSelect;
export type Container = typeof traceContainers.$inferSelect;
type PackStatus = Pack["status"];
type EventValues = Omit<
  typeof traceEvents.$inferInsert,
  "id" | "tenantId" | "eventNumber" | "packCount" | "createdBy" | "occurredAt"
> & { occurredAt?: Date };
type Item = {
  packId?: string;
  containerId?: string;
  parentId?: string | null;
  scanned: boolean;
};

/** Large lists are read and written in parts that the database accepts. */
const part = 1000;
export function inParts<T>(all: readonly T[]) {
  const parts: T[][] = [];
  for (let start = 0; start < all.length; start += part)
    parts.push(all.slice(start, start + part));
  return parts;
}
export async function readParts<T, R>(
  all: readonly T[],
  read: (some: T[]) => Promise<R[]>
) {
  const rows: R[] = [];
  for (const some of inParts(all))
    for (const row of await read(some)) rows.push(row);
  return rows;
}

/** One batch of one product, whatever the capital letters. */
export const batchKey = (productId: string, lotNumber: string) =>
  `${productId}|${lotNumber.toLowerCase()}`;

/** Barcode messages are plain errors; people must see them. */
export function read<T>(work: () => T) {
  try {
    return work();
  } catch (error) {
    throw fail((error as Error).message);
  }
}

export async function findPacks(
  db: Reader,
  tenantId: string,
  codes: { gtin: string; serial: string }[]
) {
  const serials = Array.from(new Set(codes.map(code => code.serial)));
  const gtins = Array.from(new Set(codes.map(code => code.gtin)));
  const rows = await readParts(serials, some =>
    db
      .select()
      .from(tracePacks)
      .where(
        and(
          eq(tracePacks.tenantId, tenantId),
          inArray(tracePacks.gtin, gtins),
          inArray(tracePacks.serial, some)
        )
      )
  );
  return new Map(rows.map(row => [`${row.gtin} ${row.serial}`, row] as const));
}

export const findContainers = (db: Reader, tenantId: string, ssccs: string[]) =>
  readParts(ssccs, some =>
    db
      .select()
      .from(traceContainers)
      .where(
        and(
          eq(traceContainers.tenantId, tenantId),
          inArray(traceContainers.sscc, some)
        )
      )
  );

/** Everything inside these cartons and pallets, themselves included. */
export async function contentsOf(
  db: Reader,
  tenantId: string,
  outer: Container[]
) {
  const inner = await readParts(
    outer.map(row => row.id),
    some =>
      db
        .select()
        .from(traceContainers)
        .where(
          and(
            eq(traceContainers.tenantId, tenantId),
            inArray(traceContainers.parentId, some)
          )
        )
  );
  const containers = [
    ...outer,
    ...inner.filter(row => !outer.some(one => one.id === row.id)),
  ];
  const packs = await readParts(
    containers.map(row => row.id),
    some =>
      db
        .select()
        .from(tracePacks)
        .where(
          and(
            eq(tracePacks.tenantId, tenantId),
            inArray(tracePacks.containerId, some)
          )
        )
  );
  return { containers, packs };
}

export type Selection = {
  packs: Pack[];
  containers: Container[];
  /** Ids of what was scanned itself, not only carried inside a scanned carton. */
  scanned: Set<string>;
  /** Serial numbers this company has not seen before. */
  unknown: PackCode[];
};

/** What a list of scanned barcodes stands for. */
export async function selectCodes(
  db: Reader,
  tenantId: string,
  raw: readonly string[]
): Promise<Selection> {
  const packCodes: PackCode[] = [];
  const ssccs: string[] = [];
  const seen = new Set<string>();
  for (const text of raw) {
    const code = read(() => readCode(text));
    if (code.type === "product")
      throw fail(`This barcode has no serial number: ${code.gtin}`);
    const key =
      code.type === "pack" ? `${code.gtin} ${code.serial}` : code.sscc;
    if (seen.has(key)) throw fail(`Scanned twice: ${key}`);
    seen.add(key);
    if (code.type === "pack") packCodes.push(code);
    else ssccs.push(code.sscc);
  }
  const outer = await findContainers(db, tenantId, ssccs);
  for (const sscc of ssccs)
    if (!outer.some(row => row.sscc === sscc))
      throw fail(
        `This carton is not known. Add the supplier's list of codes first: ${sscc}`
      );
  const inside = await contentsOf(db, tenantId, outer);
  const known = await findPacks(db, tenantId, packCodes);
  const single = packCodes.flatMap(
    code => known.get(`${code.gtin} ${code.serial}`) ?? []
  );
  for (const code of packCodes) {
    const pack = known.get(`${code.gtin} ${code.serial}`);
    if (
      pack &&
      ((code.lotNumber &&
        code.lotNumber.toLowerCase() !== pack.lotNumber.toLowerCase()) ||
        (code.expiryDate && code.expiryDate !== pack.expiryDate))
    )
      throw fail(
        `The batch or expiry date on this pack is not the one on record: ${pack.serial}`
      );
  }
  const ids = new Set(inside.packs.map(pack => pack.id));
  const twice = single.find(pack => ids.has(pack.id));
  if (twice)
    throw fail(
      `This pack is inside a carton you also scanned: ${twice.serial}`
    );
  for (const container of outer) {
    const own = inside.containers.filter(
      row => row.id === container.id || row.parentId === container.id
    );
    if (
      !inside.packs.some(pack => own.some(row => row.id === pack.containerId))
    )
      throw fail(`This carton is empty: ${container.sscc}`);
    if (outer.some(row => row.id === container.parentId))
      throw fail(
        `This carton is on a pallet you also scanned: ${container.sscc}`
      );
  }
  return {
    packs: [...inside.packs, ...single],
    containers: inside.containers,
    scanned: new Set([...outer, ...single].map(row => row.id)),
    unknown: packCodes.filter(
      code => !known.has(`${code.gtin} ${code.serial}`)
    ),
  };
}

const statusProblems: Record<PackStatus, string> = {
  expected: "This pack was not received yet",
  in_stock: "This pack is already in stock",
  in_transit: "This pack is on its way to another warehouse",
  shipped: "This pack was already shipped",
  damaged: "This pack came back damaged",
  removed: "This pack was taken out of stock",
  cancelled: "This pack's code was cancelled",
};

/** Refuses the whole list when one pack is somewhere it can't be. */
export function requirePacks(
  packs: Pack[],
  allowed: (pack: Pack) => boolean,
  elsewhere = "This pack is in another warehouse"
) {
  const wrong = packs.find(pack => !allowed(pack));
  if (wrong)
    throw fail(
      `${wrong.status === "in_stock" ? elsewhere : statusProblems[wrong.status]}: ${wrong.serial}`
    );
}

export const noUnknown = ({ unknown }: Selection) => {
  if (unknown.length)
    throw fail(`This pack is not known here: ${unknown[0].serial}`);
};

/** Batches that are called back now. */
export async function recalledBatches(db: Reader, tenantId: string) {
  const rows = await db
    .select()
    .from(traceRecalls)
    .where(
      and(eq(traceRecalls.tenantId, tenantId), isNull(traceRecalls.closedAt))
    );
  return new Map(
    rows.map(row => [batchKey(row.productId, row.lotNumber), row] as const)
  );
}

/** A pack that is expired or called back must not reach a customer. */
export async function requireSellable(
  tx: Transaction,
  tenantId: string,
  packs: Pack[]
) {
  const today = businessDay();
  const recalled = await recalledBatches(tx, tenantId);
  for (const pack of packs) {
    if (pack.expiryDate <= today)
      throw fail(`This pack is expired: ${pack.serial}`);
    if (recalled.has(batchKey(pack.productId, pack.lotNumber)))
      throw fail(`This batch is recalled: ${pack.lotNumber}`);
  }
}

export async function requireSite(
  tx: Transaction,
  tenantId: string,
  siteId: string
) {
  const [site] = await tx
    .select()
    .from(inventorySites)
    .where(
      and(
        eq(inventorySites.tenantId, tenantId),
        eq(inventorySites.id, siteId),
        eq(inventorySites.status, "active")
      )
    )
    .limit(1);
  if (!site) throw fail("Choose an active warehouse");
  return site;
}

export async function recordEvent(
  tx: Transaction,
  scope: TenantScope,
  values: EventValues,
  items: Item[]
) {
  const [last] = await tx
    .select({
      value: sql<number>`COALESCE(MAX(${traceEvents.eventNumber}), 0)`,
    })
    .from(traceEvents)
    .where(eq(traceEvents.tenantId, scope.tenantId));
  const event = {
    occurredAt: new Date(),
    ...values,
    id: randomUUID(),
    tenantId: scope.tenantId,
    eventNumber: Number(last.value) + 1,
    packCount: items.filter(item => item.packId).length,
    createdBy: scope.userId,
  };
  await tx.insert(traceEvents).values(event);
  for (const some of inParts(items))
    await tx.insert(traceEventItems).values(
      some.map(item => ({
        tenantId: scope.tenantId,
        eventId: event.id,
        packId: item.packId ?? null,
        containerId: item.containerId ?? null,
        parentId: item.parentId ?? null,
        scanned: item.scanned,
      }))
    );
  return event;
}

export const itemsOf = ({
  packs,
  containers,
  scanned,
}: Pick<Selection, "packs" | "containers" | "scanned">): Item[] => [
  ...packs.map(pack => ({ packId: pack.id, scanned: scanned.has(pack.id) })),
  ...containers.map(row => ({
    containerId: row.id,
    scanned: scanned.has(row.id),
  })),
];

export async function changePacks(
  tx: Transaction,
  packs: Pick<Pack, "id">[],
  values: Partial<Pick<Pack, "status" | "siteId" | "invoiceId" | "containerId">>
) {
  for (const some of inParts(packs))
    await tx
      .update(tracePacks)
      .set(values)
      .where(
        inArray(
          tracePacks.id,
          some.map(pack => pack.id)
        )
      );
}

/**
 * Packs or cartons scanned on their own no longer belong to the carton or pallet that
 * stayed behind. The authority wants that written down.
 */
export async function takeOutOfCartons(
  tx: Transaction,
  scope: TenantScope,
  selection: Selection,
  siteId: string
) {
  const loosePacks = selection.packs.filter(
    pack => pack.containerId && selection.scanned.has(pack.id)
  );
  const looseCartons = selection.containers.filter(
    row => row.parentId && selection.scanned.has(row.id)
  );
  if (!loosePacks.length && !looseCartons.length) return;
  await recordEvent(tx, scope, { kind: "unpacking", siteId }, [
    ...loosePacks.map(pack => ({
      packId: pack.id,
      parentId: pack.containerId,
      scanned: true,
    })),
    ...looseCartons.map(row => ({
      containerId: row.id,
      parentId: row.parentId,
      scanned: true,
    })),
  ]);
  await changePacks(tx, loosePacks, { containerId: null });
  for (const some of inParts(looseCartons))
    await tx
      .update(traceContainers)
      .set({ parentId: null })
      .where(
        inArray(
          traceContainers.id,
          some.map(row => row.id)
        )
      );
}

export type Lot = {
  productId: string;
  productName: string;
  lotNumber: string;
  expiryDate: string;
  quantity: number;
};

/** How many packs of each product, batch and expiry date there are. */
export async function lotsOf(
  db: Reader,
  packs: Pick<Pack, "productId" | "lotNumber" | "expiryDate">[]
): Promise<Lot[]> {
  const lots = new Map<string, Lot>();
  for (const pack of packs) {
    const key = `${batchKey(pack.productId, pack.lotNumber)}|${pack.expiryDate}`;
    const lot = lots.get(key) ?? {
      productId: pack.productId,
      productName: "",
      lotNumber: pack.lotNumber,
      expiryDate: pack.expiryDate,
      quantity: 0,
    };
    lot.quantity++;
    lots.set(key, lot);
  }
  const all = Array.from(lots.values());
  if (!all.length) return [];
  const names = await db
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(
      inArray(
        products.id,
        all.map(lot => lot.productId)
      )
    );
  for (const lot of all)
    lot.productName = names.find(row => row.id === lot.productId)?.name ?? "";
  return all;
}

const stockKey = (lot: Lot) =>
  lotKey({ ...lot, expiryDate: new Date(lot.expiryDate) });

/** What the books say a warehouse holds of each batch. */
export async function bookStock(db: Reader, tenantId: string, siteId: string) {
  const books = new Map(
    stockBalances(await ledgerOf(db, tenantId, siteId)).map(
      lot => [lotKey(lot), lot.quantity] as const
    )
  );
  return (lot: Lot) => books.get(stockKey(lot)) ?? 0;
}

/** Moves the same quantities in the stock books that the scanned packs moved on the floor. */
export async function moveStock(
  tx: Transaction,
  scope: TenantScope,
  siteId: string,
  lots: Lot[],
  transactionType: "receipt" | "transfer_in" | "transfer_out" | "adjustment",
  direction: 1 | -1,
  eventId: string,
  reason: string
) {
  if (!lots.length) return;
  if (direction < 0) {
    const inBooks = await bookStock(tx, scope.tenantId, siteId);
    const short = lots.find(lot => inBooks(lot) < lot.quantity);
    if (short)
      throw fail(
        `The stock books show less than this. Count the stock first: ${short.productName} ${short.lotNumber}`
      );
  }
  const now = new Date();
  await tx.insert(inventoryStockLedger).values(
    lots.map(lot => ({
      id: randomUUID(),
      tenantId: scope.tenantId,
      siteId,
      productName: lot.productName,
      lotNumber: lot.lotNumber,
      expiryDate: new Date(lot.expiryDate),
      transactionType,
      quantityDelta: String(direction * lot.quantity),
      referenceType: "trace_event",
      referenceId: eventId,
      reason,
      occurredAt: now,
      createdBy: scope.userId,
    }))
  );
}

/** Whether packs scanned out for an invoice are still with the customer. */
export async function hasShippedPacks(
  tx: Transaction,
  tenantId: string,
  invoiceId: string
) {
  const [row] = await tx
    .select({ id: tracePacks.id })
    .from(tracePacks)
    .where(
      and(
        eq(tracePacks.tenantId, tenantId),
        eq(tracePacks.invoiceId, invoiceId),
        eq(tracePacks.status, "shipped")
      )
    )
    .limit(1);
  return !!row;
}
