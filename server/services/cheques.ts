import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  chequeEvents,
  cheques,
  salesPayments,
  supplierPayments,
} from "../../drizzle/schema";
import type { TenantScope } from "../security/access";
import { businessDay } from "./businessDay";
import type { Transaction } from "./companyLock";
import { fromCents, toCents } from "./sales";

/** What is written on the cheque; its number is the payment's reference. */
export const chequeDetails = z
  .object({
    dueDate: z.string().date(),
    bankName: z.string().trim().max(160).optional(),
  })
  .optional();

const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

export async function addCheque(
  tx: Transaction,
  scope: TenantScope,
  cheque: Pick<
    typeof cheques.$inferInsert,
    | "direction"
    | "number"
    | "amount"
    | "currency"
    | "salesPaymentId"
    | "supplierPaymentId"
  >,
  details: z.infer<typeof chequeDetails>
) {
  await tx.insert(cheques).values({
    ...cheque,
    tenantId: scope.tenantId,
    dueDate: details?.dueDate ?? businessDay(),
    bankName: details?.bankName || null,
    createdBy: scope.userId,
  });
}

type ChequeEnd = {
  status: "returned" | "cancelled";
  note?: string;
  occurredOn?: string;
};

/** Ends the cheque of a payment that is being reversed; a cleared cheque stops it. */
async function endCheque(
  tx: Transaction,
  scope: TenantScope,
  payment: { salesPaymentId: string } | { supplierPaymentId: string },
  end: ChequeEnd
) {
  const [cheque] = await tx
    .select()
    .from(cheques)
    .where(
      and(
        eq(cheques.tenantId, scope.tenantId),
        "salesPaymentId" in payment
          ? eq(cheques.salesPaymentId, payment.salesPaymentId)
          : eq(cheques.supplierPaymentId, payment.supplierPaymentId)
      )
    )
    .limit(1);
  if (!cheque) return;
  if (cheque.status === "cleared")
    throw fail(
      "The bank already cleared this cheque. Undo the clearing first."
    );
  await tx
    .update(cheques)
    .set({ status: end.status })
    .where(eq(cheques.id, cheque.id));
  await tx.insert(chequeEvents).values({
    tenantId: scope.tenantId,
    chequeId: cheque.id,
    event: end.status,
    note: end.note?.slice(0, 500) ?? null,
    occurredOn: end.occurredOn ?? businessDay(),
    createdBy: scope.userId,
  });
}

/** Adds the opposite of a customer payment and ends its cheque, so the debt comes back. */
export async function reverseSalesPayment(
  tx: Transaction,
  scope: TenantScope,
  payment: typeof salesPayments.$inferSelect,
  end: ChequeEnd
) {
  if (payment.method === "cheque")
    await endCheque(tx, scope, { salesPaymentId: payment.id }, end);
  const id = randomUUID();
  await tx.insert(salesPayments).values({
    id,
    tenantId: scope.tenantId,
    invoiceId: payment.invoiceId,
    amount: fromCents(-toCents(payment.amount)),
    method: payment.method,
    moneyAccountId: payment.moneyAccountId,
    reference: payment.reference,
    reversesPaymentId: payment.id,
    createdBy: scope.userId,
  });
  return id;
}

export async function reverseSupplierPayment(
  tx: Transaction,
  scope: TenantScope,
  payment: typeof supplierPayments.$inferSelect,
  end: ChequeEnd
) {
  if (payment.method === "cheque")
    await endCheque(tx, scope, { supplierPaymentId: payment.id }, end);
  const id = randomUUID();
  await tx.insert(supplierPayments).values({
    id,
    tenantId: scope.tenantId,
    supplierId: payment.supplierId,
    invoiceId: payment.invoiceId,
    amount: fromCents(-toCents(payment.amount)),
    currency: payment.currency,
    method: payment.method,
    moneyAccountId: payment.moneyAccountId,
    reference: payment.reference,
    paidOn: end.occurredOn ?? businessDay(),
    reversesPaymentId: payment.id,
    createdBy: scope.userId,
  });
  return id;
}
