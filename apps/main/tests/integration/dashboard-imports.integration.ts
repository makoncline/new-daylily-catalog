import { publicImportPath } from "./public-import-path";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";
import writeExcelFile from "write-excel-file/node";
import readXlsxFile from "read-excel-file/node";
import { expect, test as base } from "./fixtures";

const db = new PrismaClient({
  adapter: new PrismaLibSql(
    { url: process.env.DATABASE_URL! },
    { timestampFormat: "unixepoch-ms" },
  ),
});
const test = base.extend<{ importDiagnostics: void }>({
  importDiagnostics: [
    async ({ page }, use, info) => {
      const errors: string[] = [];
      const consoleErrors: string[] = [];
      const failedRequests: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      });
      page.on("requestfailed", (request) =>
        failedRequests.push(
          `${new URL(request.url()).pathname}: ${request.failure()?.errorText}`,
        ),
      );
      await use();
      const directory = process.env.IMPORTS_EVIDENCE_DIR;
      if (directory) {
        await mkdir(directory, { recursive: true });
        await writeFile(
          path.join(
            directory,
            `${info.title.replaceAll(/[^a-zA-Z0-9]+/g, "-")}-diagnostics.json`,
          ),
          JSON.stringify(
            {
              browser: page.context().browser()?.version(),
              errors,
              consoleErrors,
              failedRequests,
            },
            null,
            2,
          ),
        );
      }
      expect(errors, "uncaught browser errors").toEqual([]);
    },
    { auto: true },
  ],
});

async function subscription(active: boolean) {
  await db.keyValue.update({
    where: { key: "stripe:customer:cus_integration_seller" },
    data: {
      value: JSON.stringify({
        status: active ? "active" : "canceled",
        subscriptionId: "sub_integration_seller",
        priceId: "price_integration",
        cancelAtPeriodEnd: false,
      }),
    },
  });
}
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(15_000);
  await page.route("**/api/catalog-importer/viewer-state", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ viewerState: "pro" }),
    }),
  );
  await subscription(true);
  await db.list.deleteMany({
    where: { userId: "integration-user", title: "Spring collection" },
  });
  await db.listing.deleteMany({ where: { importKey: { not: null } } });
  await db.cultivarReference.deleteMany({
    where: { id: { startsWith: "imports-ref-" } },
  });
  await db.cultivarReference.createMany({
    data: Array.from({ length: 105 }, (_, i) => ({
      id: `imports-ref-${i + 1}`,
      normalizedName: `reference bloom ${i + 1}`,
    })),
  });
});
test.afterAll(async () => db.$disconnect());

