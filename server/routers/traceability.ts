import { randomInt, randomUUID } from "crypto";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  inventorySites,
  inventoryStockLedger,
  products,
  salesInvoices,
  salesReturnLines,
  salesReturns,
  traceContainers,
  traceEventItems,
  traceEvents,
  traceLocations,
  tracePacks,
  traceProducts,
  traceRecalls,
  traceSettings,
  users,
} from "../../drizzle/schema";
import {
  isGln,
  isSerial,
  makeSscc,
  normalGtin,
  readCode,
  readCodeList,
  writtenCode,
  type CodeList,
} from "../../shared/gs1";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { inCompanyLock, type Transaction } from "../services/companyLock";
import { csvFile, epcisFile, type FileEvent } from "../services/epttsFiles";
import { receivePurchase } from "../services/purchases";
import {
  audit,
  businessDay,
  database,
  fail,
  type Reader,
} from "../services/records";
import { ledgerOf, lotKey, stockBalances } from "../services/stock";
import {
  batchKey,
  bookStock,
  changePacks,
  contentsOf,
  findContainers,
  findPacks,
  inParts,
  itemsOf,
  lotsOf,
  moveStock,
  noUnknown,
  read,
  readParts,
  recalledBatches,
  recordEvent,
  requirePacks,
  requireSellable,
  requireSite,
  selectCodes,
  takeOutOfCartons,
  type Pack,
  type Selection,
} from "../services/traceability";
import { router, tenantRoleProcedure } from "../_core/trpc";

const managers = ["admin", "manager"] as const;
const readers = ["admin", "manager", "exec"] as const;
const id = z.string().uuid();
const why = z.string().trim().min(5).max(500);
const codes = z.array(z.string().min(1).max(200)).min(1).max(2000);
const maxPacks = 20_000;
/** The authority raises an alert when a shipment is not received within this time. */
const receiveWithinHours = 48;
const batch = {
  siteId: id,
  /** Bought from abroad, rather than made in Egypt. */
  imported: z.boolean().default(false),
  manufacturedOn: z.string().date().optional(),
};

const newest = desc(traceEvents.eventNumber);

async function settingsOf(db: Reader, tenantId: string) {
  const [row] = await db
    .select()
    .from(traceSettings)
    .where(eq(traceSettings.tenantId, tenantId));
  return {
    companyPrefix: row?.companyPrefix ?? null,
    otherPrefixes: row?.otherPrefixes ?? [],
    lastCarton: row?.lastCarton ?? 0,
  };
}

const gtinsOf = (db: Reader, tenantId: string) =>
  db
    .select({
      productId: products.id,
      productName: products.name,
      gtin: traceProducts.gtin,
    })
    .from(products)
    .leftJoin(traceProducts, eq(traceProducts.productId, products.id))
    .where(eq(products.tenantId, tenantId))
    .orderBy(products.name)
    .limit(2000);

/** Takes the next carton numbers of the company. */
async function newCartons(tx: Transaction, scope: TenantScope, count: number) {
  const { companyPrefix, lastCarton } = await settingsOf(tx, scope.tenantId);
  if (!companyPrefix)
    throw fail("Add your GS1 company prefix on the Setup tab first");
  const ssccs = read(() =>
    Array.from({ length: count }, (_, index) =>
      makeSscc(companyPrefix, lastCarton + index + 1)
    )
  );
  await tx
    .update(traceSettings)
    .set({ lastCarton: lastCarton + count })
    .where(eq(traceSettings.tenantId, scope.tenantId));
  return ssccs;
}

const serialCharacters = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/** Random, so a serial number can't be guessed from another one. */
const newSerial = () =>
  Array.from(
    { length: 14 },
    () => serialCharacters[randomInt(serialCharacters.length)]
  ).join("");

/** Saves new packs and cartons, waiting to be received. */
async function saveList(
  tx: Transaction,
  scope: TenantScope,
  list: CodeList,
  event: {
    kind: "registered" | "commissioning";
    siteId: string;
    imported: boolean;
    manufacturedOn: string | null;
  }
) {
  const known = await gtinsOf(tx, scope.tenantId);
  const productOf = new Map(known.map(row => [row.gtin, row.productId]));
  const unknown = list.packs.find(pack => !productOf.has(pack.gtin));
  if (unknown)
    throw fail(
      `No product has this international code. Add it on the Setup tab: ${unknown.gtin}`
    );
  const today = businessDay();
  const expired = list.packs.find(pack => pack.expiryDate <= today);
  if (expired) throw fail(`This pack is expired: ${expired.serial}`);
  const existing = await findPacks(tx, scope.tenantId, list.packs);
  const repeated = Array.from(existing.values()).find(
    pack => pack.status !== "cancelled"
  );
  if (repeated)
    throw fail(`This serial number is already on record: ${repeated.serial}`);

  // A number from a cancelled list may come again in its corrected copy.
  const oldContainers = await findContainers(
    tx,
    scope.tenantId,
    list.containers.map(row => row.sscc)
  );
  const inside = await contentsOf(tx, scope.tenantId, oldContainers);
  if (inside.packs.length) {
    const used = oldContainers.find(
      row => row.id === inside.packs[0].containerId
    );
    throw fail(
      `This carton number is already on record: ${used?.sscc ?? oldContainers[0].sscc}`
    );
  }
  const containerIds = new Map(
    oldContainers.map(row => [row.sscc, row.id] as const)
  );
  const fresh = list.containers.filter(row => !containerIds.has(row.sscc));
  for (const row of fresh) containerIds.set(row.sscc, randomUUID());
  for (const some of inParts(fresh))
    await tx.insert(traceContainers).values(
      some.map(row => ({
        id: containerIds.get(row.sscc)!,
        tenantId: scope.tenantId,
        sscc: row.sscc,
      }))
    );
  const pallets = new Map<string, string[]>();
  for (const row of list.containers)
    if (row.parent)
      pallets.set(row.parent, [
        ...(pallets.get(row.parent) ?? []),
        containerIds.get(row.sscc)!,
      ]);
  for (const [sscc, children] of Array.from(pallets))
    for (const some of inParts(children))
      await tx
        .update(traceContainers)
        .set({ parentId: containerIds.get(sscc)! })
        .where(inArray(traceContainers.id, some));

  const rows = list.packs.map(pack => ({
    id: existing.get(`${pack.gtin} ${pack.serial}`)?.id ?? randomUUID(),
    tenantId: scope.tenantId,
    productId: productOf.get(pack.gtin)!,
    gtin: pack.gtin,
    serial: pack.serial,
    lotNumber: pack.lotNumber,
    expiryDate: pack.expiryDate,
    status: "expected" as const,
    containerId: pack.parent ? containerIds.get(pack.parent)! : null,
  }));
  for (const some of inParts(rows))
    await tx
      .insert(tracePacks)
      .values(some)
      .onDuplicateKeyUpdate({
        set: {
          productId: sql`VALUES(${tracePacks.productId})`,
          lotNumber: sql`VALUES(${tracePacks.lotNumber})`,
          expiryDate: sql`VALUES(${tracePacks.expiryDate})`,
          status: sql`VALUES(${tracePacks.status})`,
          containerId: sql`VALUES(${tracePacks.containerId})`,
        },
      });

  const saved = await recordEvent(tx, scope, event, [
    ...rows.map(row => ({ packId: row.id, scanned: true })),
    ...list.containers.map(row => ({
      containerId: containerIds.get(row.sscc)!,
      scanned: true,
    })),
  ]);
  const packed = [
    ...rows.flatMap(row =>
      row.containerId
        ? { packId: row.id, parentId: row.containerId, scanned: true }
        : []
    ),
    ...list.containers.flatMap(row =>
      row.parent
        ? {
            containerId: containerIds.get(row.sscc)!,
            parentId: containerIds.get(row.parent)!,
            scanned: true,
          }
        : []
    ),
  ];
  // A supplier reports its own packing; only ours has to be reported by us.
  if (packed.length && event.kind === "commissioning")
    await recordEvent(
      tx,
      scope,
      {
        kind: "packing",
        siteId: event.siteId,
        // Codes must exist before they are packed.
        occurredAt: new Date(saved.occurredAt.getTime() + 1000),
      },
      packed
    );
  return { id: saved.id, packs: rows.length };
}

