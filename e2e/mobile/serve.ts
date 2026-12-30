import { build } from "esbuild";
import { createServer } from "http";
import type { AddressInfo } from "net";
import path from "path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const root = path.resolve(import.meta.dirname, "../..");
const phone = path.join(root, "e2e/mobile/phone.tsx");
const phoneModules = [
  "react-native",
  "react-native-safe-area-context",
  "@react-native-async-storage/async-storage",
  "expo-crypto",
  "expo-location",
  "expo-network",
  "expo-secure-store",
  "expo-sqlite",
  "expo-task-manager",
];
const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>html,body,#app{height:100%;margin:0}#app{display:flex}#app>*{flex:1}</style>
<div id="app"></div><script src="/app.js"></script>`;

/**
 * Runs the mobile app's own code in a browser, so its screens, queue and requests meet the
 * real server. It does not replace a run on a phone: the phone modules are stand-ins.
 */
export async function serveMobileApp(serverUrl: string) {
  const {
    outputFiles: [bundle],
  } = await build({
    stdin: {
      contents: `import { createRoot } from "react-dom/client"; import { createElement } from "react";
        import App from "./mobile/App"; createRoot(document.getElementById("app")).render(createElement(App));`,
      resolveDir: root,
      loader: "tsx",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    alias: {
      ...Object.fromEntries(phoneModules.map(name => [name, phone])),
      react: path.join(root, "node_modules/react"),
      superjson: path.join(root, "node_modules/superjson"),
    },
    define: {
      __DEV__: "true",
      "process.env.EXPO_PUBLIC_PHARMAFLOW_API_URL": '""',
      "process.env.NODE_ENV": '"production"',
    },
  });
  const database = new DatabaseSync(":memory:");
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (request.url === "/app.js") return response.end(bundle.contents);
    if (request.url === "/sqlite") {
      const { kind, sql, values } = JSON.parse(body.toString()) as {
        kind: string;
        sql: string;
        values: SQLInputValue[];
      };
      if (kind === "exec") database.exec(sql);
      const rows =
        kind === "all" ? database.prepare(sql).all(...values) : undefined;
      if (kind === "run") database.prepare(sql).run(...values);
      return response.end(JSON.stringify(rows ?? null));
    }
    if (!request.url?.startsWith("/api/")) {
      response.setHeader("Content-Type", "text/html");
      return response.end(page);
    }
    // A phone sends no Origin header, so the browser's one is not passed on.
    const answer = await fetch(serverUrl + request.url, {
      method: request.method,
      headers: {
        "Content-Type": "application/json",
        Authorization: request.headers.authorization ?? "",
      },
      body: body.length ? body : undefined,
    });
    response.statusCode = answer.status;
    response.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close() {
      server.closeAllConnections();
      server.close();
      database.close();
    },
  };
}