async function capture(page: Page, name: string) {
  const directory = process.env.IMPORTS_EVIDENCE_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.mouse.move(10, 10);
  await page.screenshot({
    path: path.join(directory, `${name}.png`),
    animations: "disabled",
    fullPage: (await page.getByRole("alertdialog").count()) === 0,
  });
}
async function prepare(
  page: Page,
  count = 3,
  extra: string[] = [],
  review?: () => Promise<void>,
) {
  await page.route("**/api/v1/cultivars/match", async (route) => {
    const { names } = route.request().postDataJSON() as { names: string[] };
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        results: names.map((name) => {
          const needsReview = name === "Unreviewed Bloom";
          const candidate = {
            cultivarReferenceId:
              name === "Existing Bloom"
                ? "integration-cultivar-reference"
                : `imports-ref-${name.match(/\d+/)?.[0] ?? "1"}`,
            displayName: name,
            normalizedName: name.toLowerCase(),
            confidence: needsReview ? 85 : 100,
            hybridizer: "Reference Garden",
            year: 2026,
            color: "Rose",
            bloomSizeIn: 5,
            scapeHeightIn: 24,
            bloomSeason: "Midseason",
            form: "Single",
            ploidy: "Diploid",
            rebloom: false,
            listingCount: 0,
            imageUrl: null,
            imageAsset: null,
          };
          return {
            inputName: name,
            normalizedInput: name.toLowerCase(),
            exactMatch: needsReview ? null : candidate,
            candidates: [candidate],
          };
        }),
      }),
    });
  });
  await page.goto("/dashboard/imports");
  await expect(
    page.getByRole("link", { name: "Build import", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Build import", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "Turn the catalog you already have into one buyers can browse",
    }),
  ).toBeVisible();
  const csv = [
    "name,price,description,private note",
    ...Array.from(
      { length: count },
      (_, i) =>
        `Reference Bloom ${i + 1},${15 + i}.00,Reference description ${i + 1},Reference note ${i + 1}`,
    ),
    ...extra,
  ].join("\n");
  await page.locator('input[type="file"]').setInputFiles({
    name: "reference-import.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page
    .getByRole("button", { name: "Build catalog preview", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your catalog preview", exact: true }),
  ).toBeVisible();
  await review?.();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page
    .getByRole("link", { name: "Continue to import", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Import catalog", exact: true }),
  ).toBeVisible();
}
async function pinned(
  page: Page,
  region = page.locator('[data-slot="dashboard-import-scroll-area"]'),
) {
  const middle = region.locator('[data-slot="data-table-scrollable"] > div');
  const left = region.locator('[data-slot="data-table-pinned-left"]');
  await page
    .locator("[data-collapsible][data-side]")
    .evaluateAll(async (sidebars) => {
      await document.fonts.ready;
      for (const sidebar of sidebars) {
        sidebar.getBoundingClientRect();
        await Promise.all(
          sidebar
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished),
        );
      }
    });
  // Measure one scroll after the sidebar has reached its final width.
  const position = await region.evaluate((element) => {
    const pinned = element.querySelector<HTMLElement>(
      '[data-slot="data-table-pinned-left"]',
    );
    const scrollable = element.querySelector<HTMLElement>(
      '[data-slot="data-table-scrollable"] > div',
    );
    if (!pinned || !scrollable) throw new Error("Pinned table was not found");

    const before = pinned.getBoundingClientRect().x;
    scrollable.scrollLeft = scrollable.scrollWidth;
    return { before, after: pinned.getBoundingClientRect().x };
  });
  expect(position.after).toBe(position.before);
  await expect(left.locator("th").filter({ hasText: /^Name$/ })).toBeVisible();
  expect(
    await middle.evaluate((element) => element.scrollLeft),
  ).toBeGreaterThan(0);
  const width = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(width[0]).toBeLessThanOrEqual(width[1]!);
}

for (const [device, viewport] of [
  ["desktop", { width: 1024, height: 1000 }],
  ["mobile", { width: 402, height: 874 }],
] as const) {
  test(`prepared import writes, batches and persists on ${device}`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await page.setViewportSize(viewport);
    await page.goto("/dashboard/imports");
    await expect(
      page.getByRole("link", { name: "Build import", exact: true }),
    ).toBeVisible();
    await capture(page, `${device}-empty`);
    await prepare(page, 105);
    await expect(
      page.getByRole("heading", { name: "105 listings are ready to import" }),
    ).toBeVisible();
    if (device === "desktop")
      await page
        .getByRole("button", { name: "Toggle Sidebar", exact: true })
        .click();
    await capture(page, `${device}-ready`);
    await pinned(page);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "105 listings are ready to import" }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", {
        name: "Include Reference Bloom 1",
        exact: true,
      }),
    ).toBeChecked();
    const scroll = page.locator('[data-slot="dashboard-import-scroll-area"]');
    await scroll.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await page.getByRole("button", { name: "Show 5 more" }).click();
    await expect(
      page.getByRole("checkbox", {
        name: "Include Reference Bloom 105",
        exact: true,
      }),
    ).not.toBeChecked();
    await page.getByRole("button", { name: "Return to top" }).click();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(0);
    await page
      .getByRole("checkbox", { name: "Include Reference Bloom 1", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Import 99 listings" }),
    ).toBeEnabled();
    await page
      .getByRole("checkbox", { name: "Include Reference Bloom 1", exact: true })
      .click();
    if (device === "desktop") {
      await page
        .getByLabel("Save together in a named list (optional)")
        .fill("Spring collection");
    }
    const button = page.getByRole("button", {
      name: "Import 100 listings",
      exact: true,
    });
    await button.click();
    await expect(
      page.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeFocused();
    await capture(page, `${device}-confirm`);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    // Final source must return focus to the confirmation trigger.
    await expect(button).toBeFocused();
    let fail = true;
    let requests = 0;
    let releaseWrite!: () => void;
    const heldWrite = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let writeStarted!: () => void;
    const writeReady = new Promise<void>((resolve) => {
      writeStarted = resolve;
    });
    let rejectRefresh = false;
    const successfulWrite: { request?: { url: string; body: string } } = {};
    await page.route(
      /\/api\/trpc\/dashboardV2\.bootstrap\.catalog/,
      async (route) => {
        if (!rejectRefresh) {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify([
            {
              error: {
                json: {
                  message: "Injected refresh failure",
                  code: -32603,
                  data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
                },
              },
            },
          ]),
        });
      },
    );
    await page.route(
      "**/api/trpc/dashboardV2.listing.importRows**",
      async (route) => {
        requests++;
        if (fail) {
          fail = false;
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                json: {
                  message: "Injected rejected write",
                  code: -32603,
                  data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
                },
              },
            }),
          });
        } else {
          successfulWrite.request = {
            url: route.request().url(),
            body: route.request().postData()!,
          };
          writeStarted();
          await heldWrite;
          const response = await route.fetch();
          rejectRefresh = requests === 2;
          await route.fulfill({ response });
        }
      },
    );
    await button.click();
    await page
      .getByRole("button", { name: "Import listings", exact: true })
      .click();
    await expect(
      page.getByText("Import did not finish", { exact: true }),
    ).toBeVisible();
    expect(
      await db.listing.count({ where: { importKey: { not: null } } }),
    ).toBe(0);
    await expect(
      page.getByRole("link", { name: "View public catalog" }),
    ).toHaveCount(0);
    await capture(page, `${device}-failed-write`);
    await button.click();
    await page
      .getByRole("button", { name: "Import listings", exact: true })
      .click();
    await writeReady;
    await expect(
      page.getByRole("checkbox", {
        name: "Select visible listings",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      page.getByRole("checkbox", {
        name: "Include Reference Bloom 1",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Start over", exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(requests).toBe(2);
    expect(
      await db.listing.count({ where: { importKey: { not: null } } }),
    ).toBe(0);
    releaseWrite();
    await expect(
      page.getByRole("heading", { name: "5 listings remain", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Listings were saved. Dashboard refresh did not finish.", {
        exact: true,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByRole("link", { name: "View public catalog" }),
    ).toHaveCount(0);
    await capture(page, `${device}-refresh-failed-after-write`);
    await expect(
      page.getByText("Import did not finish", { exact: true }),
    ).toHaveCount(0);
    rejectRefresh = false;
    await page
      .getByRole("button", { name: "Retry refresh", exact: true })
      .click();
    await expect(
      page.getByText("Listings were saved. Dashboard refresh did not finish.", {
        exact: true,
      }),
    ).toHaveCount(0);
    expect(requests).toBe(2);
    expect(
      await db.listing.count({ where: { importKey: { not: null } } }),
    ).toBe(100);
    await capture(page, `${device}-next-batch`);
    if (!successfulWrite.request)
      throw Error("Successful write request was not captured");
    const replay = await page.request.post(successfulWrite.request.url, {
      headers: {
        "content-type": "application/json",
        "x-dashboard-member-id": "integration-user",
      },
      data: successfulWrite.request.body,
    });
    expect(replay.ok()).toBe(true);
    expect(JSON.stringify(await replay.json())).toContain('"createdCount":0');
    expect(
      await db.listing.count({ where: { importKey: { not: null } } }),
    ).toBe(100);
    if (device === "desktop") {
      await page.reload();
      await expect(
        page.getByRole("heading", {
          name: "5 listings are ready to import",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("checkbox", {
          name: "Include Reference Bloom 101",
          exact: true,
        }),
      ).toBeChecked();
      await expect(
        page.getByRole("link", { name: "View public catalog" }),
      ).toHaveCount(0);
    }
    await page
      .getByRole("button", { name: "Import 5 listings", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Import listings", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "All ready listings are in your catalog",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(
        device === "desktop"
          ? "105 listings from this import · 5 new this visit"
          : "105 listings from this import",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "View public catalog" }),
    ).toBeVisible();
    await capture(page, `${device}-complete`);
    const saved = await db.listing.findMany({
      where: { importKey: { not: null } },
      orderBy: { title: "asc" },
    });
    expect(saved).toHaveLength(105);
    if (device === "desktop") {
      const lists = await db.list.findMany({
        where: { userId: "integration-user", title: "Spring collection" },
        select: { listings: { select: { id: true } } },
      });
      expect(lists).toHaveLength(1);
      expect(lists[0]!.listings.map(({ id }) => id).sort()).toEqual(
        saved.map(({ id }) => id).sort(),
      );
    }
    expect(new Set(saved.map((row) => row.importKey)).size).toBe(105);
    expect(
      saved.find((row) => row.title === "Reference Bloom 1"),
    ).toMatchObject({
      price: 15,
      description: "Reference description 1",
      privateNote: "Reference note 1",
      cultivarReferenceId: "imports-ref-1",
    });
    await page.reload();
    await expect(
      page.getByText("105 listings are in your catalog", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "All ready listings are in your catalog",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Import \d+ listings?$/ }),
    ).toHaveCount(0);
    const [reopened] = await Promise.all([
      page.waitForEvent("popup"),
      page
        .getByRole("link", { name: "Reference Bloom 1", exact: true })
        .click(),
    ]);
    const editor = reopened.getByRole("region", {
      name: "Edit listing",
      exact: true,
    });
    await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
      "Reference Bloom 1",
    );
    await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
      "Reference description 1",
    );
    await expect(editor.getByLabel("Price", { exact: true })).toHaveValue("15");
    await expect(
      editor.getByLabel("Private Notes", { exact: true }),
    ).toHaveValue("Reference note 1");
    await reopened.reload();
    await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
      "Reference Bloom 1",
    );
    await reopened.close();
    await page.getByRole("button", { name: "Start over", exact: true }).click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(
      page.getByText("105 listings are in your catalog", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Start over", exact: true }).click();
    await capture(page, `${device}-start-over`);
    await page
      .getByRole("button", { name: "Discard import", exact: true })
      .click();
    await expect(
      page.getByRole("link", { name: "Build import", exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("link", { name: "Build import", exact: true }),
    ).toBeVisible();
    expect(
      await db.listing.count({ where: { importKey: { not: null } } }),
    ).toBe(105);
  });
}

test("editing a list name submits only the chosen 100 listings and keeps the skipped row unchecked", async ({
  page,
}) => {
  await prepare(page, 101);
  const title = page.getByLabel("Save together in a named list (optional)");
  const first = page.getByRole("checkbox", {
    name: "Include Reference Bloom 1",
    exact: true,
  });
  const last = page.getByRole("checkbox", {
    name: "Include Reference Bloom 101",
  });
  await title.fill("Spring collectio");
  await page.getByRole("button", { name: "Show 1 more" }).click();
  await expect(last).not.toBeChecked();
  await first.click();
  await last.click();
  await title.press("End");
  await title.press("n");
  await expect(title).toHaveValue("Spring collection");
  await expect(last).toBeChecked();
  await expect(first).not.toBeChecked();

  const projectId = await page
    .locator("#dashboard-catalog-import-workflow")
    .getAttribute("data-ph-capture-attribute-import_id");
  const expected = Array.from({ length: 100 }, (_, index) => {
    const bloom = index + 2;
    return {
      importKey: `${projectId}:source-row-${bloom + 1}`,
      cultivarReferenceId: `imports-ref-${bloom}`,
      title: `Reference Bloom ${bloom}`,
      price: bloom + 14,
    };
  });
  await page.getByRole("button", { name: "Import 100 listings" }).click();
  const write = page.waitForRequest(
    "**/api/trpc/dashboardV2.listing.importRows**",
  );
  await page
    .getByRole("button", { name: "Import listings", exact: true })
    .click();
  expect((await write).postDataJSON()).toMatchObject({
    0: {
      json: {
        list: { key: projectId, title: "Spring collection" },
        rows: expected,
      },
    },
  });
  await expect(
    page.getByRole("heading", { name: "100 listings saved" }),
  ).toBeVisible();
  await expect(first).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: "Import selected" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("link", { name: "View public catalog" }),
  ).toBeVisible();
  await page.reload();
  await expect(first).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: "Import selected" }),
  ).toBeDisabled();
  await first.click();
  await expect(
    page.getByRole("button", { name: "Import 1 listing" }),
  ).toBeEnabled();
  const saved = await db.list.findFirstOrThrow({
    where: { userId: "integration-user", title: "Spring collection" },
    select: {
      listings: {
        select: {
          importKey: true,
          cultivarReferenceId: true,
          title: true,
          price: true,
        },
        orderBy: { price: "asc" },
      },
    },
  });
  expect(saved.listings).toEqual(expected);
});

test("naming and clearing a list updates exact matches without filling a manual selection", async ({
  page,
}) => {
  await prepare(page, 99, ["Existing Bloom,,,", "Reference Bloom 100,114,,"]);
  const title = page.getByLabel("Save together in a named list (optional)");
  const exact = page.getByRole("checkbox", { name: "Include Existing Bloom" });
  const last = page.getByRole("checkbox", {
    name: "Include Reference Bloom 100",
  });
  const all = page.getByRole("checkbox", {
    name: "Select visible listings",
  });
  await expect(exact).toHaveCount(0);
  await expect(last).toBeChecked();
  await title.fill("Sale");
  await expect(exact).toBeChecked();
  await page.getByRole("button", { name: "Show 1 more" }).click();
  await expect(last).not.toBeChecked();
  await title.clear();
  await expect(last).toBeChecked();
  await title.fill("Sale");
  await expect(exact).toBeChecked();

  await all.click();
  await expect(last).toBeChecked();
  await all.click();
  const none = page.getByRole("button", { name: "Import selected" });
  await expect(none).toBeDisabled();
  await title.clear();
  await expect(none).toBeDisabled();
  await title.fill("Sale 2");
  await expect(none).toBeDisabled();
  await all.click();
  await title.fill(" ");
  await expect(exact).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Import 100 listings" }),
  ).toBeEnabled();
  await expect(last).toBeEnabled();
  await title.fill("Sale");
  await expect(exact).not.toBeChecked();
  await last.click();
  await expect(exact).not.toBeChecked();
});