async function findEvent(db: Reader, tenantId: string, eventId: string) {
  const [event] = await db
    .select()
    .from(traceEvents)
    .where(
      and(eq(traceEvents.tenantId, tenantId), eq(traceEvents.id, eventId))
    );
  if (!event) throw fail("This record was not found", "NOT_FOUND");
  return event;
}

const packsOfEvent = async (db: Reader, eventId: string) =>
  (
    await db
      .select({ pack: tracePacks })
      .from(traceEventItems)
      .innerJoin(tracePacks, eq(tracePacks.id, traceEventItems.packId))
      .where(eq(traceEventItems.eventId, eventId))
  ).map(row => row.pack);

async function issuedInvoice(
  tx: Transaction,
  tenantId: string,
  invoiceId: string
) {
  const [invoice] = await tx
    .select()
    .from(salesInvoices)
    .where(
      and(eq(salesInvoices.tenantId, tenantId), eq(salesInvoices.id, invoiceId))
    );
  if (!invoice) throw fail("Invoice not found", "NOT_FOUND");
  if (invoice.status !== "issued") throw fail("The invoice is voided");
  return invoice;
}

/**
 * For each invoice, how many packs of each batch left the books, and how many were scanned
 * out and back. Only batches with serial numbers appear, so older stock is not asked for.
 */
async function invoiceLots(db: Reader, tenantId: string, invoiceIds: string[]) {
  if (!invoiceIds.length) return [];
  const issued = await db
    .select({
      invoiceId: sql<string>`${inventoryStockLedger.referenceId}`,
      productId: products.id,
      productName: products.name,
      lotNumber: inventoryStockLedger.lotNumber,
      quantity: sql<string>`-SUM(${inventoryStockLedger.quantityDelta})`,
    })
    .from(inventoryStockLedger)
    .innerJoin(
      products,
      and(
        eq(products.tenantId, tenantId),
        eq(products.name, inventoryStockLedger.productName)
      )
    )
    .where(
      and(
        eq(inventoryStockLedger.tenantId, tenantId),
        eq(inventoryStockLedger.referenceType, "sales_invoice"),
        inArray(inventoryStockLedger.referenceId, invoiceIds),
        isNotNull(inventoryStockLedger.lotNumber),
        sql`EXISTS (SELECT 1 FROM tracePacks p WHERE p.tenantId = ${tenantId} AND p.productId = ${products.id} AND p.lotNumber = ${inventoryStockLedger.lotNumber} AND p.status <> 'cancelled')`
      )
    )
    .groupBy(
      inventoryStockLedger.referenceId,
      products.id,
      products.name,
      inventoryStockLedger.lotNumber
    );
  const moved = await db
    .select({
      invoiceId: sql<string>`${traceEvents.invoiceId}`,
      kind: traceEvents.kind,
      damaged: traceEvents.damaged,
      productId: tracePacks.productId,
      lotNumber: tracePacks.lotNumber,
      packs: sql<number>`COUNT(*)`.mapWith(Number),
    })
    .from(traceEvents)
    .innerJoin(traceEventItems, eq(traceEventItems.eventId, traceEvents.id))
    .innerJoin(tracePacks, eq(tracePacks.id, traceEventItems.packId))
    .where(
      and(
        eq(traceEvents.tenantId, tenantId),
        inArray(traceEvents.invoiceId, invoiceIds),
        inArray(traceEvents.kind, ["shipping", "return"]),
        isNull(traceEvents.cancelledAt)
      )
    )
    .groupBy(
      traceEvents.invoiceId,
      traceEvents.kind,
      traceEvents.damaged,
      tracePacks.productId,
      tracePacks.lotNumber
    );
  const returned = await db
    .select({
      invoiceId: salesReturns.invoiceId,
      productName: salesReturnLines.productName,
      lotNumber: salesReturnLines.lotNumber,
      condition: salesReturnLines.condition,
      quantity:
        sql<number>`SUM(${salesReturnLines.quantity} + ${salesReturnLines.bonusQuantity})`.mapWith(
          Number
        ),
    })
    .from(salesReturnLines)
    .innerJoin(salesReturns, eq(salesReturns.id, salesReturnLines.returnId))
    .where(
      and(
        eq(salesReturns.tenantId, tenantId),
        eq(salesReturns.status, "issued"),
        inArray(salesReturns.invoiceId, invoiceIds)
      )
    )
    .groupBy(
      salesReturns.invoiceId,
      salesReturnLines.productName,
      salesReturnLines.lotNumber,
      salesReturnLines.condition
    );
  return issued
    .filter(lot => Number(lot.quantity) > 0)
    .map(lot => {
      const same = (row: { invoiceId: string; lotNumber: string | null }) =>
        row.invoiceId === lot.invoiceId &&
        row.lotNumber?.toLowerCase() === lot.lotNumber!.toLowerCase();
      const scanned = (kind: string, damaged?: boolean) =>
        moved
          .filter(
            row =>
              same(row) &&
              row.productId === lot.productId &&
              row.kind === kind &&
              (damaged === undefined || row.damaged === damaged)
          )
          .reduce((total, row) => total + row.packs, 0);
      const back = (condition: string) =>
        returned
          .filter(
            row =>
              same(row) &&
              row.productName === lot.productName &&
              row.condition === condition
          )
          .reduce((total, row) => total + row.quantity, 0);
      return {
        ...lot,
        lotNumber: lot.lotNumber!,
        quantity: Number(lot.quantity),
        shipped: scanned("shipping"),
        sellable: { due: back("sellable"), scanned: scanned("return", false) },
        damaged: { due: back("damaged"), scanned: scanned("return", true) },
      };
    });
}

/** Refuses more packs of a batch than `left` allows. */
async function requireRoom(
  tx: Transaction,
  packs: Pack[],
  left: Map<string, number>,
  message: string
) {
  for (const lot of await lotsOf(tx, packs)) {
    const key = batchKey(lot.productId, lot.lotNumber);
    const room = (left.get(key) ?? 0) - lot.quantity;
    if (room < 0) throw fail(`${message}: ${lot.productName} ${lot.lotNumber}`);
    left.set(key, room);
  }
}

