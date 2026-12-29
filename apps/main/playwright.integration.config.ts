import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.APP_BASE_URL ?? "http://localhost:3210";
const port = new URL(baseURL).port;
const providerURL =
  process.env.INTEGRATION_PROVIDER_URL ?? "http://127.0.0.1:3211";
const appReadyURL = `${baseURL}/api/trpc/public.getPublicProfiles?batch=1&input=%7B%220%22%3A%7B%22json%22%3Anull%7D%7D`;
const evidenceDirectory = process.env.INTEGRATION_EVIDENCE_DIR;

const imports =
  "**/{buyer-inquiry-email,catalog-importer-*,dashboard-*}.integration.ts";
const lists = "**/{list-management,playground-handoff}.integration.ts";
const publicPages = [
  "**/{cultivar-offer-navigation,grower-entry,image-crop,prepared-catalog}.integration.ts",
  "**/{public-*,surface-history,tag-printing,tags-search,temp-list-input}.integration.ts",
];

export default defineConfig({
  testDir: "./tests/integration",
  testMatch: "**/*.integration.ts",
  outputDir: evidenceDirectory
    ? `${evidenceDirectory}/private/results`
    : "./tests/.tmp/integration-results",
  projects:
    process.env.CI && !evidenceDirectory
      ? [
          { name: "shard-1", testMatch: imports },
          { name: "shard-2", testMatch: lists },
          { name: "shard-3", testMatch: publicPages },
          { name: "shard-4", testIgnore: [imports, lists, ...publicPages] },
        ]
      : undefined,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: evidenceDirectory
    ? [
        ["list"],
        [
          "./scripts/integration-evidence-reporter.ts",
          { directory: evidenceDirectory },
        ],
      ]
    : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: evidenceDirectory
      ? { mode: "on", size: { width: 1024, height: 874 } }
      : "off",
  },
  webServer: [
    {
      command: "node scripts/run-integration-provider-server.mjs",
      cwd: ".",
      url: `${providerURL}/__health`,
      reuseExistingServer: false,
      timeout: 15_000,
      stdout: "pipe",
    },
    {
      command: `pnpm exec next dev --hostname localhost --port ${port} > '${(evidenceDirectory ? `${evidenceDirectory}/private/server.log` : "tests/.tmp/integration-server.log").replaceAll("'", "'\\''")}' 2>&1`,
      cwd: ".",
      url: appReadyURL,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
