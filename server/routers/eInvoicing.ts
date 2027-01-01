import { randomBytes, randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { z } from "zod";
import {
  accounts,
  accountTaxDetails,
  eInvoiceDocuments,
  eInvoiceEnvironments,
  eInvoiceSettings,
  products,
  productTaxCodes,
  salesInvoices,
  salesOrderLines,
  salesReturnLines,
  salesReturns,
} from "../../drizzle/schema";
import {
  itemTypes,
  taxSubtypeCodes,
  taxSubtypes,
  unitTypeCodes,
  type TaxSubtype,
} from "../../shared/eInvoicing";
import { appendAuditEvent, getDb } from "../db";
import { resolveTenantScope, type TenantScope } from "../security/access";
import { encryptSecret } from "../security/secrets";
import { inCompanyLock } from "../services/companyLock";
import {
  cancelDocument,
  checkCredentials,
  EtaError,
  publicLink,
} from "../services/eInvoicing/client";
import { buildDocument } from "../services/eInvoicing/document";
import {
  dueNow,
  etaAccount,
  hasLiveDocument,
  processDocument,
} from "../services/eInvoicing/process";
import { signerKeyHash } from "../services/eInvoicing/signer";
import { router, tenantRoleProcedure } from "../_core/trpc";

const admins = ["admin"] as const;
const managers = ["admin", "manager"] as const;
const readers = ["admin", "manager", "exec"] as const;
const id = z.string().uuid();
const words = (max: number) => z.string().trim().min(1).max(max);
const registrationNumber = z
  .string()
  .regex(/^\d{9}$/, "The tax registration number has 9 digits");
const address = {
  governorate: words(100),
  city: words(100),
  street: words(200),
  buildingNumber: words(100),
};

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
  entityType: string,
  entityId: string,
  eventType: string,
  newValue: unknown,
  reason: string,
  operation: "create" | "status_change" = "status_change"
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

/** Problems at the tax authority are shown to the person instead of a general error. */
async function atTaxAuthority(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    if (error instanceof EtaError) throw fail(error.message);
    throw error;
  }
}

async function savedSettings(tenantId: string) {
  const [settings] = await (
    await database()
  )
    .select()
    .from(eInvoiceSettings)
    .where(eq(eInvoiceSettings.tenantId, tenantId));
  return settings;
}
async function requireSettings(tenantId: string) {
  const settings = await savedSettings(tenantId);
  if (!settings) throw fail("Save the company's tax details first");
  return settings;
}

const documentColumns = {
  id: eInvoiceDocuments.id,
  invoiceId: eInvoiceDocuments.invoiceId,
  returnId: eInvoiceDocuments.returnId,
  environment: eInvoiceDocuments.environment,
  status: eInvoiceDocuments.status,
  uuid: eInvoiceDocuments.uuid,
  longId: eInvoiceDocuments.longId,
  problem: eInvoiceDocuments.problem,
  cancelRequestedAt: eInvoiceDocuments.cancelRequestedAt,
  submittedAt: eInvoiceDocuments.submittedAt,
  createdAt: eInvoiceDocuments.createdAt,
};
type Shown = {
  environment: (typeof eInvoiceEnvironments)[number];
  uuid: string | null;
  longId: string | null;
};
const withLink = <T extends Shown>({ longId, ...row }: T) => ({
  ...row,
  link:
    row.uuid && longId ? publicLink(row.environment, row.uuid, longId) : null,
});

async function ownDocument(tenantId: string, documentId: string) {
  const [row] = await (
    await database()
  )
    .select()
    .from(eInvoiceDocuments)
    .where(
      and(
        eq(eInvoiceDocuments.tenantId, tenantId),
        eq(eInvoiceDocuments.id, documentId)
      )
    );
  if (!row) throw fail("Document not found", "NOT_FOUND");
  return row;
}