const lotsRouter = router({
  list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await database();
    const events = await db
      .select({
        id: traceEvents.id,
        eventNumber: traceEvents.eventNumber,
        kind: traceEvents.kind,
        packCount: traceEvents.packCount,
        occurredAt: traceEvents.occurredAt,
        reportedAt: traceEvents.reportedAt,
        cancelledAt: traceEvents.cancelledAt,
      })
      .from(traceEvents)
      .where(
        and(
          eq(traceEvents.tenantId, tenantId),
          inArray(traceEvents.kind, ["registered", "commissioning"]),
          sql`${traceEvents.packCount} > 0`
        )
      )
      .orderBy(newest)
      .limit(100);
    if (!events.length) return [];
    const lots = await db
      .select({
        eventId: traceEventItems.eventId,
        productName: products.name,
        lotNumber: tracePacks.lotNumber,
        expiryDate: tracePacks.expiryDate,
        packs: sql<number>`COUNT(*)`.mapWith(Number),
        waiting: sql<number>`SUM(${tracePacks.status} = 'expected')`.mapWith(
          Number
        ),
      })
      .from(traceEventItems)
      .innerJoin(tracePacks, eq(tracePacks.id, traceEventItems.packId))
      .innerJoin(products, eq(products.id, tracePacks.productId))
      .where(
        inArray(
          traceEventItems.eventId,
          events.map(event => event.id)
        )
      )
      .groupBy(
        traceEventItems.eventId,
        products.name,
        tracePacks.lotNumber,
        tracePacks.expiryDate
      );
    return events.map(event => ({
      ...event,
      lots: lots.filter(lot => lot.eventId === event.id),
    }));
  }),
  /** New serial numbers for a batch the company makes or imports. */
  generate: tenantRoleProcedure(managers)
    .input(
      z.object({
        ...batch,
        productId: id,
        lotNumber: z
          .string()
          .trim()
          .refine(isSerial, "Use English letters and numbers, up to 20"),
        expiryDate: z.string().date(),
        quantity: z.number().int().positive().max(maxPacks),
        perCarton: z.number().int().positive().max(maxPacks).optional(),
        cartonsPerPallet: z.number().int().positive().max(1000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        await requireSite(tx, scope.tenantId, input.siteId);
        const product = (await gtinsOf(tx, scope.tenantId)).find(
          row => row.productId === input.productId
        );
        if (!product?.gtin)
          throw fail("Add this product's international code on the Setup tab");
        const gtin = product.gtin;
        const cartons = input.perCarton
          ? Math.ceil(input.quantity / input.perCarton)
          : 0;
        const pallets =
          cartons && input.cartonsPerPallet
            ? Math.ceil(cartons / input.cartonsPerPallet)
            : 0;
        const ssccs = cartons
          ? await newCartons(tx, scope, cartons + pallets)
          : [];
        const serials = new Set<string>();
        while (serials.size < input.quantity) serials.add(newSerial());
        return saveList(
          tx,
          scope,
          {
            packs: Array.from(serials, (serial, index) => ({
              gtin,
              serial,
              lotNumber: input.lotNumber,
              expiryDate: input.expiryDate,
              parent: input.perCarton
                ? ssccs[Math.floor(index / input.perCarton)]
                : null,
            })),
            containers: ssccs.map((sscc, index) => ({
              sscc,
              parent:
                pallets && index < cartons
                  ? ssccs[cartons + Math.floor(index / input.cartonsPerPallet!)]
                  : null,
            })),
          },
          {
            kind: "commissioning",
            siteId: input.siteId,
            imported: input.imported,
            manufacturedOn: input.manufacturedOn ?? null,
          }
        );
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.codes_generated",
        input,
        "Serial numbers made for a batch"
      );
      return saved;
    }),
  import: tenantRoleProcedure(managers)
    .input(
      z.object({
        ...batch,
        /** Our own codes are reported to the authority by us; a supplier's are not. */
        own: z.boolean(),
        text: z.string().min(1).max(20_000_000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const list = read(() => readCodeList(input.text));
      if (list.packs.length > maxPacks)
        throw fail("Add at most 20,000 packs at a time");
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        await requireSite(tx, scope.tenantId, input.siteId);
        return saveList(tx, scope, list, {
          kind: input.own ? "commissioning" : "registered",
          siteId: input.siteId,
          imported: input.imported,
          manufacturedOn: input.manufacturedOn ?? null,
        });
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.codes_imported",
        { own: input.own, packs: saved.packs },
        "List of serial numbers added"
      );
      return saved;
    }),
  /** What a label printer needs for each pack of a batch. */
  codes: tenantRoleProcedure(managers)
    .input(z.object({ id }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const db = await database();
      await findEvent(db, tenantId, input.id);
      const packs = await packsOfEvent(db, input.id);
      const containers = new Map(
        (
          await readParts(
            Array.from(new Set(packs.flatMap(pack => pack.containerId ?? []))),
            some =>
              db
                .select()
                .from(traceContainers)
                .where(inArray(traceContainers.id, some))
          )
        ).map(row => [row.id, row.sscc] as const)
      );
      return packs.map(pack => ({
        gtin: pack.gtin,
        serial: pack.serial,
        lotNumber: pack.lotNumber,
        expiryDate: pack.expiryDate,
        carton: containers.get(pack.containerId ?? "") ?? "",
        written: writtenCode(pack),
      }));
    }),
  /** The cartons and pallets that were numbered or filled in one step, for printing. */
  labels: tenantRoleProcedure(managers)
    .input(z.object({ id }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const db = await database();
      await findEvent(db, tenantId, input.id);
      const rows = await db
        .select({
          containerId: traceEventItems.containerId,
          parentId: traceEventItems.parentId,
        })
        .from(traceEventItems)
        .where(eq(traceEventItems.eventId, input.id));
      const wanted = new Set(
        rows.flatMap(row => row.parentId ?? row.containerId ?? [])
      );
      const outer = await readParts(Array.from(wanted), some =>
        db
          .select()
          .from(traceContainers)
          .where(inArray(traceContainers.id, some))
      );
      const { containers, packs } = await contentsOf(db, tenantId, outer);
      const inside = new Map<string, Pack[]>();
      for (const pack of packs) {
        const carton = containers.find(row => row.id === pack.containerId)!;
        for (const key of [carton.id, carton.parentId ?? ""])
          inside.set(key, [...(inside.get(key) ?? []), pack]);
      }
      return Promise.all(
        outer
          .sort((a, b) => a.sscc.localeCompare(b.sscc))
          .map(async row => ({
            sscc: row.sscc,
            lots: await lotsOf(db, inside.get(row.id) ?? []),
          }))
      );
    }),
  /** For a list with a mistake, while nothing from it has arrived. */
  cancel: tenantRoleProcedure(managers)
    .input(z.object({ id, reason: why }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await inCompanyLock(scope.tenantId, async tx => {
        const event = await findEvent(tx, scope.tenantId, input.id);
        if (
          !["registered", "commissioning"].includes(event.kind) ||
          event.cancelledAt
        )
          throw fail("This record can't be cancelled");
        const packs = await packsOfEvent(tx, event.id);
        requirePacks(
          packs,
          pack => pack.status === "expected",
          "This pack is already in stock"
        );
        await changePacks(tx, packs, {
          status: "cancelled",
          containerId: null,
        });
        const now = new Date();
        await tx
          .update(traceEvents)
          .set({ cancelledAt: now, reason: input.reason })
          .where(eq(traceEvents.id, event.id));
        // The packing saved with the list goes with it.
        if (event.kind === "commissioning")
          await tx
            .update(traceEvents)
            .set({ cancelledAt: now, reason: input.reason })
            .where(
              and(
                eq(traceEvents.tenantId, scope.tenantId),
                eq(traceEvents.eventNumber, event.eventNumber + 1),
                eq(traceEvents.kind, "packing"),
                eq(
                  traceEvents.occurredAt,
                  new Date(event.occurredAt.getTime() + 1000)
                )
              )
            );
      });
      await audit(
        scope,
        "trace_event",
        input.id,
        "traceability.codes_cancelled",
        { cancelled: true },
        input.reason,
        "status_change"
      );
      return { success: true } as const;
    }),
});

/** The reported records a file is made of, with their codes and location numbers. */
async function fileEvents(db: Reader, tenantId: string, eventIds: string[]) {
  const events = await db
    .select()
    .from(traceEvents)
    .where(
      and(eq(traceEvents.tenantId, tenantId), inArray(traceEvents.id, eventIds))
    )
    // In the same second a code must still come before its packing, or the file is rejected.
    .orderBy(traceEvents.eventNumber);
  if (events.length !== new Set(eventIds).size)
    throw fail("This record was not found", "NOT_FOUND");
  const places = await db
    .select()
    .from(traceLocations)
    .where(eq(traceLocations.tenantId, tenantId));
  const sites = await db
    .select({ id: inventorySites.id, name: inventorySites.name })
    .from(inventorySites)
    .where(eq(inventorySites.tenantId, tenantId));
  const siteGln = (siteId: string) => {
    const gln = places.find(row => row.siteId === siteId)?.gln;
    if (gln) return gln;
    throw fail(
      `Add the location number (GLN) on the Setup tab for: ${sites.find(site => site.id === siteId)?.name}`
    );
  };
  return Promise.all(
    events.map(async (event): Promise<FileEvent> => {
      const { kind } = event;
      if (
        event.cancelledAt ||
        (kind !== "commissioning" &&
          kind !== "packing" &&
          kind !== "shipping" &&
          kind !== "receiving")
      )
        throw fail("The authority's guides have no file for this record");
      let toGln: string | null = null;
      if (event.toSiteId) toGln = siteGln(event.toSiteId);
      else if (event.invoiceId) {
        const [customer] = await db
          .select({ id: accounts.id, name: accounts.name })
          .from(salesInvoices)
          .innerJoin(accounts, eq(accounts.id, salesInvoices.accountId))
          .where(eq(salesInvoices.id, event.invoiceId));
        toGln = places.find(row => row.accountId === customer.id)?.gln ?? null;
        if (!toGln)
          throw fail(
            `Add the location number (GLN) on the Setup tab for: ${customer.name}`
          );
      }
      const items = await db
        .select({
          id: traceEventItems.id,
          parentId: traceEventItems.parentId,
          pack: tracePacks,
          container: traceContainers,
        })
        .from(traceEventItems)
        .leftJoin(tracePacks, eq(tracePacks.id, traceEventItems.packId))
        .leftJoin(
          traceContainers,
          eq(traceContainers.id, traceEventItems.containerId)
        )
        .where(
          and(
            eq(traceEventItems.eventId, event.id),
            eq(traceEventItems.scanned, true)
          )
        )
        .orderBy(traceEventItems.id);
      const parents = new Map(
        (
          await readParts(
            Array.from(new Set(items.flatMap(item => item.parentId ?? []))),
            some =>
              db
                .select()
                .from(traceContainers)
                .where(inArray(traceContainers.id, some))
          )
        ).map(row => [row.id, row.sscc] as const)
      );
      return {
        id: event.id,
        kind,
        occurredAt: event.occurredAt,
        gln: siteGln(event.siteId),
        toGln,
        imported: event.imported,
        manufacturedOn: event.manufacturedOn,
        codes: items.map(item => {
          const parent = parents.get(item.parentId ?? "") ?? null;
          return item.pack
            ? { ...item.pack, type: "pack" as const, parent }
            : {
                type: "container" as const,
                sscc: item.container!.sscc,
                parent,
              };
        }),
      };
    })
  );
}