test("resuming a named list blocks renamed lists and still offers exact matches outside it", async ({
  page,
}) => {
  await prepare(page);
  await page
    .getByLabel("Save together in a named list (optional)")
    .fill("Spring collection");
  await page
    .getByRole("checkbox", { name: "Include Reference Bloom 3" })
    .click();
  await page.getByRole("button", { name: "Import 2 listings" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(
    page.getByRole("heading", { name: "2 listings saved" }),
  ).toBeVisible();
  const existing = await db.listing.create({
    data: {
      userId: "integration-user",
      title: "Reference Bloom 3",
      slug: "existing-third-bloom",
      price: 17,
      description: "Reference description 3",
      privateNote: "Reference note 3",
      cultivarReferenceId: "imports-ref-3",
      importKey: "other-project:third",
    },
  });
  const saved = await db.list.findFirstOrThrow({
    where: { userId: "integration-user", title: "Spring collection" },
    select: { id: true },
  });
  await db.list.update({
    where: { id: saved.id },
    data: { title: "Renamed collection" },
  });
  try {
    await page.reload();
    await expect(
      page.getByText("The saved list for this import was renamed", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText("Spring collection")).toHaveCount(0);
    await expect(page.getByText("Renamed collection")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Start over", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Import \d+ listings?$/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "View public catalog" }),
    ).toHaveCount(0);
  } finally {
    await db.list.update({
      where: { id: saved.id },
      data: { title: "Spring collection" },
    });
  }
  await page.getByRole("button", { name: "Retry check", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "2 listings saved" }),
  ).toBeVisible();
  const third = page.getByRole("checkbox", {
    name: "Include Reference Bloom 3",
  });
  await expect(third).not.toBeChecked();
  await third.click();
  await page.getByRole("button", { name: "Import 1 listing" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(
    page.getByRole("heading", {
      name: "All ready listings are in your catalog",
    }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", {
      name: "All ready listings are in your catalog",
    }),
  ).toBeVisible();
  const list = await db.list.findFirstOrThrow({
    where: { userId: "integration-user", title: "Spring collection" },
    select: { listings: { select: { id: true } } },
  });
  expect(list.listings).toHaveLength(3);
  expect(list.listings).toContainEqual({ id: existing.id });
});

async function leaveCultivarsUnmatched(page: Page) {
  await page.route("**/api/v1/cultivars/match", async (route) => {
    const { names } = route.request().postDataJSON() as { names: string[] };
    await route.fulfill({
      json: {
        results: names.map((inputName) => ({
          inputName,
          normalizedInput: inputName.toLowerCase(),
          candidates: [],
          exactMatch: null,
        })),
      },
    });
  });
}

test("a stale builder cannot move a pending plant into an imported row or discard the saved draft", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await leaveCultivarsUnmatched(page);
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const reviewFirst = async () => {
    await button("Build catalog preview").click();
    await button(/^Review 0\//).click();
    await button("Leave unmatched").click();
    await button("Finish").click();
  };
  await page.goto("/catalog-importer");
  await button("Add listings manually").click();
  for (const title of ["Purple Dusk", "Pink Dawn"]) {
    await page.getByLabel("Search cultivar name").fill(title);
    await button(`Add “${title}” without a cultivar link`).click();
  }
  await reviewFirst();
  const imports = await page.context().newPage();
  await imports.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.abort(),
  );
  await imports.goto("/dashboard/imports");
  await expect(
    imports.getByRole("checkbox", { name: "Include Purple Dusk" }),
  ).toBeChecked();
  await imports.getByRole("button", { name: "Import 1 listing" }).click();
  await imports.getByRole("button", { name: "Import listings" }).click();
  await expect(
    imports.getByRole("link", { name: "View public catalog" }),
  ).toBeVisible();

  await button("Prepare").click();
  await button("Remove Purple Dusk").click();
  await reviewFirst();
  await checkOtherAccount(imports, baseURL!);
  await expect(page.getByText(/Another tab changed/)).toBeVisible();
  await page.getByRole("link", { name: "Continue to import" }).click();
  await button("Prepare").click();
  await button("Clear local progress").click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Clear local progress" })
    .click();
  await expect(button("Remove Pink Dawn")).toBeVisible();

  await imports.reload();
  await expect(
    imports.getByRole("link", { name: "View public catalog" }),
  ).toBeVisible();
  await page.reload();
  await button("Prepare").click();
  await button("Remove Purple Dusk").click();
  await reviewFirst();
  await page.getByRole("link", { name: "Continue to import" }).click();
  await expect(
    page.getByRole("checkbox", { name: "Include Pink Dawn" }),
  ).toBeChecked();
  await expect(
    page.getByRole("link", { name: "View public catalog" }),
  ).toHaveCount(0);

  await imports.getByRole("button", { name: "Start over" }).click();
  await imports.getByRole("button", { name: "Discard import" }).click();
  await expect(imports.getByText(/Another tab changed/)).toBeVisible();
  await expect(imports.getByText("Build an import first")).toHaveCount(0);
  await expect(
    imports.getByRole("link", { name: "View public catalog" }),
  ).toHaveCount(0);
  await imports.reload();
  await expect(
    imports.getByRole("checkbox", { name: "Include Pink Dawn" }),
  ).toBeChecked();
  await imports.close();
});

for (const source of ["manual rows", "worksheets"] as const) {
  test(`rebuilding ${source} keeps the saved list and imports the correct plant`, async ({
    page,
  }) => {
    test.setTimeout(100_000);
    await leaveCultivarsUnmatched(page);
    const button = (name: string | RegExp) =>
      page.getByRole("button", { name, exact: true });
    const chooseSheet = async (name: string) => {
      await page.getByRole("combobox", { name: "Spreadsheet sheet" }).click();
      await page.getByRole("option", { name: new RegExp(name) }).click();
    };
    const prepareRows = async () => {
      await button("Build catalog preview").click();
      await button(/^Review 0\//).click();
      await button("Leave unmatched").click();
      await button("Finish").click();
      await page.getByRole("link", { name: "Continue to import" }).click();
      await expect(
        page.getByRole("heading", { name: "Import catalog", exact: true }),
      ).toBeVisible({ timeout: 20000 });
    };
    const save = async () => {
      await button("Import 1 listing").click();
      await button("Import listings").click();
      await expect(
        page.getByRole("link", { name: "View public catalog" }),
      ).toBeVisible();
    };
    await page.goto("/catalog-importer");
    if (source === "manual rows") {
      await button("Add listings manually").click();
      for (const title of ["Purple Dusk", "Pink Dawn"]) {
        await page.getByLabel("Search cultivar name").fill(title);
        await button(`Add “${title}” without a cultivar link`).click();
      }
    } else {
      const buffer = await writeExcelFile([
        {
          sheet: "Spring",
          data: [
            ["Name", "Price"],
            ["Purple Dusk", 12],
          ],
        },
        {
          sheet: "Summer",
          data: [
            ["Name", "Price"],
            ["Pink Dawn", 15],
          ],
        },
      ]).toBuffer();
      await page.locator('input[type="file"]').setInputFiles({
        name: "garden.xlsx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer,
      });
      await chooseSheet("Spring");
    }
    await prepareRows();
    await expect(
      page.getByRole("checkbox", { name: "Include Purple Dusk" }),
    ).toBeChecked();
    await page
      .getByLabel("Save together in a named list (optional)")
      .fill("Spring collection");
    await save();
    const list = await db.list.findFirstOrThrow({
      where: { title: "Spring collection", userId: "integration-user" },
      select: { id: true, listings: { select: { id: true, title: true } } },
    });
    expect(list.listings).toMatchObject([{ title: "Purple Dusk" }]);
    await page.getByRole("link", { name: "Return to import builder" }).click();
    await button("Prepare").click();
    if (source === "manual rows") await button("Remove Purple Dusk").click();
    else await chooseSheet("Summer");
    await prepareRows();
    await page.reload();
    const savedList = page.getByRole("link", { name: "View saved list" });
    await expect(savedList).toHaveAttribute(
      "href",
      `/dashboard/lists/${list.id}`,
    );
    await expect(
      page.getByRole("checkbox", { name: "Include Pink Dawn" }),
    ).toBeChecked();
    await expect(
      page.getByRole("link", { name: "View public catalog" }),
    ).toHaveCount(0);
    await save();
    await page.reload();
    await expect(savedList).toHaveAttribute(
      "href",
      `/dashboard/lists/${list.id}`,
    );
    await expect(
      page.getByRole("link", { name: "View public catalog" }),
    ).toBeVisible();
    await expect(button(/^Import \d+ listings?$/)).toHaveCount(0);
    await expect(
      page.getByText("1 listing from this import · 2 in the saved list"),
    ).toBeVisible();
    if (source === "worksheets") {
      await db.listing.update({
        where: { id: list.listings[0]!.id },
        data: { title: "Renamed Dusk" },
      });
      await page
        .getByRole("link", { name: "Return to import builder" })
        .click();
      await button("Prepare").click();
      await chooseSheet("Spring");
      await prepareRows();
      await expect(
        page.getByRole("link", { name: "Renamed Dusk" }),
      ).toBeVisible();
      await expect(button(/^Import \d+ listings?$/)).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "View public catalog" }),
      ).toBeVisible();
    }
    const stored = await db.list.findUniqueOrThrow({
      where: { id: list.id },
      select: {
        listings: {
          select: { title: true, importKey: true },
          orderBy: { title: "asc" },
        },
      },
    });
    expect(stored.listings.map((row) => row.title)).toEqual([
      "Pink Dawn",
      source === "worksheets" ? "Renamed Dusk" : "Purple Dusk",
    ]);
    expect(new Set(stored.listings.map((row) => row.importKey)).size).toBe(2);
  });
}