export const eInvoicingRouter = router({
  settings: router({
    get: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const settings = await savedSettings(scope.tenantId);
      if (!settings) return null;
      const {
        clientSecretEncrypted: _secret,
        signerKeyHash: signerKey,
        updatedBy: _updatedBy,
        ...shown
      } = settings;
      return { ...shown, hasSignerKey: Boolean(signerKey) };
    }),
    save: tenantRoleProcedure(admins)
      .input(
        z.object({
          environment: z.enum(eInvoiceEnvironments),
          registrationNumber,
          legalName: words(200),
          activityCode: z
            .string()
            .regex(/^\d{4}$/, "The activity code has 4 digits"),
          branchCode: words(50),
          ...address,
          clientId: words(128),
          /** Left out when it stays as it is, because the saved one is never shown. */
          clientSecret: words(256).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        if (!process.env.SECRETS_KEY)
          throw fail(
            "SECRETS_KEY is not set on the server, so the client secret cannot be stored safely"
          );
        const { clientSecret, ...details } = input;
        await inCompanyLock(scope.tenantId, async tx => {
          const [before] = await tx
            .select()
            .from(eInvoiceSettings)
            .where(eq(eInvoiceSettings.tenantId, scope.tenantId));
          const identityChanged =
            before &&
            (before.environment !== details.environment ||
              before.registrationNumber !== details.registrationNumber);
          if (
            !before ||
            identityChanged ||
            before.clientId !== details.clientId
          )
            if (!clientSecret) throw fail("Enter the client secret");
          if (identityChanged) {
            const [moving] = await tx
              .select({ id: eInvoiceDocuments.id })
              .from(eInvoiceDocuments)
              .where(
                and(
                  eq(eInvoiceDocuments.tenantId, scope.tenantId),
                  eq(eInvoiceDocuments.environment, before.environment),
                  inArray(eInvoiceDocuments.status, [
                    "awaiting_signature",
                    "signed",
                    "submitted",
                  ])
                )
              )
              .limit(1);
            if (moving)
              throw fail(
                "Some documents are still on their way to the tax authority. Wait for them or withdraw them first."
              );
          }
          const row = {
            ...details,
            ...(clientSecret && {
              clientSecretEncrypted: encryptSecret(
                clientSecret,
                scope.tenantId
              ),
            }),
            updatedBy: scope.userId,
          };
          if (before)
            await tx
              .update(eInvoiceSettings)
              .set(row)
              .where(eq(eInvoiceSettings.tenantId, scope.tenantId));
          else
            await tx.insert(eInvoiceSettings).values({
              ...row,
              tenantId: scope.tenantId,
              clientSecretEncrypted: row.clientSecretEncrypted!,
            });
        });
        await audit(
          scope,
          "e_invoice_settings",
          scope.tenantId,
          "e_invoice.settings_saved",
          { ...details, clientSecretChanged: Boolean(clientSecret) },
          "Tax authority settings saved"
        );
        return { success: true } as const;
      }),
    checkConnection: tenantRoleProcedure(admins).mutation(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const settings = await requireSettings(scope.tenantId);
      await atTaxAuthority(() => checkCredentials(etaAccount(settings)));
      return { success: true } as const;
    }),
    issueSignerKey: tenantRoleProcedure(admins).mutation(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      await requireSettings(scope.tenantId);
      const key = `pfsign_${randomBytes(32).toString("base64url")}`;
      await (
        await database()
      )
        .update(eInvoiceSettings)
        .set({ signerKeyHash: signerKeyHash(key), signerSeenAt: null })
        .where(eq(eInvoiceSettings.tenantId, scope.tenantId));
      await audit(
        scope,
        "e_invoice_settings",
        scope.tenantId,
        "e_invoice.signer_key_issued",
        {},
        "New key for the signing program; the previous key stopped working"
      );
      return { key };
    }),
  }),

  customers: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      return (await database())
        .select({
          accountId: accounts.id,
          name: accounts.name,
          details: accountTaxDetails,
        })
        .from(accounts)
        .leftJoin(
          accountTaxDetails,
          eq(accountTaxDetails.accountId, accounts.id)
        )
        .where(
          and(
            eq(accounts.tenantId, scope.tenantId),
            eq(accounts.status, "active")
          )
        )
        .orderBy(accounts.name)
        .limit(5000);
    }),
    save: tenantRoleProcedure(managers)
      .input(
        z
          .object({
            accountId: id,
            receiverType: z.enum(["B", "P", "F"]),
            registrationId: z.string().trim().max(30),
            legalName: words(200),
            country: z.string().regex(/^[A-Z]{2}$/),
            ...address,
          })
          .superRefine((input, issue) => {
            const refuse = (message: string) =>
              issue.addIssue({ code: "custom", message });
            const { receiverType: type, registrationId: number } = input;
            if (type === "B" && !/^\d{9}$/.test(number))
              refuse("The tax registration number has 9 digits");
            if (type === "P" && number && !/^\d{14}$/.test(number))
              refuse("The national ID has 14 digits");
            if (type === "F" && !number)
              refuse("Enter the passport or foreign tax number");
            if (type !== "F" && input.country !== "EG")
              refuse("A company or person in Egypt has the country EG");
          })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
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
        const { accountId, ...rest } = input;
        const details = {
          ...rest,
          registrationId: input.registrationId || null,
          updatedBy: scope.userId,
        };
        await db
          .insert(accountTaxDetails)
          .values({ accountId, tenantId: scope.tenantId, ...details })
          .onDuplicateKeyUpdate({ set: details });
        await audit(
          scope,
          "account",
          accountId,
          "account.tax_details_saved",
          // The audit log cannot be corrected, so it does not repeat a person's ID number.
          {
            ...rest,
            registrationId:
              input.receiverType === "B" ? input.registrationId : "(hidden)",
          },
          "Customer tax details saved"
        );
        return { success: true } as const;
      }),
  }),

  products: router({
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      return (await database())
        .select({
          productId: products.id,
          code: products.code,
          name: products.name,
          taxRate: products.taxRate,
          status: products.status,
          tax: productTaxCodes,
        })
        .from(products)
        .leftJoin(productTaxCodes, eq(productTaxCodes.productId, products.id))
        .where(eq(products.tenantId, scope.tenantId))
        .orderBy(products.name)
        .limit(2000);
    }),
    save: tenantRoleProcedure(managers)
      .input(
        z.object({
          productId: id,
          itemType: z.enum(itemTypes),
          itemCode: words(100),
          unitType: z.enum(unitTypeCodes),
          taxSubtype: z.enum(taxSubtypeCodes),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const db = await database();
        const [product] = await db
          .select({ taxRate: products.taxRate })
          .from(products)
          .where(
            and(
              eq(products.tenantId, scope.tenantId),
              eq(products.id, input.productId)
            )
          );
        if (!product) throw fail("Product not found", "NOT_FOUND");
        if (input.itemType === "GS1" && !/^\d{8,14}$/.test(input.itemCode))
          throw fail("A GS1 code has 8 to 14 digits");
        if (input.itemType === "EGS" && !/^EG-\d{9}-\S+$/.test(input.itemCode))
          throw fail(
            "An EGS code looks like EG-123456789-CODE, with the tax registration number in the middle"
          );
        if (taxSubtypes[input.taxSubtype].taxed !== Number(product.taxRate) > 0)
          throw fail(
            "The tax category does not fit the product's tax rate. An exempt product has a rate of 0."
          );
        const { productId, ...rest } = input;
        const details = { ...rest, updatedBy: scope.userId };
        await db
          .insert(productTaxCodes)
          .values({ productId, tenantId: scope.tenantId, ...details })
          .onDuplicateKeyUpdate({ set: details });
        await audit(
          scope,
          "product",
          productId,
          "product.tax_code_saved",
          rest,
          "Product tax code saved"
        );
        return { success: true } as const;
      }),
  }),

  documents: router({
    /** The latest invoices and credit notes, what each still needs, and where it stands. */
    list: tenantRoleProcedure(readers).query(async ({ ctx }) => {
      const scope = resolveTenantScope(ctx.user!);
      const db = await database();
      const environment =
        (await savedSettings(scope.tenantId))?.environment ?? "preprod";
      const invoices = await db
        .select({
          invoiceId: salesInvoices.id,
          orderId: salesInvoices.orderId,
          number: salesInvoices.invoiceNumber,
          status: salesInvoices.status,
          total: salesInvoices.total,
          currency: salesInvoices.currency,
          createdAt: salesInvoices.createdAt,
          accountId: salesInvoices.accountId,
          accountName: accounts.name,
          hasTaxDetails: accountTaxDetails.accountId,
        })
        .from(salesInvoices)
        .innerJoin(accounts, eq(accounts.id, salesInvoices.accountId))
        .leftJoin(
          accountTaxDetails,
          eq(accountTaxDetails.accountId, salesInvoices.accountId)
        )
        .where(eq(salesInvoices.tenantId, scope.tenantId))
        .orderBy(desc(salesInvoices.invoiceNumber))
        .limit(300);
      if (!invoices.length) return [];
      const invoiceIds = invoices.map(row => row.invoiceId);
      const [lines, returns, documents] = await Promise.all([
        db
          .selectDistinct({
            orderId: salesOrderLines.orderId,
            productName: salesOrderLines.productName,
          })
          .from(salesOrderLines)
          .leftJoin(
            productTaxCodes,
            eq(productTaxCodes.productId, salesOrderLines.productId)
          )
          .where(
            and(
              eq(salesOrderLines.tenantId, scope.tenantId),
              inArray(
                salesOrderLines.orderId,
                invoices.map(row => row.orderId)
              ),
              isNull(productTaxCodes.productId)
            )
          ),
        db
          .select({
            returnId: salesReturns.id,
            invoiceId: salesReturns.invoiceId,
            number: salesReturns.returnNumber,
            status: salesReturns.status,
            total: salesReturns.total,
            createdAt: salesReturns.createdAt,
          })
          .from(salesReturns)
          .where(
            and(
              eq(salesReturns.tenantId, scope.tenantId),
              inArray(salesReturns.invoiceId, invoiceIds)
            )
          )
          .orderBy(desc(salesReturns.returnNumber)),
        db
          .select(documentColumns)
          .from(eInvoiceDocuments)
          .where(
            and(
              eq(eInvoiceDocuments.tenantId, scope.tenantId),
              eq(eInvoiceDocuments.environment, environment),
              inArray(eInvoiceDocuments.invoiceId, invoiceIds)
            )
          )
          .orderBy(desc(eInvoiceDocuments.createdAt)),
      ]);
      // A withdrawn document never left the company, so it is the same as none.
      const latest = (invoiceId: string, returnId: string | null) => {
        const row = documents.find(
          item =>
            item.invoiceId === invoiceId &&
            item.returnId === returnId &&
            item.status !== "withdrawn"
        );
        return row ? withLink(row) : null;
      };
      return invoices
        .flatMap(({ orderId, hasTaxDetails, ...invoice }) => {
          const missing = {
            customer: !hasTaxDetails,
            products: lines
              .filter(line => line.orderId === orderId)
              .map(line => line.productName),
          };
          const own = latest(invoice.invoiceId, null);
          return [
            {
              ...invoice,
              returnId: null as string | null,
              missing,
              waitsForInvoice: false,
              document: own,
            },
            ...returns
              .filter(row => row.invoiceId === invoice.invoiceId)
              .map(row => ({
                ...invoice,
                ...row,
                missing,
                waitsForInvoice: own?.status !== "valid",
                document: latest(invoice.invoiceId, row.returnId),
              })),
          ];
        })
        .filter(row => row.status === "issued" || row.document);
    }),
    /** What the printed invoice shows about its electronic copy. */
    forInvoice: tenantRoleProcedure(readers)
      .input(z.object({ invoiceId: id }))
      .query(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const rows = await (
          await database()
        )
          .select(documentColumns)
          .from(eInvoiceDocuments)
          .where(
            and(
              eq(eInvoiceDocuments.tenantId, scope.tenantId),
              eq(eInvoiceDocuments.invoiceId, input.invoiceId),
              eq(eInvoiceDocuments.environment, "production"),
              eq(eInvoiceDocuments.status, "valid")
            )
          );
        return rows.map(withLink);
      }),
    prepare: tenantRoleProcedure(managers)
      .input(
        z.object({
          invoiceId: id,
          returnId: id.optional(),
          exchangeRate: z
            .number()
            .positive()
            .max(100_000)
            .multipleOf(0.00001)
            .optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const settings = await requireSettings(scope.tenantId);
        const documentId = randomUUID();
        const internalId = await inCompanyLock(scope.tenantId, async tx => {
          const [invoice] = await tx
            .select()
            .from(salesInvoices)
            .where(
              and(
                eq(salesInvoices.tenantId, scope.tenantId),
                eq(salesInvoices.id, input.invoiceId)
              )
            );
          if (!invoice) throw fail("Invoice not found", "NOT_FOUND");
          if (invoice.status !== "issued") throw fail("The invoice is voided");
          const [receiver] = await tx
            .select()
            .from(accountTaxDetails)
            .where(eq(accountTaxDetails.accountId, invoice.accountId));
          if (!receiver) throw fail("Enter the customer's tax details first");
          if (receiver.registrationId === settings.registrationNumber)
            throw fail(
              "The customer has the same tax registration number as your company"
            );
          const sold = await tx
            .select({
              line: salesOrderLines,
              productCode: products.code,
              tax: productTaxCodes,
            })
            .from(salesOrderLines)
            .innerJoin(products, eq(products.id, salesOrderLines.productId))
            .leftJoin(
              productTaxCodes,
              eq(productTaxCodes.productId, salesOrderLines.productId)
            )
            .where(eq(salesOrderLines.orderId, invoice.orderId));
          let exchangeRate = input.exchangeRate;
          let references: string[] | undefined;
          let issuedAt = invoice.createdAt;
          let number = String(invoice.invoiceNumber);
          /** Units of each order line on this document. */
          let quantities = new Map(
            sold.map(({ line }) => [line.id, line.quantity])
          );
          if (input.returnId) {
            const [row] = await tx
              .select()
              .from(salesReturns)
              .where(
                and(
                  eq(salesReturns.tenantId, scope.tenantId),
                  eq(salesReturns.invoiceId, invoice.id),
                  eq(salesReturns.id, input.returnId)
                )
              );
            if (row?.status !== "issued") throw fail("Return not found");
            const [original] = await tx
              .select()
              .from(eInvoiceDocuments)
              .where(
                and(
                  eq(eInvoiceDocuments.tenantId, scope.tenantId),
                  eq(eInvoiceDocuments.environment, settings.environment),
                  eq(eInvoiceDocuments.invoiceId, invoice.id),
                  isNull(eInvoiceDocuments.returnId),
                  eq(eInvoiceDocuments.status, "valid")
                )
              );
            if (!original?.uuid)
              throw fail(
                "The tax authority must accept the invoice before its credit note"
              );
            references = [original.uuid];
            // The credit note keeps the exchange rate of the invoice it corrects.
            exchangeRate = JSON.parse(original.document).invoiceLines[0]
              .unitValue.currencyExchangeRate;
            issuedAt = row.createdAt;
            number = `CN-${row.returnNumber}`;
            const returned = await tx
              .select()
              .from(salesReturnLines)
              .where(eq(salesReturnLines.returnId, row.id));
            quantities = new Map();
            // Free units carry no value, so they are not on the tax document.
            for (const line of returned.filter(line => line.quantity > 0))
              quantities.set(
                line.orderLineId,
                (quantities.get(line.orderLineId) ?? 0) + line.quantity
              );
          }
          if (
            await hasLiveDocument(
              tx,
              scope.tenantId,
              input.returnId
                ? { returnId: input.returnId }
                : { invoiceId: invoice.id }
            )
          )
            throw fail(
              "This document is already at the tax authority or on its way",
              "CONFLICT"
            );
          const lines = sold
            .filter(({ line }) => quantities.has(line.id))
            .map(({ line, productCode, tax }) => {
              if (!tax)
                throw fail(
                  "Enter the tax codes of the invoice's products first"
                );
              const taxSubtype = tax.taxSubtype as TaxSubtype;
              if (taxSubtypes[taxSubtype].taxed !== Number(line.taxRate) > 0)
                throw fail(
                  "A product's tax category does not fit the tax rate on this invoice"
                );
              return {
                ...line,
                ...tax,
                productCode,
                taxSubtype,
                quantity: quantities.get(line.id)!,
              };
            });
          if (!lines.length)
            throw fail("This return has only free units, so it needs no credit note");
          let document;
          try {
            document = buildDocument({
              type: input.returnId ? "C" : "I",
              internalId: number,
              issuedAt,
              issuer: settings,
              receiver,
              currency: invoice.currency,
              exchangeRate,
              lines,
              references,
            });
          } catch (error) {
            throw fail((error as Error).message);
          }
          await tx.insert(eInvoiceDocuments).values({
            id: documentId,
            tenantId: scope.tenantId,
            environment: settings.environment,
            invoiceId: invoice.id,
            returnId: input.returnId ?? null,
            internalId: number,
            document: JSON.stringify(document),
            createdBy: scope.userId,
          });
          return number;
        });
        await audit(
          scope,
          "e_invoice",
          documentId,
          "e_invoice.prepared",
          { ...input, internalId, environment: settings.environment },
          "Prepared for the tax authority",
          "create"
        );
        return { id: documentId };
      }),
    withdraw: tenantRoleProcedure(managers)
      .input(z.object({ id }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const [result] = await (
          await database()
        )
          .update(eInvoiceDocuments)
          .set({ status: "withdrawn" })
          .where(
            and(
              eq(eInvoiceDocuments.tenantId, scope.tenantId),
              eq(eInvoiceDocuments.id, input.id),
              eq(eInvoiceDocuments.status, "awaiting_signature")
            )
          );
        if (!result.affectedRows)
          throw fail(
            "Only a document waiting for its signature can be withdrawn"
          );
        await audit(
          scope,
          "e_invoice",
          input.id,
          "e_invoice.withdrawn",
          { status: "withdrawn" },
          "Withdrawn before it was signed"
        );
        return { success: true } as const;
      }),
    refresh: tenantRoleProcedure(managers)
      .input(z.object({ id }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        await (
          await database()
        )
          .update(eInvoiceDocuments)
          .set({ nextCheckAt: dueNow() })
          .where(
            and(
              eq(eInvoiceDocuments.tenantId, scope.tenantId),
              eq(eInvoiceDocuments.id, input.id),
              or(
                inArray(eInvoiceDocuments.status, ["submitted", "valid"]),
                and(
                  eq(eInvoiceDocuments.status, "signed"),
                  isNotNull(eInvoiceDocuments.problem)
                )
              )
            )
          );
        await ownDocument(scope.tenantId, input.id);
        await processDocument(input.id);
        const { status, problem } = await ownDocument(scope.tenantId, input.id);
        return { status, problem };
      }),
    cancel: tenantRoleProcedure(admins)
      .input(z.object({ id, reason: z.string().trim().min(5).max(500) }))
      .mutation(async ({ ctx, input }) => {
        const scope = resolveTenantScope(ctx.user!);
        const settings = await requireSettings(scope.tenantId);
        const row = await ownDocument(scope.tenantId, input.id);
        if (
          row.status !== "valid" ||
          !row.uuid ||
          row.environment !== settings.environment
        )
          throw fail(
            "Only a document the tax authority accepted can be cancelled"
          );
        await atTaxAuthority(() =>
          cancelDocument(etaAccount(settings), row.uuid!, input.reason)
        );
        await (
          await database()
        )
          .update(eInvoiceDocuments)
          .set({ cancelRequestedAt: new Date(), nextCheckAt: dueNow() })
          .where(eq(eInvoiceDocuments.id, row.id));
        await audit(
          scope,
          "e_invoice",
          row.id,
          "e_invoice.cancel_requested",
          { uuid: row.uuid },
          input.reason
        );
        await processDocument(row.id);
        return { status: (await ownDocument(scope.tenantId, row.id)).status };
      }),
  }),
});