const reportsRouter = router({
  list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await database();
    return db
      .select({
        id: traceEvents.id,
        eventNumber: traceEvents.eventNumber,
        kind: traceEvents.kind,
        packCount: traceEvents.packCount,
        occurredAt: traceEvents.occurredAt,
        siteName: inventorySites.name,
        toSiteName: sql<
          string | null
        >`(SELECT s.name FROM inventorySites s WHERE s.id = ${traceEvents.toSiteId})`,
        accountName: accounts.name,
        invoiceNumber: salesInvoices.invoiceNumber,
        reportedAt: traceEvents.reportedAt,
      })
      .from(traceEvents)
      .innerJoin(inventorySites, eq(inventorySites.id, traceEvents.siteId))
      .leftJoin(salesInvoices, eq(salesInvoices.id, traceEvents.invoiceId))
      .leftJoin(accounts, eq(accounts.id, salesInvoices.accountId))
      .where(
        and(
          eq(traceEvents.tenantId, tenantId),
          isNull(traceEvents.cancelledAt),
          sql`${traceEvents.kind} <> 'registered'`
        )
      )
      .orderBy(sql`${traceEvents.reportedAt} IS NOT NULL`, newest)
      .limit(300);
  }),
  csv: tenantRoleProcedure(managers)
    .input(z.object({ ids: z.array(id).min(1).max(100) }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const events = await fileEvents(await database(), tenantId, input.ids);
      return read(() => csvFile(events));
    }),
  xml: tenantRoleProcedure(managers)
    .input(z.object({ id }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const db = await database();
      const [event] = await fileEvents(db, tenantId, [input.id]);
      const { companyPrefix, otherPrefixes } = await settingsOf(db, tenantId);
      return read(() =>
        epcisFile(
          event,
          [...(companyPrefix ? [companyPrefix] : []), ...otherPrefixes],
          new Date()
        )
      );
    }),
  mark: tenantRoleProcedure(managers)
    .input(
      z.object({ ids: z.array(id).min(1).max(100), reported: z.boolean() })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await (
        await database()
      )
        .update(traceEvents)
        .set(
          input.reported
            ? { reportedAt: new Date(), reportedBy: scope.userId }
            : { reportedAt: null, reportedBy: null }
        )
        .where(
          and(
            eq(traceEvents.tenantId, scope.tenantId),
            inArray(traceEvents.id, input.ids)
          )
        );
      await audit(
        scope,
        "trace_event",
        input.ids[0],
        input.reported ? "traceability.reported" : "traceability.unreported",
        input,
        input.reported
          ? "Marked as sent to the drug authority"
          : "Marked as not sent to the drug authority",
        "status_change"
      );
      return { success: true } as const;
    }),
});

const recallsRouter = router({
  list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    return (await database())
      .select({
        id: traceRecalls.id,
        productId: traceRecalls.productId,
        productName: products.name,
        lotNumber: traceRecalls.lotNumber,
        reason: traceRecalls.reason,
        createdAt: traceRecalls.createdAt,
        closedAt: traceRecalls.closedAt,
      })
      .from(traceRecalls)
      .innerJoin(products, eq(products.id, traceRecalls.productId))
      .where(eq(traceRecalls.tenantId, tenantId))
      .orderBy(desc(traceRecalls.createdAt))
      .limit(100);
  }),
  open: tenantRoleProcedure(managers)
    .input(
      z.object({
        productId: id,
        lotNumber: z.string().trim().min(1).max(128),
        reason: why,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const recallId = randomUUID();
      await inCompanyLock(scope.tenantId, async tx => {
        const [product] = await tx
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.tenantId, scope.tenantId),
              eq(products.id, input.productId)
            )
          );
        if (!product) throw fail("Choose a product from the list");
        const open = await recalledBatches(tx, scope.tenantId);
        if (open.has(batchKey(input.productId, input.lotNumber)))
          throw fail("This batch is already recalled", "CONFLICT");
        await tx.insert(traceRecalls).values({
          ...input,
          id: recallId,
          tenantId: scope.tenantId,
          createdBy: scope.userId,
        });
      });
      await audit(
        scope,
        "trace_recall",
        recallId,
        "traceability.recall_opened",
        input,
        input.reason
      );
      return { id: recallId };
    }),
  close: tenantRoleProcedure(["admin"])
    .input(z.object({ id, reason: why }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const [result] = await (
        await database()
      )
        .update(traceRecalls)
        .set({ closedAt: new Date(), closedBy: scope.userId })
        .where(
          and(
            eq(traceRecalls.tenantId, scope.tenantId),
            eq(traceRecalls.id, input.id),
            isNull(traceRecalls.closedAt)
          )
        );
      if (!result.affectedRows) throw fail("This recall is already closed");
      await audit(
        scope,
        "trace_recall",
        input.id,
        "traceability.recall_closed",
        { closed: true },
        input.reason,
        "status_change"
      );
      return { success: true } as const;
    }),
  /** Where a batch went. It reads the stock books, so it also covers packs without serials. */
  report: tenantRoleProcedure(readers)
    .input(
      z.object({ productId: id, lotNumber: z.string().trim().min(1).max(128) })
    )
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const db = await database();
      const [product] = await db
        .select({ name: products.name })
        .from(products)
        .where(
          and(eq(products.tenantId, tenantId), eq(products.id, input.productId))
        );
      if (!product) throw fail("Choose a product from the list");
      const ofBatch = and(
        eq(inventoryStockLedger.tenantId, tenantId),
        eq(inventoryStockLedger.productName, product.name),
        eq(inventoryStockLedger.lotNumber, input.lotNumber)
      );
      const sites = await db
        .select({
          siteName: inventorySites.name,
          quantity:
            sql<number>`SUM(${inventoryStockLedger.quantityDelta})`.mapWith(
              Number
            ),
        })
        .from(inventoryStockLedger)
        .innerJoin(
          inventorySites,
          eq(inventorySites.id, inventoryStockLedger.siteId)
        )
        .where(ofBatch)
        .groupBy(inventorySites.id, inventorySites.name);
      const sold = await db
        .select({
          invoiceId: salesInvoices.id,
          invoiceNumber: salesInvoices.invoiceNumber,
          soldAt: salesInvoices.createdAt,
          accountId: accounts.id,
          accountName: accounts.name,
          phone: accounts.phone,
          // A voided invoice put its goods back under the same number.
          sold: sql<number>`-SUM(${inventoryStockLedger.quantityDelta})`.mapWith(
            Number
          ),
          returned:
            sql<number>`COALESCE((SELECT SUM(l.quantity + l.bonusQuantity) FROM salesReturnLines l INNER JOIN salesReturns r ON r.id = l.returnId WHERE r.invoiceId = ${salesInvoices.id} AND r.status = 'issued' AND l.productName = ${product.name} AND l.lotNumber = ${input.lotNumber}), 0)`.mapWith(
              Number
            ),
        })
        .from(inventoryStockLedger)
        .innerJoin(
          salesInvoices,
          eq(salesInvoices.id, inventoryStockLedger.referenceId)
        )
        .innerJoin(accounts, eq(accounts.id, salesInvoices.accountId))
        .where(
          and(ofBatch, eq(inventoryStockLedger.referenceType, "sales_invoice"))
        )
        .groupBy(
          salesInvoices.id,
          salesInvoices.invoiceNumber,
          salesInvoices.createdAt,
          accounts.id,
          accounts.name,
          accounts.phone
        )
        .orderBy(accounts.name, salesInvoices.invoiceNumber);
      return {
        productName: product.name,
        sites: sites.filter(site => site.quantity !== 0),
        customers: sold.filter(row => row.sold > 0),
      };
    }),
});

