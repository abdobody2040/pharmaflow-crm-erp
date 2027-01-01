import { defineConfig } from "@playwright/test";
import { randomBytes } from "crypto";

const externalBaseUrl = process.env.PLAYWRIGHT_BASE_URL;
const localBaseUrl = "http://127.0.0.1:3200";
const ephemeralJwtSecret = randomBytes(48).toString("hex");

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  workers: 1,
  use: {
    baseURL: externalBaseUrl ?? localBaseUrl,
    headless: true,
    screenshot: "only-on-failure",
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_PATH ?? "/usr/bin/chromium",
    },
  },
  webServer: externalBaseUrl
    ? undefined
    : {
        command: `AI_LOCAL_MODEL_BASE_URL=http://127.0.0.1:3228 ETA_TEST_URL=http://127.0.0.1:3226 WEBHOOK_TEST_URL=http://127.0.0.1:3227 WEBHOOK_SIGNING_KEY=${ephemeralJwtSecret} SECRETS_KEY=${ephemeralJwtSecret} JWT_SECRET=${ephemeralJwtSecret} PORT=3200 APP_URL=${localBaseUrl} SMTP_URL=smtp://127.0.0.1:3225 MAIL_FROM=test@example.com pnpm dev`,
        url: localBaseUrl,
        reuseExistingServer: false,
        timeout: 120_000,
      },
  reporter: [["list"], ["html", { open: "never" }]],
});
