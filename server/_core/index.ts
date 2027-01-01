import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveCalendarFeed } from "../services/calendarFeed";
import { dailyAnomalyMonitor } from "../scheduled/anomalyMonitor";
import { startEInvoicing } from "../services/eInvoicing/process";
import { startLocationCleanup } from "../services/locationRetention";
import { registerOptOutRoute } from "../services/optOut";
import { registerSignerRoutes } from "../services/eInvoicing/signer";
import { startWebhooks } from "../services/webhooks";
import { registerPublicApi } from "../publicApi";
import { serveStatic, setupVite } from "./vite";
import { assertProductionEnvironment } from "../security/environment";
import { requireSameOrigin } from "../security/sameOrigin";
import { createRateLimit, securityHeaders } from "../security/httpHardening";
import { signedInUserId } from "../security/session";

/** Files arrive inside JSON, so only the procedures that take a file accept a large body. */
const uploadProcedures = [
  "hr.expenses.submit",
  "marketing.content.create",
  "ai.callAssist.transcribe",
  "documents.register",
  "documents.createVersion",
  "traceability.lists.import",
  "distributorSales.files.upload",
];
const isUploadPath = (path: string) =>
  path.startsWith("/api/trpc/") &&
  path
    .slice("/api/trpc/".length)
    .split(",")
    .some(procedure => uploadProcedures.includes(procedure));

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  assertProductionEnvironment();
  const app = express();
  const server = createServer(app);
  app.set("trust proxy", process.env.TRUST_PROXY === "false" ? false : 1);
  app.disable("x-powered-by");
  app.use(securityHeaders);
  const json = express.json({ limit: "1mb", strict: true });
  const uploadJson = express.json({ limit: "24mb", strict: true });
  app.use((req, res, next) =>
    (isUploadPath(req.path) ? uploadJson : json)(req, res, next)
  );
  app.use(express.urlencoded({ limit: "1mb", extended: false }));
  app.use("/api", requireSameOrigin);
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  app.post("/api/scheduled/anomaly-monitor", dailyAnomalyMonitor);
  registerSignerRoutes(app);
  registerOptOutRoute(app);
  registerPublicApi(app);
  app.get(
    "/api/calendar/:file",
    createRateLimit({ windowMs: 60_000, max: 60, namespace: "calendar" }),
    serveCalendarFeed
  );
  // tRPC API
  app.use(
    "/api/trpc",
    // Colleagues often share one address, so each signed-in person has their own limit.
    createRateLimit({ windowMs: 60_000, max: 300, namespace: "trpc", userId: signedInUserId }),
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError: ({ path, error }) => {
        if (error.code === "INTERNAL_SERVER_ERROR") console.error(`[tRPC] ${path}`, error.cause ?? error);
      },
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
    startEInvoicing();
    startLocationCleanup();
    startWebhooks();
  });
}

startServer().catch(error => {
  console.error(error);
  process.exit(1);
});