const setupRouter = router({
  get: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await database();
    const { companyPrefix, otherPrefixes } = await settingsOf(db, tenantId);
    const sites = await db
      .select({
        id: inventorySites.id,
        name: inventorySites.name,
        gln: traceLocations.gln,
      })
      .from(inventorySites)
      .leftJoin(traceLocations, eq(traceLocations.siteId, inventorySites.id))
      .where(
        and(
          eq(inventorySites.tenantId, tenantId),
          eq(inventorySites.status, "active")
        )
      )
      .orderBy(inventorySites.name);
    const customers = await db
      .select({
        id: accounts.id,
        name: accounts.name,
        gln: traceLocations.gln,
      })
      .from(accounts)
      .leftJoin(traceLocations, eq(traceLocations.accountId, accounts.id))
      .where(
        and(
          eq(accounts.tenantId, tenantId),
          eq(accounts.status, "active"),
          sql`${accounts.accountType} <> 'hcp'`
        )
      )
      .orderBy(accounts.name)
      .limit(5000);
    return {
      companyPrefix,
      otherPrefixes,
      products: await gtinsOf(db, tenantId),
      sites,
      customers,
    };
  }),
  saveCompany: tenantRoleProcedure(managers)
    .input(
      z.object({
        companyPrefix: z
          .string()
          .regex(/^\d{6,12}$/, "A GS1 company prefix has 6 to 12 digits")
          .nullable(),
        otherPrefixes: z
          .array(
            z
              .string()
              .regex(/^\d{6,12}$/, "A GS1 company prefix has 6 to 12 digits")
          )
          .max(500),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const values = { ...input, updatedBy: scope.userId };
      await (
        await database()
      )
        .insert(traceSettings)
        .values({ ...values, tenantId: scope.tenantId })
        .onDuplicateKeyUpdate({ set: values });
      await audit(
        scope,
        "trace_settings",
        scope.tenantId,
        "traceability.settings_saved",
        input,
        "GS1 company prefixes saved",
        "status_change"
      );
      return { success: true } as const;
    }),
  saveGtin: tenantRoleProcedure(managers)
    .input(z.object({ productId: id, gtin: z.string().trim().max(14) }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const gtin = input.gtin ? normalGtin(input.gtin) : null;
      if (input.gtin && !gtin)
        throw fail("This international code is not correct. Check its digits.");
      await inCompanyLock(scope.tenantId, async tx => {
        const known = await gtinsOf(tx, scope.tenantId);
        const product = known.find(row => row.productId === input.productId);
        if (!product) throw fail("Choose a product from the list");
        if (gtin && known.some(row => row !== product && row.gtin === gtin))
          throw fail("Another product already has this code", "CONFLICT");
        if (product.gtin && product.gtin !== gtin) {
          const [used] = await tx
            .select({ id: tracePacks.id })
            .from(tracePacks)
            .where(
              and(
                eq(tracePacks.tenantId, scope.tenantId),
                eq(tracePacks.productId, input.productId),
                sql`${tracePacks.status} <> 'cancelled'`
              )
            )
            .limit(1);
          if (used)
            throw fail("Packs are already recorded with this product's code");
        }
        const values = { gtin, updatedBy: scope.userId };
        await tx
          .insert(traceProducts)
          .values({
            ...values,
            productId: input.productId,
            tenantId: scope.tenantId,
          })
          .onDuplicateKeyUpdate({ set: values });
      });
      await audit(
        scope,
        "product",
        input.productId,
        "traceability.gtin_saved",
        { gtin },
        "International product code saved",
        "status_change"
      );
      return { success: true } as const;
    }),
  saveGln: tenantRoleProcedure(managers)
    .input(
      z.object({
        siteId: id.optional(),
        accountId: id.optional(),
        gln: z.string().trim().max(13),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const { siteId, accountId } = input;
      const gln = input.gln || null;
      if (gln && !isGln(gln))
        throw fail("This location number is not correct. Check its digits.");
      await inCompanyLock(scope.tenantId, async tx => {
        if (siteId) await requireSite(tx, scope.tenantId, siteId);
        else {
          const [account] = await tx
            .select({ id: accounts.id })
            .from(accounts)
            .where(
              and(
                eq(accounts.tenantId, scope.tenantId),
                eq(accounts.id, accountId ?? "")
              )
            );
          if (!account) throw fail("Choose an active account");
        }
        const values = { gln, updatedBy: scope.userId };
        await tx
          .insert(traceLocations)
          .values({
            ...values,
            tenantId: scope.tenantId,
            siteId: siteId ?? null,
            accountId: siteId ? null : accountId,
          })
          .onDuplicateKeyUpdate({ set: values });
      });
      await audit(
        scope,
        "trace_location",
        (siteId ?? accountId)!,
        "traceability.gln_saved",
        { gln },
        "Location number saved",
        "status_change"
      );
      return { success: true } as const;
    }),
});

/** A short answer for the person holding the scanner. */
async function describe(db: Reader, tenantId: string, selection: Selection) {
  const recalled = await recalledBatches(db, tenantId);
  const today = businessDay();
  const lots = await lotsOf(db, selection.packs);
  return {
    packs: selection.packs.length + selection.unknown.length,
    statuses: Array.from(new Set(selection.packs.map(pack => pack.status))),
    lots: lots.map(lot => ({
      ...lot,
      expired: lot.expiryDate <= today,
      recalled: recalled.has(batchKey(lot.productId, lot.lotNumber)),
    })),
  };
}

