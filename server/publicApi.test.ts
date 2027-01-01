import { createHmac } from "crypto";
import { readdirSync, readFileSync } from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiScopeKeys, webhookEvents } from "../shared/integrations";
import { openApiDocument } from "./publicApi/openapi";
import { apiRoutes, requestIdFor } from "./publicApi/routes";
import { signedHeaders, webhookSecret } from "./services/webhooks";

afterEach(() => vi.unstubAllEnvs());

describe("the API for other systems", () => {
  it("uses every permission, and asks for one on everything but the company", () => {
    const used = new Set(apiRoutes.map(route => route.scope));
    expect(apiScopeKeys.filter(scope => !used.has(scope))).toEqual([]);
    expect(
      apiRoutes.filter(route => !route.scope).map(route => route.path)
    ).toEqual(["/company"]);
  });

  it("needs a write permission for every change", () => {
    for (const { method, scope } of apiRoutes)
      expect(scope?.endsWith(".write") ?? false).toBe(method !== "get");
  });

  it("describes every route", () => {
    const { paths } = openApiDocument() as {
      paths: Record<string, Record<string, any>>;
    };
    for (const route of apiRoutes)
      expect(
        paths[route.path.replace(":id", "{id}")][route.method].responses[
          route.status
        ]
      ).toBeDefined();
    const fields =
      paths["/orders"].post.requestBody.content["application/json"].schema;
    expect(fields.required).toEqual(["reference", "lines"]);
    expect(
      paths["/orders"].get.parameters.find(
        (item: { name: string }) => item.name === "limit"
      ).schema.type
    ).toBe("integer");
  });

  it("turns the same reference into the same request id, for one company and kind", () => {
    const id = requestIdFor("a", "order", "SHOP-1");
    expect(id).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/
    );
    expect(requestIdFor("a", "order", "SHOP-1")).toBe(id);
    expect(requestIdFor("b", "order", "SHOP-1")).not.toBe(id);
    expect(requestIdFor("a", "payment", "SHOP-1")).not.toBe(id);
  });
});

describe("messages to other systems", () => {
  it("announces only audit events that the code really writes", () => {
    const code = readdirSync("server/routers")
      .map(file => readFileSync(`server/routers/${file}`, "utf8"))
      .join();
    for (const { audit } of Object.values(webhookEvents))
      for (const type of audit) expect(code).toContain(`"${type}"`);
  });

  it("signs with a secret of each address, as standardwebhooks.com describes", () => {
    vi.stubEnv("WEBHOOK_SIGNING_KEY", "k".repeat(32));
    expect(webhookSecret("one")).not.toBe(webhookSecret("two"));
    const headers = signedHeaders(
      "one",
      "m1",
      "{}",
      new Date(1_800_000_000_000)
    );
    const key = Buffer.from(webhookSecret("one").split("_")[1], "base64");
    expect(headers["webhook-signature"]).toBe(
      `v1,${createHmac("sha256", key).update("m1.1800000000.{}").digest("base64")}`
    );
  });
});
