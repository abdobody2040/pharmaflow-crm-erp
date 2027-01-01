import { z } from "zod";
import { apiScopes, webhookEvents } from "../../shared/integrations";
import { apiRoutes } from "./routes";

const schema = (shape: z.ZodType, io: "input" | "output") => {
  const { $schema: _version, ...rest } = z.toJSONSchema(shape, { io });
  return rest;
};
const json = (shape: z.ZodType, io: "input" | "output") => ({
  content: { "application/json": { schema: schema(shape, io) } },
});

const problem = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
const problems = {
  "400": "The request is not right, or PharmaFlow's rules refuse it",
  "401": "No working key",
  "403":
    "The key lacks the permission, or the company does not have the feature",
  "404": "Not found",
  "409": "Already used by another record",
  "429": "Too many requests; wait as long as Retry-After says",
};

const introduction = `Connects another system to one company's PharmaFlow.

Send the key in every request: \`Authorization: Bearer pf_v1_…\`. Keys are issued on the Integrations screen, each with its own permissions.

**Reading what changed:** lists answer \`{ data, nextCursor, asOf }\`. Read pages with \`cursor\` until \`nextCursor\` is empty, keep \`asOf\` of the first page, and send it as \`changedSince\` next time.

**Limit:** 300 requests a minute for each key.

**Webhooks:** PharmaFlow can also send a message when something changes. The body is \`{ id, type, createdAt, apiKeyId, data }\`, where \`data\` is the record as this API shows it, and \`apiKeyId\` names the key that made the change, if a key did. Messages follow standardwebhooks.com: check \`webhook-signature\` with the address's secret. Answer with a 2xx code within 5 seconds. Otherwise the message is sent again, 8 times over about two days. A message can arrive twice or out of order, so use \`webhook-id\` to skip repeats.`;

let built: object | undefined;

/** Built from the same shapes that check the requests, so it cannot fall behind them. */
export function openApiDocument() {
  built ??= {
    openapi: "3.1.0",
    info: { title: "PharmaFlow API", version: "1", description: introduction },
    servers: [{ url: "/api/v1" }],
    security: [{ key: [] }],
    components: {
      securitySchemes: { key: { type: "http", scheme: "bearer" } },
    },
    "x-webhook-events": Object.fromEntries(
      Object.entries(webhookEvents).map(([type, { label }]) => [type, label])
    ),
    paths: apiRoutes.reduce<Record<string, Record<string, object>>>(
      (paths, route) => {
        const path = route.path.replace(":id", "{id}");
        const query = route.query
          ? (schema(route.query, "input") as {
              properties: Record<string, { description?: string }>;
            })
          : { properties: {} };
        (paths[path] ??= {})[route.method] = {
          summary: route.summary,
          "x-permission": route.scope,
          description: route.scope
            ? `Needs the permission \`${route.scope}\`: ${apiScopes[route.scope]}.`
            : "Any key may read this.",
          parameters: [
            ...(path.includes("{id}")
              ? [
                  {
                    name: "id",
                    in: "path",
                    required: true,
                    schema: { type: "string", format: "uuid" },
                  },
                ]
              : []),
            ...Object.entries(query.properties).map(
              ([name, { description, ...rest }]) => ({
                name,
                in: "query",
                description,
                schema: rest,
              })
            ),
          ],
          ...(route.body
            ? { requestBody: { required: true, ...json(route.body, "input") } }
            : {}),
          responses: {
            [route.status]: {
              description: "Done",
              ...json(route.reply, "output"),
            },
            ...Object.fromEntries(
              Object.entries(problems).map(([status, description]) => [
                status,
                { description, ...json(problem, "output") },
              ])
            ),
          },
        };
        return paths;
      },
      {}
    ),
  };
  return built;
}