export const traceabilityRouter = router({
  setup: setupRouter,
  lists: lotsRouter,
  reports: reportsRouter,
  recalls: recallsRouter,

  /** Products by international code, for forms that only fill in what was scanned. */
  products: tenantRoleProcedure(["admin", "manager", "rep", "exec"]).query(
    async ({ ctx }) =>
      (
        await gtinsOf(await database(), resolveTenantScope(ctx.user!).tenantId)
      ).filter(row => row.gtin)
  ),

  /** Checks one barcode while a list is being scanned. */
  check: tenantRoleProcedure(managers)
    .input(z.object({ code: z.string().min(1).max(200) }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const db = await database();
      const code = read(() => readCode(input.code));
      const selection = await selectCodes(db, tenantId, [input.code]);
      const [unknown] = selection.unknown;
      const product = unknown
        ? (await gtinsOf(db, tenantId)).find(row => row.gtin === unknown.gtin)
        : undefined;
      if (unknown && !product)
        throw fail(
          `No product has this international code. Add it on the Setup tab: ${unknown.gtin}`
        );
      const found = await describe(db, tenantId, selection);
      return {
        ...found,
        /** The same pack always gives the same key, however it was scanned. */
        key:
          code.type === "container"
            ? code.sscc
            : code.type === "pack"
              ? `${code.gtin} ${code.serial}`
              : code.gtin,
        label:
          code.type === "container"
            ? code.sscc
            : code.type === "pack"
              ? code.serial
              : code.gtin,
        isCarton: code.type === "container",
        isNew: !!unknown,
        lots: unknown
          ? [
              {
                productId: product!.productId,
                productName: product!.productName,
                lotNumber: unknown.lotNumber ?? "",
                expiryDate: unknown.expiryDate ?? "",
                quantity: 1,
                expired:
                  !!unknown.expiryDate && unknown.expiryDate <= businessDay(),
                recalled: false,
              },
            ]
          : found.lots,
      };
    }),

  /** Everything known about a pack, a carton or a product. */
  lookup: tenantRoleProcedure(readers)
    .input(z.object({ code: z.string().min(1).max(200) }))
    .query(async ({ ctx, input }) => {
      const { tenantId } = resolveTenantScope(ctx.user!);
      const db = await database();
      const code = read(() => readCode(input.code));
      if (code.type === "product") {
        const product = (await gtinsOf(db, tenantId)).find(
          row => row.gtin === code.gtin
        );
        if (!product)
          throw fail(
            `No product has this international code. Add it on the Setup tab: ${code.gtin}`
          );
        const sites = await db
          .select({ id: inventorySites.id, name: inventorySites.name })
          .from(inventorySites)
          .where(eq(inventorySites.tenantId, tenantId));
        const stock = stockBalances(await ledgerOf(db, tenantId))
          .filter(
            lot =>
              lot.productName.toLowerCase() ===
              product.productName.toLowerCase()
          )
          .map(lot => ({
            siteName: sites.find(site => site.id === lot.siteId)?.name ?? "",
            lotNumber: lot.lotNumber,
            expiryDate: lot.expiryDate?.toISOString().slice(0, 10) ?? null,
            quantity: lot.quantity,
          }));
        return { type: "product" as const, ...product, stock };
      }
      let selection: Selection;
      if (code.type === "pack") {
        const pack = (await findPacks(db, tenantId, [code])).get(
          `${code.gtin} ${code.serial}`
        );
        if (!pack)
          throw fail(
            `This pack is not known here. It may be counterfeit, or not received yet: ${code.serial}`
          );
        selection = {
          packs: [pack],
          containers: [],
          scanned: new Set([pack.id]),
          unknown: [],
        };
      } else {
        const outer = await findContainers(db, tenantId, [code.sscc]);
        if (!outer.length)
          throw fail(
            `This carton is not known. Add the supplier's list of codes first: ${code.sscc}`
          );
        selection = {
          ...(await contentsOf(db, tenantId, outer)),
          scanned: new Set([outer[0].id]),
          unknown: [],
        };
      }
      const [self] = Array.from(selection.scanned);
      const history = await db
        .selectDistinct({
          id: traceEvents.id,
          eventNumber: traceEvents.eventNumber,
          kind: traceEvents.kind,
          occurredAt: traceEvents.occurredAt,
          cancelledAt: traceEvents.cancelledAt,
          reason: traceEvents.reason,
          damaged: traceEvents.damaged,
          siteName: inventorySites.name,
          toSiteName: sql<
            string | null
          >`(SELECT s.name FROM inventorySites s WHERE s.id = ${traceEvents.toSiteId})`,
          accountName: accounts.name,
          invoiceNumber: salesInvoices.invoiceNumber,
          userName: users.name,
        })
        .from(traceEventItems)
        .innerJoin(traceEvents, eq(traceEvents.id, traceEventItems.eventId))
        .innerJoin(inventorySites, eq(inventorySites.id, traceEvents.siteId))
        .innerJoin(users, eq(users.id, traceEvents.createdBy))
        .leftJoin(salesInvoices, eq(salesInvoices.id, traceEvents.invoiceId))
        .leftJoin(accounts, eq(accounts.id, salesInvoices.accountId))
        .where(
          and(
            eq(traceEvents.tenantId, tenantId),
            code.type === "pack"
              ? eq(traceEventItems.packId, self)
              : eq(traceEventItems.containerId, self)
          )
        )
        .orderBy(traceEvents.eventNumber);
      const [first] = selection.packs;
      const carton = first?.containerId
        ? await db
            .select({ sscc: traceContainers.sscc })
            .from(traceContainers)
            .where(eq(traceContainers.id, first.containerId))
        : [];
      return {
        type: code.type,
        label: code.type === "pack" ? code.serial : code.sscc,
        gtin: code.type === "pack" ? code.gtin : null,
        carton: code.type === "pack" ? (carton[0]?.sscc ?? null) : null,
        ...(await describe(db, tenantId, selection)),
        history,
      };
    }),

  receive: tenantRoleProcedure(managers)
    .input(
      z.object({
        siteId: id,
        codes,
        /** The goods complete a purchase order, which is then received too. */
        orderId: id.optional(),
        /** False when the quantities were entered in the stock books before. */
        addToStock: z.boolean().default(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        await requireSite(tx, scope.tenantId, input.siteId);
        const selection = await selectCodes(tx, scope.tenantId, input.codes);
        requirePacks(
          selection.packs,
          pack =>
            pack.status === "expected" ||
            (pack.status === "in_transit" && pack.siteId === input.siteId),
          "This pack is already in stock"
        );
        const arrived = selection.packs.filter(
          pack => pack.status === "in_transit"
        );
        const bought = selection.packs.filter(
          pack => pack.status === "expected"
        );
        if (selection.unknown.length) {
          const known = await gtinsOf(tx, scope.tenantId);
          const fresh = selection.unknown.map((code): Pack => {
            const product = known.find(row => row.gtin === code.gtin);
            if (!product)
              throw fail(
                `No product has this international code. Add it on the Setup tab: ${code.gtin}`
              );
            if (!code.lotNumber || !code.expiryDate)
              throw fail(
                `Scan the square code, which also has the batch and expiry date: ${code.serial}`
              );
            return {
              id: randomUUID(),
              tenantId: scope.tenantId,
              productId: product.productId,
              gtin: code.gtin,
              serial: code.serial,
              lotNumber: code.lotNumber,
              expiryDate: code.expiryDate,
              status: "expected",
              siteId: null,
              containerId: null,
              invoiceId: null,
              createdAt: new Date(),
            };
          });
          for (const some of inParts(fresh))
            await tx.insert(tracePacks).values(some);
          bought.push(...fresh);
          selection.packs.push(...fresh);
          for (const pack of fresh) selection.scanned.add(pack.id);
        }
        const today = businessDay();
        const expired = bought.find(pack => pack.expiryDate <= today);
        if (expired) throw fail(`This pack is expired: ${expired.serial}`);

        await takeOutOfCartons(tx, scope, selection, input.siteId);
        const lots = await lotsOf(tx, bought);
        const event = await recordEvent(
          tx,
          scope,
          { kind: "receiving", siteId: input.siteId },
          itemsOf(selection)
        );
        if (input.orderId) {
          if (!bought.length || arrived.length)
            throw fail(
              "Receive the purchase order and the transfer separately"
            );
          const { productName } = await receivePurchase(
            tx,
            scope,
            input.orderId,
            input.siteId,
            lots.map(lot => ({ ...lot, expiryDate: new Date(lot.expiryDate) }))
          );
          const other = lots.find(
            lot => lot.productName.toLowerCase() !== productName.toLowerCase()
          );
          if (other)
            throw fail(
              `This product is not on the purchase order: ${other.productName}`
            );
        } else if (input.addToStock)
          await moveStock(
            tx,
            scope,
            input.siteId,
            lots,
            "receipt",
            1,
            event.id,
            `Scanned receipt ${event.eventNumber}`
          );
        else {
          const inBooks = await bookStock(tx, scope.tenantId, input.siteId);
          const coded = await lotsOf(
            tx,
            await tx
              .select()
              .from(tracePacks)
              .where(
                and(
                  eq(tracePacks.tenantId, scope.tenantId),
                  eq(tracePacks.siteId, input.siteId),
                  eq(tracePacks.status, "in_stock")
                )
              )
          );
          const keyOf = (lot: (typeof lots)[number]) =>
            `${batchKey(lot.productId, lot.lotNumber)}|${lot.expiryDate}`;
          for (const lot of lots) {
            const already =
              coded.find(row => keyOf(row) === keyOf(lot))?.quantity ?? 0;
            if (already + lot.quantity > inBooks(lot))
              throw fail(
                `The stock books show less than this. Count the stock first: ${lot.productName} ${lot.lotNumber}`
              );
          }
        }
        await moveStock(
          tx,
          scope,
          input.siteId,
          await lotsOf(tx, arrived),
          "transfer_in",
          1,
          event.id,
          `Scanned receipt ${event.eventNumber}`
        );
        await changePacks(tx, selection.packs, {
          status: "in_stock",
          siteId: input.siteId,
        });
        return { id: event.id, packs: selection.packs.length };
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.received",
        {
          siteId: input.siteId,
          orderId: input.orderId,
          addToStock: input.addToStock,
          packs: saved.packs,
        },
        "Packs received by scanning"
      );
      return saved;
    }),

  /** Puts packs in a new carton, or cartons on a new pallet. */
  pack: tenantRoleProcedure(managers)
    .input(z.object({ siteId: id, codes }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        await requireSite(tx, scope.tenantId, input.siteId);
        const selection = await selectCodes(tx, scope.tenantId, input.codes);
        noUnknown(selection);
        requirePacks(
          selection.packs,
          pack => pack.status === "in_stock" && pack.siteId === input.siteId
        );
        const cartons = selection.containers.filter(row =>
          selection.scanned.has(row.id)
        );
        const packs = selection.packs.filter(pack =>
          selection.scanned.has(pack.id)
        );
        if (
          (cartons.length && packs.length) ||
          cartons.length < selection.containers.length
        )
          throw fail("Put packs in cartons, and cartons on a pallet");
        await takeOutOfCartons(tx, scope, selection, input.siteId);
        const [sscc] = await newCartons(tx, scope, 1);
        const containerId = randomUUID();
        await tx
          .insert(traceContainers)
          .values({ id: containerId, tenantId: scope.tenantId, sscc });
        const made = await recordEvent(
          tx,
          scope,
          { kind: "commissioning", siteId: input.siteId },
          [{ containerId, scanned: true }]
        );
        const event = await recordEvent(
          tx,
          scope,
          {
            kind: "packing",
            siteId: input.siteId,
            occurredAt: new Date(made.occurredAt.getTime() + 1000),
          },
          [
            ...packs.map(pack => ({
              packId: pack.id,
              parentId: containerId,
              scanned: true,
            })),
            ...cartons.map(row => ({
              containerId: row.id,
              parentId: containerId,
              scanned: true,
            })),
          ]
        );
        await changePacks(tx, packs, { containerId });
        if (cartons.length)
          await tx
            .update(traceContainers)
            .set({ parentId: containerId })
            .where(
              inArray(
                traceContainers.id,
                cartons.map(row => row.id)
              )
            );
        return { id: event.id, sscc, packs: selection.packs.length };
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.packed",
        saved,
        "Carton packed by scanning"
      );
      return saved;
    }),

  /** Invoices whose goods were not all scanned out, and returns not scanned back. */
  waiting: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await database();
    const invoices = await db
      .select({
        id: salesInvoices.id,
        invoiceNumber: salesInvoices.invoiceNumber,
        createdAt: salesInvoices.createdAt,
        accountName: accounts.name,
        siteName: inventorySites.name,
      })
      .from(salesInvoices)
      .innerJoin(accounts, eq(accounts.id, salesInvoices.accountId))
      .innerJoin(inventorySites, eq(inventorySites.id, salesInvoices.siteId))
      .where(
        and(
          eq(salesInvoices.tenantId, tenantId),
          eq(salesInvoices.status, "issued")
        )
      )
      .orderBy(desc(salesInvoices.invoiceNumber))
      .limit(500);
    const lots = await invoiceLots(
      db,
      tenantId,
      invoices.map(invoice => invoice.id)
    );
    const transfers = await db
      .select({
        id: traceEvents.id,
        eventNumber: traceEvents.eventNumber,
        occurredAt: traceEvents.occurredAt,
        siteName: inventorySites.name,
        toSiteName: sql<string>`(SELECT s.name FROM inventorySites s WHERE s.id = ${traceEvents.toSiteId})`,
        packs: sql<number>`COUNT(${tracePacks.id})`.mapWith(Number),
      })
      .from(traceEvents)
      .innerJoin(inventorySites, eq(inventorySites.id, traceEvents.siteId))
      .innerJoin(traceEventItems, eq(traceEventItems.eventId, traceEvents.id))
      .innerJoin(
        tracePacks,
        and(
          eq(tracePacks.id, traceEventItems.packId),
          eq(tracePacks.status, "in_transit"),
          eq(tracePacks.siteId, traceEvents.toSiteId)
        )
      )
      .where(
        and(
          eq(traceEvents.tenantId, tenantId),
          isNotNull(traceEvents.toSiteId),
          isNull(traceEvents.cancelledAt)
        )
      )
      .groupBy(traceEvents.id, inventorySites.name)
      .orderBy(traceEvents.eventNumber);
    const limit = Date.now() - receiveWithinHours * 3_600_000;
    return {
      invoices: invoices.flatMap(invoice => {
        const own = lots.filter(lot => lot.invoiceId === invoice.id);
        return own.length ? { ...invoice, lots: own } : [];
      }),
      transfers: transfers.map(row => ({
        ...row,
        late: row.occurredAt.getTime() < limit,
      })),
    };
  }),

  /** Shipments that can still be taken back as a mistake. */
  shipments: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    return (await database())
      .select({
        id: traceEvents.id,
        eventNumber: traceEvents.eventNumber,
        occurredAt: traceEvents.occurredAt,
        packCount: traceEvents.packCount,
        siteName: inventorySites.name,
        toSiteName: sql<
          string | null
        >`(SELECT s.name FROM inventorySites s WHERE s.id = ${traceEvents.toSiteId})`,
        accountName: accounts.name,
        invoiceNumber: salesInvoices.invoiceNumber,
        reportedAt: traceEvents.reportedAt,
        cancelledAt: traceEvents.cancelledAt,
      })
      .from(traceEvents)
      .innerJoin(inventorySites, eq(inventorySites.id, traceEvents.siteId))
      .leftJoin(salesInvoices, eq(salesInvoices.id, traceEvents.invoiceId))
      .leftJoin(accounts, eq(accounts.id, salesInvoices.accountId))
      .where(
        and(
          eq(traceEvents.tenantId, tenantId),
          eq(traceEvents.kind, "shipping")
        )
      )
      .orderBy(newest)
      .limit(50);
  }),

  ship: tenantRoleProcedure(managers)
    .input(z.object({ invoiceId: id, codes }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        const invoice = await issuedInvoice(
          tx,
          scope.tenantId,
          input.invoiceId
        );
        const selection = await selectCodes(tx, scope.tenantId, input.codes);
        noUnknown(selection);
        requirePacks(
          selection.packs,
          pack => pack.status === "in_stock" && pack.siteId === invoice.siteId
        );
        await requireSellable(tx, scope.tenantId, selection.packs);
        const due = await invoiceLots(tx, scope.tenantId, [invoice.id]);
        await requireRoom(
          tx,
          selection.packs,
          new Map(
            due.map(lot => [
              batchKey(lot.productId, lot.lotNumber),
              lot.quantity - lot.shipped,
            ])
          ),
          "This is more than the invoice has of this batch"
        );
        await takeOutOfCartons(tx, scope, selection, invoice.siteId);
        const event = await recordEvent(
          tx,
          scope,
          {
            kind: "shipping",
            siteId: invoice.siteId,
            invoiceId: invoice.id,
          },
          itemsOf(selection)
        );
        await changePacks(tx, selection.packs, {
          status: "shipped",
          siteId: null,
          invoiceId: invoice.id,
        });
        return { id: event.id, packs: selection.packs.length };
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.shipped",
        { invoiceId: input.invoiceId, packs: saved.packs },
        "Packs scanned out for an invoice"
      );
      return saved;
    }),

  transfer: tenantRoleProcedure(managers)
    .input(z.object({ siteId: id, toSiteId: id, codes }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      if (input.siteId === input.toSiteId)
        throw fail("Choose two different warehouses");
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        await requireSite(tx, scope.tenantId, input.siteId);
        await requireSite(tx, scope.tenantId, input.toSiteId);
        const selection = await selectCodes(tx, scope.tenantId, input.codes);
        noUnknown(selection);
        requirePacks(
          selection.packs,
          pack => pack.status === "in_stock" && pack.siteId === input.siteId
        );
        await takeOutOfCartons(tx, scope, selection, input.siteId);
        const event = await recordEvent(
          tx,
          scope,
          {
            kind: "shipping",
            siteId: input.siteId,
            toSiteId: input.toSiteId,
          },
          itemsOf(selection)
        );
        await moveStock(
          tx,
          scope,
          input.siteId,
          await lotsOf(tx, selection.packs),
          "transfer_out",
          -1,
          event.id,
          `Scanned transfer ${event.eventNumber}`
        );
        await changePacks(tx, selection.packs, {
          status: "in_transit",
          siteId: input.toSiteId,
        });
        return { id: event.id, packs: selection.packs.length };
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.transferred",
        { from: input.siteId, to: input.toSiteId, packs: saved.packs },
        "Packs sent to another warehouse"
      );
      return saved;
    }),

  cancelShipment: tenantRoleProcedure(managers)
    .input(z.object({ id, reason: why }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      await inCompanyLock(scope.tenantId, async tx => {
        const event = await findEvent(tx, scope.tenantId, input.id);
        if (event.kind !== "shipping" || event.cancelledAt)
          throw fail("This record can't be cancelled");
        const packs = await packsOfEvent(tx, event.id);
        // A pack may have moved on since; then it is too late to undo the shipment.
        const [later] = await tx
          .select({ value: sql<number>`COUNT(*)`.mapWith(Number) })
          .from(traceEventItems)
          .innerJoin(traceEvents, eq(traceEvents.id, traceEventItems.eventId))
          .where(
            and(
              eq(traceEvents.tenantId, scope.tenantId),
              isNull(traceEvents.cancelledAt),
              sql`${traceEvents.eventNumber} > ${event.eventNumber}`,
              sql`${traceEventItems.packId} IN (SELECT i.packId FROM traceEventItems i WHERE i.eventId = ${event.id} AND i.packId IS NOT NULL)`
            )
          );
        if (later.value)
          throw fail("Some of these packs already arrived or came back");
        await changePacks(tx, packs, {
          status: "in_stock",
          siteId: event.siteId,
          invoiceId: null,
        });
        if (event.toSiteId)
          await moveStock(
            tx,
            scope,
            event.siteId,
            await lotsOf(tx, packs),
            "transfer_in",
            1,
            event.id,
            `Cancelled transfer ${event.eventNumber}`
          );
        await tx
          .update(traceEvents)
          .set({ cancelledAt: new Date(), reason: input.reason })
          .where(eq(traceEvents.id, event.id));
      });
      await audit(
        scope,
        "trace_event",
        input.id,
        "traceability.shipment_cancelled",
        { cancelled: true },
        input.reason,
        "status_change"
      );
      return { success: true } as const;
    }),

  /** Packs a customer sent back, after the return was saved on the invoice. */
  takeBack: tenantRoleProcedure(managers)
    .input(z.object({ invoiceId: id, damaged: z.boolean(), codes }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        const invoice = await issuedInvoice(
          tx,
          scope.tenantId,
          input.invoiceId
        );
        const selection = await selectCodes(tx, scope.tenantId, input.codes);
        noUnknown(selection);
        requirePacks(
          selection.packs,
          pack => pack.status === "shipped",
          "This pack is already in stock"
        );
        const other = selection.packs.find(
          pack => pack.invoiceId !== invoice.id
        );
        if (other)
          throw fail(`This pack was sold on another invoice: ${other.serial}`);
        const due = await invoiceLots(tx, scope.tenantId, [invoice.id]);
        await requireRoom(
          tx,
          selection.packs,
          new Map(
            due.map(lot => {
              const back = input.damaged ? lot.damaged : lot.sellable;
              return [
                batchKey(lot.productId, lot.lotNumber),
                back.due - back.scanned,
              ];
            })
          ),
          "This is more than the return has of this batch. Save the return on the invoice first"
        );
        await takeOutOfCartons(tx, scope, selection, invoice.siteId);
        const event = await recordEvent(
          tx,
          scope,
          {
            kind: "return",
            siteId: invoice.siteId,
            invoiceId: invoice.id,
            damaged: input.damaged,
          },
          itemsOf(selection)
        );
        await changePacks(tx, selection.packs, {
          status: input.damaged ? "damaged" : "in_stock",
          siteId: invoice.siteId,
        });
        return { id: event.id, packs: selection.packs.length };
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.returned",
        {
          invoiceId: input.invoiceId,
          damaged: input.damaged,
          packs: saved.packs,
        },
        "Returned packs scanned"
      );
      return saved;
    }),

  /** Destroyed, expired, lost or otherwise gone for good. */
  remove: tenantRoleProcedure(managers)
    .input(z.object({ siteId: id, codes, reason: why }))
    .mutation(async ({ ctx, input }) => {
      const scope = resolveTenantScope(ctx.user!);
      const saved = await inCompanyLock(scope.tenantId, async tx => {
        await requireSite(tx, scope.tenantId, input.siteId);
        const selection = await selectCodes(tx, scope.tenantId, input.codes);
        noUnknown(selection);
        requirePacks(
          selection.packs,
          pack =>
            (pack.status === "in_stock" || pack.status === "damaged") &&
            pack.siteId === input.siteId
        );
        await takeOutOfCartons(tx, scope, selection, input.siteId);
        const event = await recordEvent(
          tx,
          scope,
          { kind: "removal", siteId: input.siteId, reason: input.reason },
          itemsOf(selection)
        );
        // Damaged returns never went back into the stock books.
        await moveStock(
          tx,
          scope,
          input.siteId,
          await lotsOf(
            tx,
            selection.packs.filter(pack => pack.status === "in_stock")
          ),
          "adjustment",
          -1,
          event.id,
          `Taken out of stock: ${input.reason}`
        );
        await changePacks(tx, selection.packs, {
          status: "removed",
          siteId: null,
          containerId: null,
        });
        return { id: event.id, packs: selection.packs.length };
      });
      await audit(
        scope,
        "trace_event",
        saved.id,
        "traceability.removed",
        { siteId: input.siteId, packs: saved.packs },
        input.reason
      );
      return saved;
    }),

  /** Batches where the stock books and the scanned packs disagree. */
  differences: tenantRoleProcedure(readers).query(async ({ ctx }) => {
    const { tenantId } = resolveTenantScope(ctx.user!);
    const db = await database();
    const coded = await db
      .select({
        siteId: tracePacks.siteId,
        productName: products.name,
        lotNumber: tracePacks.lotNumber,
        expiryDate: tracePacks.expiryDate,
        packs: sql<number>`SUM(${tracePacks.status} = 'in_stock')`.mapWith(
          Number
        ),
      })
      .from(tracePacks)
      .innerJoin(products, eq(products.id, tracePacks.productId))
      .where(
        and(
          eq(tracePacks.tenantId, tenantId),
          inArray(tracePacks.status, ["in_stock", "shipped", "removed"])
        )
      )
      .groupBy(
        tracePacks.siteId,
        products.name,
        tracePacks.lotNumber,
        tracePacks.expiryDate
      );
    const invoices = await db
      .select({ id: salesInvoices.id, siteId: salesInvoices.siteId })
      .from(salesInvoices)
      .where(
        and(
          eq(salesInvoices.tenantId, tenantId),
          eq(salesInvoices.status, "issued")
        )
      )
      .orderBy(desc(salesInvoices.invoiceNumber))
      .limit(500);
    // Sold but not scanned out yet is normal, so it is not a difference.
    const waiting = new Map<string, number>();
    for (const lot of await invoiceLots(
      db,
      tenantId,
      invoices.map(invoice => invoice.id)
    )) {
      const siteId = invoices.find(row => row.id === lot.invoiceId)!.siteId;
      const key = `${siteId}|${lot.productName}|${lot.lotNumber}`.toLowerCase();
      waiting.set(
        key,
        (waiting.get(key) ?? 0) +
          (lot.quantity - lot.shipped) -
          (lot.sellable.due - lot.sellable.scanned)
      );
    }
    const traced = new Set(
      coded.map(row => `${row.productName}|${row.lotNumber}`.toLowerCase())
    );
    const books = new Map(
      stockBalances(await ledgerOf(db, tenantId)).map(
        lot => [`${lot.siteId}${lotKey(lot)}`, lot] as const
      )
    );
    const packs = new Map<string, number>();
    for (const { siteId, packs: count, ...row } of coded) {
      if (!siteId) continue;
      const lot = { ...row, siteId, expiryDate: new Date(row.expiryDate) };
      const key = `${siteId}${lotKey(lot)}`;
      packs.set(key, count);
      if (!books.has(key)) books.set(key, { ...lot, quantity: 0 });
    }
    const sites = await db
      .select({ id: inventorySites.id, name: inventorySites.name })
      .from(inventorySites)
      .where(eq(inventorySites.tenantId, tenantId));
    return Array.from(books).flatMap(([key, lot]) => {
      const name = `${lot.productName}|${lot.lotNumber ?? ""}`.toLowerCase();
      if (!traced.has(name)) return [];
      const scanned = packs.get(key) ?? 0;
      const expected =
        lot.quantity +
        (waiting.get(`${lot.siteId}|${name}`.toLowerCase()) ?? 0);
      if (expected === scanned) return [];
      return [
        {
          siteName: sites.find(site => site.id === lot.siteId)?.name ?? "",
          productName: lot.productName,
          lotNumber: lot.lotNumber,
          expected,
          scanned,
        },
      ];
    });
  }),
});