async function checkOtherAccount(page: Page, url: string) {
  const stripeCustomerId = "cus_integration_import_other";
  const key = `stripe:customer:${stripeCustomerId}`;
  const subscription = await db.keyValue.findUniqueOrThrow({
    where: { key: "stripe:customer:cus_integration_seller" },
  });
  await db.keyValue.create({ data: { key, value: subscription.value } });
  const other = await db.user.create({
    data: {
      clerkUserId: "user_integration_other",
      stripeCustomerId,
    },
  });
  try {
    await page
      .context()
      .addCookies([{ name: "integration-auth", value: "other-member", url }]);
    await page.reload();
    await expect(
      page.getByText("This import belongs to another account"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Import \d+ listings?/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "View public catalog" }),
    ).toHaveCount(0);
    expect(await db.listing.count({ where: { userId: other.id } })).toBe(0);
  } finally {
    await page.context().clearCookies({ name: "integration-auth" });
    await db.user.delete({ where: { id: other.id } });
    await db.keyValue.delete({ where: { key } });
  }
}

test("an unnamed import stays with its owner after an account switch", async ({
  page,
  baseURL,
}) => {
  await prepare(page, 105);
  await page.getByRole("button", { name: "Import 100 listings" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(
    page.getByRole("heading", { name: "5 listings remain" }),
  ).toBeVisible();
  await checkOtherAccount(page, baseURL!);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "5 listings are ready to import" }),
  ).toBeVisible();
});

