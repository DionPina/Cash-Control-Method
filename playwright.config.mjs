import { defineConfig } from "@playwright/test";

const origin = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL: origin,
    channel: process.env.CASH_CONTROL_BROWSER_CHANNEL || undefined,
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
    url: origin,
  },
});
