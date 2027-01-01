import type { Page } from "@playwright/test";
import superjson from "superjson";
import { expect } from "./auth.fixture";

/** Calls the API as the administrator, or as whoever the token belongs to. */
export function apiOf(page: Page, baseURL: string, admin: string) {
  const send = async (
    method: "post" | "get",
    procedure: string,
    json: unknown,
    token = admin
  ) => {
    const response = await page.request[method](
      `${baseURL}/api/trpc/${procedure}`,
      {
        headers: { authorization: `Bearer ${token}` },
        ...(method === "post"
          ? { data: superjson.serialize(json) }
          : { params: { input: superjson.stringify(json) } }),
      }
    );
    const body = await response.json();
    return {
      data: body.result?.data.json,
      error: body.error?.json.message as string | undefined,
    };
  };
  const must = async (
    method: "post" | "get",
    procedure: string,
    json: unknown,
    token?: string
  ) => {
    const { data, error } = await send(method, procedure, json, token);
    expect(error, procedure).toBeUndefined();
    return data;
  };
  return { send, must };
}