test("a lost response preserves the owner, retained duplicates and renamed rows across batches", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await db.cultivarReference.createMany({
    data: Array.from({ length: 169 }, (_, i) => ({
      id: `imports-ref-${i + 106}`,
      normalizedName: `reference bloom ${i + 106}`,
    })),
  });
  await prepare(
    page,
    99,
    [
      "Unreviewed Bloom,22,Seedling,Note",
      "Reference Bloom 1,35,Second size,Note",
      ...Array.from(
        { length: 173 },
        (_, i) => `Reference Bloom ${i + 102},25,,`,
      ),
    ],
    async () => {
      await page.getByRole("button", { name: "Review 0/1" }).click();
      await page.getByRole("button", { name: "Leave unmatched" }).click();
      await page.getByRole("button", { name: /^Issues 0\// }).click();
      await page.getByRole("button", { name: "Keep 2", exact: true }).click();
    },
  );
  await page
    .getByLabel("Save together in a named list (optional)")
    .fill("Spring collection");
  const submit = async (count: number) => {
    await page
      .getByRole("button", { name: `Import ${count} listings` })
      .click();
    await page.getByRole("button", { name: "Import listings" }).click();
  };
  await page.route(
    "**/api/trpc/dashboardV2.listing.importRows**",
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await submit(100);
  await expect(
    page.getByRole("heading", { name: "174 listings are ready to import" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View as a buyer" }),
  ).toBeVisible();
  await expect(page.getByText("Import did not finish")).toHaveCount(0);
  const where = { userId: "integration-user", title: "Spring collection" };
  const list = await db.list.findFirstOrThrow({
    where,
    select: { id: true, _count: { select: { listings: true } } },
  });
  expect(list._count.listings).toBe(100);
  await checkOtherAccount(page, baseURL!);
  await page.reload();
  await expect(
    page.getByRole("link", { name: "View saved list" }),
  ).toHaveAttribute("href", `/dashboard/lists/${list.id}`);
  await expect(
    page.getByRole("heading", { name: "174 listings are ready to import" }),
  ).toBeVisible();
  const seedling = await db.listing.findFirstOrThrow({
    where: {
      userId: "integration-user",
      title: "Unreviewed Bloom",
      cultivarReferenceId: null,
    },
  });
  await db.listing.update({
    where: { id: seedling.id },
    data: { title: "Named seedling" },
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "174 listings are ready to import" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Named seedling" }),
  ).toBeVisible();
  await submit(100);
  await expect(
    page.getByRole("heading", { name: "74 listings remain" }),
  ).toBeVisible();
  await page.reload();
  await submit(74);
  const view = page.getByRole("link", { name: "View public catalog" });
  await expect(view).toBeVisible();
  await page.reload();
  await expect(view).toBeVisible();
  await expect(
    page.getByText("274 listings from this import", { exact: true }),
  ).toBeVisible();
  const { listings } = await db.list.findUniqueOrThrow({
    where: { id: list.id },
    select: {
      listings: { select: { title: true, price: true, importKey: true } },
    },
  });
  expect(listings).toHaveLength(274);
  expect(new Set(listings.map((row) => row.importKey)).size).toBe(274);
  expect(
    listings
      .filter((row) => row.title === "Reference Bloom 1")
      .map((row) => row.price)
      .sort(),
  ).toEqual([15, 35]);
});

test("one phone confirmation saves only the chosen listings and recovers a lost final response", async ({
  page,
}) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await db.cultivarReference.createMany({
    data: Array.from({ length: 169 }, (_, i) => ({
      id: `imports-ref-${i + 106}`,
      normalizedName: `reference bloom ${i + 106}`,
    })),
  });
  await prepare(page, 274);
  await page
    .getByLabel("Save together in a named list (optional)")
    .fill("Spring collection");
  const excluded = page.getByRole("checkbox", {
    name: "Include Reference Bloom 50",
    exact: true,
  });
  await excluded.click();
  await page.getByRole("button", { name: "Select 174 more" }).click();
  await expect(excluded).not.toBeChecked();
  await expect(page.getByText("273 of 274 selected.")).toBeVisible();
  const open = page.getByRole("button", { name: "Import 273 listings" });
  await open.click();
  const modal = page.getByRole("alertdialog");
  await expect(modal).toContainText("1 listing will remain.");
  await expect(modal).toContainText("Keep this page open");
  await capture(page, "large-selection-phone");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await db.listing.count({ where: { importKey: { not: null } } })).toBe(
    0,
  );
  const batches: number[] = [];
  await page.route(
    "**/api/trpc/dashboardV2.listing.importRows**",
    async (route) => {
      const request = route.request();
      expect(request.headers()["x-dashboard-member-id"]).toBe(
        "integration-user",
      );
      const rows = (
        request.postDataJSON() as { 0: { json: { rows: { title: string }[] } } }
      )[0].json.rows;
      expect(rows.some((row) => row.title === "Reference Bloom 50")).toBe(
        false,
      );
      batches.push(rows.length);
      if (batches.length !== 3) return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
  );
  await open.click();
  await page
    .getByRole("button", { name: "Import listings", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "View public catalog" }),
  ).toBeVisible({ timeout: 25000 });
  expect(batches).toEqual([100, 100, 73]);
  await expect(
    page.getByRole("heading", { name: "273 listings saved" }),
  ).toBeInViewport();
  await expect(page.getByText("1 left unchecked.")).toBeVisible();
  await expect(page.getByText("Import did not finish")).toHaveCount(0);
  await expect(excluded).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: "Import selected" }),
  ).toBeDisabled();
  const list = await db.list.findFirstOrThrow({
    where: { title: "Spring collection", userId: "integration-user" },
    select: { listings: { select: { importKey: true, title: true } } },
  });
  expect(list.listings).toHaveLength(273);
  expect(new Set(list.listings.map((row) => row.importKey)).size).toBe(273);
  expect(list.listings.some((row) => row.title === "Reference Bloom 50")).toBe(
    false,
  );
  await page.reload();
  await expect(excluded).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  await expect(
    page.getByText("273 listings are in your catalog", { exact: true }),
  ).toBeVisible();
  await capture(page, "large-selection-recovered-phone");
});

