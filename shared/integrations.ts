import type { Feature } from "./features";

/** What an integration key may do. Add a permission here and name it on a route in server/publicApi. */
export const apiScopes = {
  "crm.read": "Read customers",
  "crm.write": "Add and update customers",
  "products.read": "Read products and prices",
  "products.write": "Add and update products",
  "inventory.read": "Read stock and warehouses",
  "orders.read": "Read orders",
  "orders.write": "Add and cancel orders",
  "invoices.read": "Read invoices, returns and payments",
  "payments.write": "Record customer payments",
} as const;
export type ApiScope = keyof typeof apiScopes;
export const apiScopeKeys = Object.keys(apiScopes) as [ApiScope, ...ApiScope[]];

type EventDefinition = {
  label: string;
  /** The feature the record belongs to; null for customers, which every company has. */
  feature: Feature | null;
  /** The audit events that announce it. */
  audit: readonly string[];
};

/** What other systems can be told about. Messages are queued together with the audit event. */
const events = {
  "customer.created": {
    label: "Customer added",
    feature: null,
    audit: ["account.created", "account.imported"],
  },
  "customer.updated": {
    label: "Customer changed",
    feature: null,
    audit: ["account.updated"],
  },
  "product.created": {
    label: "Product added",
    feature: "sales",
    audit: ["product.created"],
  },
  "product.updated": {
    label: "Product price, tax or status changed",
    feature: "sales",
    audit: ["product.updated"],
  },
  "order.created": {
    label: "Order submitted",
    feature: "sales",
    audit: ["sales_order.submitted"],
  },
  "order.cancelled": {
    label: "Order cancelled",
    feature: "sales",
    audit: ["sales_order.cancelled"],
  },
  "invoice.issued": {
    label: "Invoice issued",
    feature: "sales",
    audit: ["sales_invoice.issued"],
  },
  "invoice.voided": {
    label: "Invoice voided",
    feature: "sales",
    audit: ["sales_invoice.voided"],
  },
  "payment.recorded": {
    label: "Payment, refund or reversal recorded",
    feature: "sales",
    audit: [
      "sales_payment.recorded",
      "sales_payment.refunded",
      "sales_payment.reversed",
    ],
  },
  "return.issued": {
    label: "Goods returned",
    feature: "sales",
    audit: ["sales_return.issued"],
  },
  "return.voided": {
    label: "Return cancelled",
    feature: "sales",
    audit: ["sales_return.voided"],
  },
} satisfies Record<string, EventDefinition>;

export type WebhookEvent = keyof typeof events;
export const webhookEvents: Record<WebhookEvent, EventDefinition> = events;
export const webhookEventKeys = Object.keys(events) as [
  WebhookEvent,
  ...WebhookEvent[],
];
export const isWebhookEvent = (value: string): value is WebhookEvent =>
  Object.hasOwn(events, value);
