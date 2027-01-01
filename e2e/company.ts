import type { APIRequestContext } from "@playwright/test";
import { accessToken } from "./auth.fixture";

type Identity = Parameters<typeof accessToken>[2];
type Reply = { data: any; error?: string; code?: string };

/** Calls the API as one person. Procedures that only read are called with GET. */
export function apiAs(
  request: APIRequestContext,
  baseURL: string,
  token: string | null
) {
  const headers: Record<string, string> = token
    ? { authorization: `Bearer ${token}` }
    : {};
  const read = async (response: {
    json: () => Promise<any>;
  }): Promise<Reply> => {
    const body = await response.json();
    return {
      data: body.result?.data.json,
      error: body.error?.json.message,
      code: body.error?.json.data.code,
    };
  };
  return {
    get: async (procedure: string, json?: object) =>
      read(
        await request.get(
          `${baseURL}/api/trpc/${procedure}${json ? `?input=${encodeURIComponent(JSON.stringify({ json }))}` : ""}`,
          { headers }
        )
      ),
    /** `dates` names the fields the server expects as dates instead of text. */
    post: async (procedure: string, json: object, dates: string[] = []) =>
      read(
        await request.post(`${baseURL}/api/trpc/${procedure}`, {
          headers,
          data: {
            json,
            meta: {
              values: Object.fromEntries(dates.map(key => [key, ["Date"]])),
            },
          },
        })
      ),
  };
}

export const adminOf = async (
  request: APIRequestContext,
  baseURL: string,
  identity: Identity
) => apiAs(request, baseURL, await accessToken(request, baseURL, identity));

export type Api = ReturnType<typeof apiAs>;

/** Creates an employee and signs in as them. */
export async function signInAs(
  request: APIRequestContext,
  baseURL: string,
  identity: Identity,
  admin: Api,
  role: string
) {
  const email = `${role}@e2e.local`;
  const password = "first-password-123";
  await admin.post("directory.create", { name: role, email, password, role });
  const token = await accessToken(request, baseURL, {
    tenantSlug: identity.tenantSlug,
    email,
    password,
  });
  return apiAs(request, baseURL, token);
}

/** Orders goods from a supplier, receives them, and returns the order. */
export async function buy(
  admin: Api,
  siteId: string,
  goods: {
    productName: string;
    quantity: number;
    unitCost: number;
    supplierName: string;
  }
): Promise<string> {
  const { productName, quantity, unitCost, supplierName } = goods;
  const request = await admin.post("expansion.procurement.submit", {
    productName,
    requestedQuantity: quantity,
  });
  await admin.post("expansion.procurement.review", {
    id: request.data.id,
    status: "approved",
    note: "Approved",
  });
  const order = await admin.post("expansion.procurement.createOrder", {
    requestId: request.data.id,
    supplierName,
    orderedQuantity: quantity,
    unitCost,
  });
  await admin.post("expansion.procurement.receive", {
    orderId: order.data.id,
    siteId,
    quantity,
    lotNumber: "LOT-1",
    expiryDate: "2035-01-31",
  });
  return order.data.id;
}

/** Sells one product and returns the invoice. */
export async function sell(
  admin: Api,
  siteId: string,
  sale: { accountId: string; productId: string; quantity: number }
): Promise<string> {
  const order = await admin.post("sales.orders.create", {
    requestId: crypto.randomUUID(),
    accountId: sale.accountId,
    lines: [{ productId: sale.productId, quantity: sale.quantity }],
  });
  const invoice = await admin.post("sales.invoices.issue", {
    orderId: order.data.id,
    siteId,
    dueDate: "2035-01-01",
  });
  return invoice.data.id;
}