test("resuming a 274-row named list finishes with public sharing at #listings", async ({
  browser,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  test.setTimeout(120_000);
  await db.cultivarReference.createMany({
    data: Array.from({ length: 169 }, (_, i) => ({
      id: `imports-ref-${i + 106}`,
      normalizedName: `reference bloom ${i + 106}`,
    })),
  });
  const profile = await db.userProfile.findUniqueOrThrow({
    where: { userId: "integration-user" },
    select: { id: true, slug: true },
  });
  const slug = "resumed-grower-garden";
  const preview = page.getByRole("link", { name: "View as a buyer" });
  const view = page.getByRole("link", { name: "View public catalog" });
  const copy = page.getByRole("button", { name: "Copy link", exact: true });
  const buyer = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  try {
    await db.userProfile.update({ where: { id: profile.id }, data: { slug } });
    await buyer
      .context()
      .addCookies([
        { name: "integration-auth", value: "anonymous", url: baseURL },
      ]);
    await buyer.route("**/*", (route) =>
      new URL(route.request().url()).origin === new URL(baseURL).origin
        ? route.continue()
        : route.abort(),
    );

    await prepare(page, 274);
    await page
      .getByLabel("Save together in a named list (optional)")
      .fill("Spring collection");
    await expect(preview).toHaveCount(0);
    await expect(view).toHaveCount(0);
    await expect(copy).toHaveCount(0);

    await page
      .getByRole("button", { name: "Import 100 listings", exact: true })
      .click();
    await expect(page.getByRole("alertdialog")).toContainText(
      "New listings go public immediately.",
    );
    await page
      .getByRole("button", { name: "Import listings", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "174 listings remain", exact: true }),
    ).toBeVisible();
    const firstBatchPath = await publicImportPath(preview, slug);
    const [firstBatch] = await Promise.all([
      page.waitForEvent("popup"),
      preview.click(),
    ]);
    await expect(firstBatch).toHaveURL(new URL(firstBatchPath, baseURL).href);
    await expect(
      firstBatch.getByText("Reference Bloom 1", { exact: true }),
    ).toBeVisible();
    await expect(firstBatch.getByText("Reference note 1")).toHaveCount(0);
    await firstBatch.close();
    await expect(
      page.getByRole("checkbox", {
        name: "Include Reference Bloom 101",
        exact: true,
      }),
    ).toBeChecked();
    await expect(view).toHaveCount(0);
    await expect(copy).toHaveCount(0);

    let releaseListCheck!: () => void;
    let listCheckHit!: () => void;
    const listCheckReady = new Promise<void>((resolve) => {
      listCheckHit = resolve;
    });
    const heldListCheck = new Promise<void>((resolve) => {
      releaseListCheck = resolve;
    });
    const listRoute = /\/api\/trpc\/.*dashboardV2\.listing\.importStatus/;
    await page.route(listRoute, async (route) => {
      listCheckHit();
      await heldListCheck;
      await route.continue();
    });
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      await listCheckReady;
      await expect(
        page.getByText("Checking your existing catalog…", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("checkbox", { name: /^Include / }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /^Import \d+ listings?$/ }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "View saved list", exact: true }),
      ).toHaveCount(0);
      await expect(preview).toHaveCount(0);
      await expect(view).toHaveCount(0);
      await expect(copy).toHaveCount(0);
    } finally {
      releaseListCheck();
      await page.unroute(listRoute);
    }
    await expect(
      page.getByRole("heading", {
        name: "174 listings are ready to import",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", {
        name: "Include Reference Bloom 101",
        exact: true,
      }),
    ).toBeChecked();
    await expect(
      page.getByRole("checkbox", {
        name: "Include Reference Bloom 1",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(preview).toHaveAttribute("href", firstBatchPath);
    await expect(view).toHaveCount(0);
    await expect(copy).toHaveCount(0);

    await page
      .getByRole("button", { name: "Import 100 listings", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Import listings", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "74 listings remain", exact: true }),
    ).toBeVisible();
    await expect(view).toHaveCount(0);
    await expect(copy).toHaveCount(0);

    await page
      .getByRole("button", { name: "Import 74 listings", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Import listings", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "All ready listings are in your catalog",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("274 listings from this import · 174 new this visit", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Import \d+ listings?$/ }),
    ).toHaveCount(0);
    await expect(preview).toHaveCount(0);
    const publicPath = await publicImportPath(view, slug);
    expect(publicPath).toBe(firstBatchPath);
    await expect(copy).toBeVisible();

    const saved = await db.listing.findMany({
      where: { userId: "integration-user", importKey: { not: null } },
      select: { id: true, importKey: true },
    });
    expect(saved).toHaveLength(274);
    expect(new Set(saved.map((row) => row.importKey)).size).toBe(274);
    const list = await db.list.findFirstOrThrow({
      where: { userId: "integration-user", title: "Spring collection" },
      select: { listings: { select: { id: true } } },
    });
    expect(list.listings.map(({ id }) => id).sort()).toEqual(
      saved.map(({ id }) => id).sort(),
    );

    await page.reload();
    await expect(
      page.getByRole("heading", {
        name: "All ready listings are in your catalog",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("274 listings from this import", { exact: true }),
    ).toBeVisible();
    await expect(view).toHaveAttribute("href", publicPath);
    await expect(
      page.getByRole("button", { name: /^Import \d+ listings?$/ }),
    ).toHaveCount(0);

    await buyer.goto(new URL(publicPath, baseURL).href);
    await expect(buyer).toHaveURL(new URL(publicPath, baseURL).href);
    await expect(
      buyer.getByText("Reference Bloom 1", { exact: true }),
    ).toBeInViewport();
    await expect(buyer.getByText("Reference note 1")).toHaveCount(0);
  } finally {
    await buyer.close();
    await db.userProfile.update({
      where: { id: profile.id },
      data: { slug: profile.slug },
    });
  }
});

test("excluded source context, builder return and non-Pro downloads", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await prepare(page, 3, [
    "Unreviewed Bloom,22,Review description,Review note",
    "Reference Bloom 4,trade,Invalid price,Source note",
    "Existing Bloom,20,Incoming description,Incoming note",
  ]);
  await expect(
    page.getByText("1 listing has not been reviewed", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("1 listing has an unresolved issue", { exact: true }),
  ).toBeVisible();
  const possible = page.getByRole("region", {
    name: "1 row has a possible match",
  });
  const match = possible.getByRole("row").filter({
    has: page.getByRole("link", { name: "Existing Bloom", exact: true }),
  });
  await expect(match.getByText("Not imported", { exact: true })).toBeVisible();
  await expect(
    match.getByText("Incoming $20.00", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("1 listing is in your catalog", { exact: true }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 1000 });
  await page
    .getByRole("button", { name: "Toggle Sidebar", exact: true })
    .click();
  await capture(page, "desktop-excluded");
  const issue = page.getByRole("region", {
    name: "1 listing has an unresolved issue",
    exact: true,
  });
  await expect(issue.getByText("trade", { exact: true })).toHaveAttribute(
    "data-issue-highlight",
    "true",
  );
  await pinned(page, issue);
  await page.setViewportSize({ width: 402, height: 874 });
  await capture(page, "mobile-excluded");
  await pinned(page, issue);
  await page
    .getByRole("link", { name: "Return to import builder", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your catalog preview", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page
    .getByRole("link", { name: "Continue to import", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "3 listings are ready to import",
      exact: true,
    }),
  ).toBeVisible();
  await subscription(false);
  await page.evaluate(() =>
    localStorage.removeItem("stripe-subscription:1:user_integration_seller"),
  );
  await page.reload();
  await expect(page.getByText("Pro required", { exact: true })).toBeVisible();
  await capture(page, "mobile-non-pro");
  await page.setViewportSize({ width: 1024, height: 1000 });
  await capture(page, "desktop-non-pro");
  await page.evaluate(() => {
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => {
      URL.createObjectURL = createObjectURL;
      throw new Error("Injected download failure");
    };
  });
  await page
    .getByRole("button", { name: "Download prepared import file", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Download anyway", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Spreadsheet download did not finish",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(/Injected download failure/)).toBeVisible();
  for (const name of [
    "Download prepared import file",
    "Download enhanced original",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(
      page.getByRole("heading", {
        name: "Download before review is complete?",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name, exact: true }).click();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download anyway", exact: true })
      .click();
    const file = await download;
    expect(await file.failure()).toBeNull();
    const filePath = (await file.path())!;
    const content = await readFile(filePath);
    if (file.suggestedFilename().endsWith(".xlsx")) {
      const rows = await readXlsxFile(filePath);
      expect(JSON.stringify(rows)).toContain("Reference Bloom 1");
      expect(JSON.stringify(rows)).toContain("Reference description 1");
    } else {
      expect(content.toString()).toContain("Reference Bloom 1");
      expect(content.toString()).toContain("Reference description 1");
    }
  }
  await expect(
    page.getByRole("heading", {
      name: "Spreadsheet download did not finish",
      exact: true,
    }),
  ).toHaveCount(0);
  expect(await db.listing.count({ where: { importKey: { not: null } } })).toBe(
    0,
  );
});

test("existing catalog retry and builder exclusions keep the source rows", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1024, height: 1000 });
  await prepare(page, 3, [
    "Unreviewed Bloom,22,Review description,Review note",
  ]);
  let releaseCheck!: () => void;
  const heldCheck = new Promise<void>((resolve) => {
    releaseCheck = resolve;
  });
  let failCheck = true;
  await page.route(
    /\/api\/trpc\/.*dashboardV2\.listing\.importStatus/,
    async (route) => {
      await heldCheck;
      if (!failCheck) {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            json: {
              message: "Injected catalog check failure",
              code: -32603,
              data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
            },
          },
        }),
      });
    },
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByText("Checking your existing catalog…", { exact: true }),
  ).toBeVisible();
  await capture(page, "desktop-catalog-check-loading-after-only");
  releaseCheck();
  await expect(
    page.getByText("Your existing catalog could not be checked", {
      exact: true,
    }),
  ).toBeVisible({ timeout: 20_000 });
  await capture(page, "desktop-catalog-check-failed-after-only");
  await expect(
    page.getByRole("button", { name: "Import 3 listings", exact: true }),
  ).toHaveCount(0);
  failCheck = false;
  await page.getByRole("button", { name: "Retry check", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "3 listings are ready to import",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Return to import builder", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your catalog preview", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Review 0/1", exact: true }).click();
  await page
    .getByRole("button", { name: "Exclude from catalog", exact: true })
    .click();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page
    .getByRole("link", { name: "Continue to import", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "3 listings are ready to import",
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  const excluded = page.getByRole("region", {
    name: "1 listing was excluded in the builder",
    exact: true,
  });
  await expect(
    excluded.getByText("Unreviewed Bloom", { exact: true }),
  ).toBeVisible();
  await expect(
    excluded.getByText("Review description", { exact: true }),
  ).toBeVisible();
  await expect(
    excluded.getByText("Review note", { exact: true }),
  ).toBeVisible();
  await expect(
    excluded.getByText("Excluded in the import builder", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Toggle Sidebar", exact: true })
    .click();
  await capture(page, "desktop-builder-excluded-after-only");
  await pinned(page, excluded);
  await page.setViewportSize({ width: 402, height: 874 });
  await capture(page, "mobile-builder-excluded-after-only");
  await pinned(page, excluded);
  expect(await db.listing.count({ where: { importKey: { not: null } } })).toBe(
    0,
  );
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

test("public preparation restores an interrupted match and clear rejects its late result", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const candidateDirectory = process.env.INTEGRATION_SEARCH_DIRECTORY;
  if (!candidateDirectory)
    throw new Error("Run with the isolated integration runner.");
  const attempts = [0, 1, 2].map(() => ({
    started: deferred(),
    held: deferred(),
    finished: deferred(),
  }));
  try {
    await promisify(execFile)(process.execPath, [
      "scripts/build-public-search-index.mjs",
      "--source",
      process.env.DATABASE_URL!,
      "--target",
      path.join(candidateDirectory, "public-search-candidate.sqlite"),
    ]);
    await page.goto("/catalog-importer");
    await page.locator('input[type="file"]').setInputFiles({
      name: "interrupted.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "name,price,description,private note\nIntegration Bloom,15,Rose flower,West bed",
      ),
    });
    await capture(page, "public-mapping");
    let requestIndex = 0;
    await page.route("**/api/v1/cultivars/match", async (route) => {
      const attempt = attempts[requestIndex++]!;
      try {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        const payload = (await response.json()) as {
          results: Array<{
            exactMatch: { cultivarReferenceId: string } | null;
          }>;
        };
        expect(payload.results[0]?.exactMatch?.cultivarReferenceId).toBe(
          "integration-cultivar-reference",
        );
        attempt.started.resolve();
        await attempt.held.promise;
        await route.fulfill({ response });
      } finally {
        attempt.finished.resolve();
      }
    });
    await page
      .getByRole("button", { name: "Build catalog preview", exact: true })
      .click();
    await attempts[0]!.started.promise;
    await page.reload();
    attempts[0]!.held.resolve();
    await attempts[0]!.finished.promise;
    await expect(
      page.getByRole("heading", { name: "Map your columns", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("interrupted.csv", { exact: true }),
    ).toBeVisible();
    const nextMatchRequest = page.waitForEvent("request", {
      predicate: (request) =>
        new URL(request.url()).pathname === "/api/v1/cultivars/match",
    });
    await page
      .getByRole("button", { name: "Build catalog preview", exact: true })
      .click();
    await attempts[1]!.started.promise;
    const heldMatchRequest = await nextMatchRequest;
    const oldDocument = await page.locator("html").elementHandle();
    const oldMapping = await page
      .getByRole("heading", { name: "Map your columns", exact: true })
      .elementHandle();
    const canceledMatch = page.waitForEvent("requestfailed", {
      predicate: (request) => request === heldMatchRequest,
    });
    await page
      .getByRole("contentinfo")
      .getByRole("link", { name: "Privacy", exact: true })
      .click();
    await expect(page).toHaveURL("/privacy");
    expect((await canceledMatch).failure()?.errorText).toBe("net::ERR_ABORTED");
    expect(await oldMapping!.evaluate((element) => element.isConnected)).toBe(
      false,
    );
    await page.goBack();
    await expect(
      page.getByRole("heading", { name: "Map your columns", exact: true }),
    ).toBeVisible();
    expect(
      await oldDocument!.evaluate(
        (element) => element === document.documentElement,
      ),
    ).toBe(true);
    const returnedMapping = await page
      .getByRole("heading", { name: "Map your columns", exact: true })
      .elementHandle();
    expect(
      await oldMapping!.evaluate(
        (element, returned) => element === returned,
        returnedMapping,
      ),
    ).toBe(false);
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await page
      .getByRole("button", { name: "Clear local progress", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Clear local progress", exact: true })
      .click();
    await page.locator('input[type="file"]').setInputFiles({
      name: "replacement.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("name,price\nIntegration Bloom,27"),
    });
    await expect(
      page.getByText("replacement.csv", { exact: true }),
    ).toBeVisible();
    attempts[1]!.held.resolve();
    await attempts[1]!.finished.promise;
    await page.reload();
    await expect(
      page.getByText("replacement.csv", { exact: true }),
    ).toBeVisible();
    await capture(page, "public-remount-replacement");
    await page
      .getByRole("button", { name: "Build catalog preview", exact: true })
      .click();
    await attempts[2]!.started.promise;
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await page
      .getByRole("button", { name: "Clear local progress", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Clear local progress", exact: true })
      .click();
    attempts[2]!.held.resolve();
    await attempts[2]!.finished.promise;
    await expect(
      page.getByText("Drop a spreadsheet here, or choose a file", {
        exact: true,
      }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText("Drop a spreadsheet here, or choose a file", {
        exact: true,
      }),
    ).toBeVisible();
    await page.goto("/dashboard/imports");
    await expect(
      page.getByRole("link", { name: "Build import", exact: true }),
    ).toBeVisible();
    expect(
      await db.listing.count({ where: { importKey: { not: null } } }),
    ).toBe(0);
  } finally {
    for (const attempt of attempts) attempt.held.resolve();
    await page.unrouteAll({ behavior: "wait" });
    await rm(candidateDirectory, { recursive: true, force: true });
  }
});

test("a completed import opens and copies the saved public catalog for a buyer", async ({
  browser,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await page.setViewportSize({ width: 390, height: 844 });
  const profile = await db.userProfile.findUniqueOrThrow({
    where: { userId: "integration-user" },
    select: { id: true, slug: true },
  });
  const updateSlug = (slug: string | null) =>
    db.userProfile.update({ where: { id: profile.id }, data: { slug } });
  const view = page.getByRole("link", { name: "View public catalog" });
  const copy = page.getByRole("button", { name: "Copy link", exact: true });
  const captured: string[] = [];
  await page.exposeFunction("copyCatalog", (text: string) => {
    if (captured.length) throw new Error("Clipboard denied");
    captured.push(text);
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: Reflect.get(window, "copyCatalog") as (
          text: string,
        ) => Promise<void>,
      },
    });
  });

  const buyer = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  try {
    await buyer
      .context()
      .addCookies([
        { name: "integration-auth", value: "anonymous", url: baseURL },
      ]);
    await buyer.route("**/*", (route) =>
      new URL(route.request().url()).origin === new URL(baseURL).origin
        ? route.continue()
        : route.abort(),
    );
    await prepare(page, 2);
    const publish = page.getByRole("button", { name: "Import 2 listings" });
    await expect(publish).toBeInViewport({ ratio: 1 });
    await expect(view).toHaveCount(0);
    await expect(copy).toHaveCount(0);
    await publish.click();
    const confirmImport = page.getByRole("button", {
      name: "Import listings",
      exact: true,
    });
    await expect(confirmImport).toBeEnabled();
    await expect(view).toHaveCount(0);
    await updateSlug("import-public-garden");
    await confirmImport.click();
    const path = await publicImportPath(view, "import-public-garden");
    const startOver = page.getByRole("button", {
      name: "Start over",
      exact: true,
    });
    await expect(view).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("textbox", { name: /Save together/ }),
    ).toHaveCount(0);
    const [viewBox, startOverBox] = await Promise.all([
      view.boundingBox(),
      startOver.boundingBox(),
    ]);
    expect(viewBox).not.toBeNull();
    expect(startOverBox).not.toBeNull();
    expect(viewBox!.y + viewBox!.height).toBeLessThan(startOverBox!.y);
    await expect(
      page.getByRole("link", { name: "View listings" }),
    ).toBeVisible();
    await copy.click();
    await expect(page.getByText("Catalog link copied")).toBeVisible();
    expect(captured).toEqual([new URL(path, baseURL).href]);
    await copy.click();
    await expect(
      page.getByText("Could not copy the link.", { exact: false }),
    ).toBeVisible();
    await expect(page.getByText(captured[0]!, { exact: true })).toBeVisible();

    await buyer.goto(captured[0]!);
    await expect(
      buyer.getByText("Reference Bloom 1", { exact: true }),
    ).toBeInViewport();
    await expect(
      buyer.getByText("Reference Bloom 2", { exact: true }),
    ).toBeVisible();
    await expect(buyer.getByText("Reference note 1")).toHaveCount(0);

    await updateSlug(null);
    await page.reload();
    const defaultPath = await publicImportPath(view, "integration-user");
    await view.click();
    await expect(page).toHaveURL(new URL(defaultPath, baseURL).href);
    await expect(
      page.getByText("Reference Bloom 1", { exact: true }),
    ).toBeInViewport();
  } finally {
    await buyer.close();
    await updateSlug(profile.slug);
  }
});
