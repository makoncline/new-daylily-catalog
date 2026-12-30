import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";
import { parse } from "node-html-parser";
import readExcelFile from "read-excel-file/node";
import { importerUser } from "./importer-user";
import { expect, test as base } from "./fixtures";
import {
  manageCard,
  openCatalogOptions,
  resetPlaygroundCatalog,
  setPlaygroundPrice,
} from "./playground-catalog";
import {
  checkPlaygroundCsv,
  installPlaygroundSearchFixture,
} from "./playground-spreadsheet";

const route = "/catalog-importer/preview";
const lookup = route + "/lookup";
const reference = { id: "cr-v2-ahs-999999901", slug: "sample-garden-bloom" };
const flower = "Sample Garden Bloom";
const image = "/assets/catalog-blooms.webp";
const source = {
  sourceName: "Sample Garden",
  sourceUrl: "https://garden.example/prices.pdf",
  checkedAt: "2026-11-01",
  season: "Spring",
  review: ["Two item names differ. Check the spelling."],
  rows: [
    {
      name: flower,
      reference,
      priceCents: 1750,
      unit: "fan",
      sourceRow: "1",
      limited: true,
    },
    { name: "New Seedling", priceCents: null, unit: "pot", sourceRow: "2" },
    { name: "Free Seedling", priceCents: 0, unit: "pot", sourceRow: "3" },
  ],
};

const test = base.extend<{
  catalog: typeof source;
  preview: { link: string; token: string; record: string };
}>({
  catalog: source,
  preview: async ({ baseURL, catalog }, provide) => {
    if (!baseURL) throw new Error("A loopback origin is required.");
    const directory = await mkdtemp(join(tmpdir(), "catalog-preview-"));
    const input = join(directory, "source.json");
    const output = join(directory, "link.md");
    try {
      await writeFile(input, JSON.stringify(catalog));
      execFileSync(process.execPath, [
        "scripts/issue-catalog-preview.mjs",
        input,
        baseURL,
        output,
      ]);
      const link = /\((http:[^)]+)\)/.exec(await readFile(output, "utf8"))?.[1];
      if (!link) throw new Error("No preview link was issued.");
      const token = new URL(link).searchParams.get("catalog")!;
      const hash = createHash("sha256").update(token).digest("hex");
      const record = join(".tmp/catalog-previews", hash + ".json");
      try {
        expect((await stat(output)).mode & 0o777).toBe(0o600);
        expect((await stat(record)).mode & 0o777).toBe(0o600);
        await provide({ link, token, record });
      } finally {
        await rm(record, { force: true });
      }
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  },
});

test.use({ trace: "off", video: "off", screenshot: "off" });
test.setTimeout(90_000);

const db = new PrismaClient({
  adapter: new PrismaLibSql({ url: process.env.DATABASE_URL! }),
});
let restoreSearch: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  await db.cultivarReference.create({
    data: {
      id: reference.id,
      normalizedName: flower.toLowerCase(),
      v2AhsCultivar: {
        create: {
          id: reference.slug,
          link_normalized_name: flower.toLowerCase(),
          post_title: flower,
        },
      },
      imageAssets: {
        create: {
          kind: "cultivar",
          status: "ready",
          displayUrl: image,
          thumbUrl: image,
        },
      },
    },
  });
  restoreSearch = await installPlaygroundSearchFixture();
});

test.afterAll(async () => {
  try {
    await restoreSearch?.();
    await db.cultivarReference.deleteMany({ where: { id: reference.id } });
    await db.v2AhsCultivar.deleteMany({ where: { id: reference.slug } });
  } finally {
    await db.$disconnect();
  }
});

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL! },
  ]);
});

function playgroundOffer(page: Page) {
  return page.getByRole("region", {
    name: "Save to your account",
    exact: true,
  });
}

function removeAbortSignalAny() {
  Object.defineProperty(AbortSignal, "any", {
    value: undefined,
    configurable: true,
  });
}

async function savedListings(page: Page) {
  return page.evaluate((): unknown =>
    JSON.parse(localStorage.getItem("daylily-catalog:temp-list") ?? "[]"),
  );
}

async function expectPlayground(page: Page, count: number) {
  await expect(page).toHaveURL(/\/playground$/, { timeout: 45_000 });
  await expect(
    page.getByRole("heading", { name: `Your catalog (${count})`, exact: true }),
  ).toBeVisible({ timeout: 15_000 });
}

test("Playground link previews show the price list image without catalog data", async ({
  baseURL,
  preview,
  request,
}) => {
  const imageUrl = `${baseURL}/assets/share/price-list-to-catalog.png`;
  for (const path of ["/playground", preview.link, route]) {
    const response = await request.get(path, {
      headers: { "user-agent": "Applebot" },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html.includes(preview.token)).toBe(false);
    expect(html.includes(source.sourceName)).toBe(false);
    const head = parse(html).querySelector("head")!;
    const meta = (name: string) =>
      head
        .querySelector(
          `meta[${name.startsWith("og:") ? "property" : "name"}="${name}"]`,
        )
        ?.getAttribute("content");
    expect(meta("og:url")).toBe(`${baseURL}/playground`);
    expect(meta("og:title")).toBe("Daylily Catalog Playground");
    expect(meta("og:description")).toBeTruthy();
    expect(meta("og:image")).toBe(imageUrl);
    expect(meta("og:image:type")).toBe("image/png");
    expect(meta("og:image:width")).toBe("1200");
    expect(meta("og:image:height")).toBe("630");
    expect(meta("og:image:alt")).toBeTruthy();
    expect(meta("twitter:card")).toBe("summary_large_image");
    expect(meta("twitter:image")).toBe(imageUrl);
  }
});

test("only a same-origin POST can open a valid unexpired record", async ({
  preview,
  request,
  baseURL,
}) => {
  const open = (origin = baseURL!, path = lookup) =>
    request.post(path, {
      headers: { origin, "content-type": "application/octet-stream" },
      data: preview.token,
    });
  const entry = await request.get(preview.link, { maxRedirects: 0 });
  expect(entry.status()).toBe(200);
  expect(entry.headers().location).toBeUndefined();
  expect(entry.headers()["cache-control"]).toBe(
    "private, no-store, no-transform",
  );
  expect(entry.headers()["referrer-policy"]).toBe("no-referrer");
  expect(entry.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  expect(entry.headers()["cloudflare-cdn-cache-control"]).toBeUndefined();
  expect(JSON.stringify(entry.headers()).includes(preview.token)).toBe(false);
  const html = await entry.text();
  expect(html.includes(preview.token)).toBe(false);
  const script = parse(html).querySelector("script")!.rawText;
  const hash = createHash("sha256").update(script).digest("base64");
  expect(entry.headers()["content-security-policy"]).toContain(
    `script-src 'sha256-${hash}'`,
  );
  expect(html).toBe(
    await (await request.get("/playground?catalog=invalid")).text(),
  );
  expect(html).not.toContain(source.sourceName);
  const response = await open();
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("private, no-store");
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(await response.json()).toEqual({
    ...source,
    previewId: expect.stringMatching(/^[\da-f-]{36}$/),
  });
  expect((await request.get(lookup)).status()).toBe(405);
  expect((await open("https://other.example")).status()).toBe(404);
  expect((await open(baseURL, lookup + "?id=1")).status()).toBe(404);
  const original = await readFile(preview.record, "utf8");
  const stored = JSON.parse(original) as {
    expiresAt: number;
    catalog: typeof source;
  };
  await writeFile(
    preview.record,
    JSON.stringify({ ...stored, expiresAt: Date.now() + 7 * 86_400_000 }),
  );
  expect((await open()).ok()).toBe(true);
  for (const invalid of [
    { ...stored, expiresAt: Date.now() - 1 },
    { ...stored, expiresAt: Date.now() + 31 * 86_400_000 },
    { ...stored, catalog: { ...stored.catalog, privateNotes: "omit" } },
  ]) {
    await writeFile(preview.record, JSON.stringify(invalid));
    expect((await open()).status()).toBe(404);
  }
  await writeFile(preview.record, original);
  expect((await open()).ok()).toBe(true);
  await rm(preview.record);
  expect((await open()).status()).toBe(404);
});

test("malformed and revoked links never replace an existing catalog", async ({
  page,
  preview,
}) => {
  await page.goto("/playground");
  await page.getByLabel("Search cultivars").fill("Local seedling");
  await page
    .getByRole("button", { name: "Add without a cultivar link" })
    .click();
  await expectPlayground(page, 1);
  const before = await savedListings(page);
  let lookups = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === lookup) lookups++;
  });
  const shell = page.waitForResponse(
    (response) => new URL(response.url()).pathname === route,
  );
  await page.goto(preview.link + "&catalog=invalid", { waitUntil: "commit" });
  const unavailable = page.getByRole("heading", {
    name: "Catalog unavailable",
  });
  await expect(unavailable).toBeVisible({ timeout: 30_000 });
  expect(lookups).toBe(0);
  const response = await shell;
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response.headers()["x-robots-tag"]).toContain("noindex, nofollow");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["cloudflare-cdn-cache-control"]).toBeUndefined();
  expect((await response.text()).includes(preview.token)).toBe(false);
  const blocked = page.waitForEvent("console", {
    predicate: (message) =>
      message.text().includes("beacon.invalid") &&
      /Content Security Policy/i.test(message.text()),
  });
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.src = "https://beacon.invalid/analytics.js";
    document.head.appendChild(script);
  });
  await blocked;
  await rm(preview.record);
  await page.goto(preview.link, { waitUntil: "commit" });
  await expect(unavailable).toBeVisible();
  expect(lookups).toBeGreaterThan(0);
  expect(page.url().includes(preview.token)).toBe(false);
  await page.getByText("Open Playground", { exact: true }).click();
  await expectPlayground(page, 1);
  expect(await savedListings(page)).toEqual(before);
});

test("a temporary lookup error retries the original link without asking for a new one", async ({
  page,
  preview,
}) => {
  const pattern = "**/catalog-importer/preview/lookup";
  let status = 429;
  await page.route(pattern, (route) => route.fulfill({ status }));
  await page.goto(preview.link, { waitUntil: "commit" });
  const networkError = page.getByText("Check your connection and try again.");
  await expect(networkError).toBeVisible({ timeout: 30_000 });
  expect(await savedListings(page)).toEqual([]);
  expect(page.url().includes(preview.token)).toBe(false);
  status = 503;
  const retry = page.getByRole("button", { name: "Try again" });
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === lookup && r.status() === 503,
  );
  await retry.click();
  await response;
  await expect(networkError).toBeVisible();
  await page.unroute(pattern);
  await retry.click();
  await expectPlayground(page, 3);
});

test("Try again protects listings recovered after an unreadable save", async ({
  page,
  preview,
}) => {
  await page.goto("/playground");
  await page.getByLabel("Search cultivars").fill("Recovery seedling");
  await page
    .getByRole("button", { name: "Add without a cultivar link" })
    .click();
  await expectPlayground(page, 1);
  const saved = await savedListings(page);
  await page.evaluate(() =>
    localStorage.setItem("daylily-catalog:temp-list", "unreadable"),
  );
  await page.goto(preview.link, { waitUntil: "commit" });
  await expect(page.getByText(/browser’s storage settings/)).toBeVisible();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("daylily-catalog:temp-list"),
    ),
  ).toBe("unreadable");
  await page.evaluate(
    (rows) =>
      localStorage.setItem("daylily-catalog:temp-list", JSON.stringify(rows)),
    saved,
  );
  await page.getByRole("button", { name: "Try again" }).click();
  const dialog = page.getByRole("alertdialog", {
    name: "Replace your Playground?",
  });
  await expect(dialog).toHaveAccessibleDescription(
    "Your Playground has 1 listing. This catalog has 3 listings.",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expectPlayground(page, 1);
  expect(await savedListings(page)).toEqual(saved);
});

test("Get my catalog link keeps edits in this browser and leaves the prepared list unchanged", async ({
  page,
  browser,
  preview,
  baseURL,
}) => {
  await page.goto(preview.link);
  await expectPlayground(page, 3);
  await setPlaygroundPrice(page, flower, "21");
  await expect(manageCard(page, flower)).toContainText("$21.00");
  await playgroundOffer(page)
    .getByRole("button", { name: "Get my catalog link" })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "Share your catalog" })
      .getByRole("button", { name: "Publish with Pro" }),
  ).toBeVisible();
  await expect(page).toHaveURL("/playground");
  const visitor = await browser.newPage({ baseURL });
  try {
    await visitor
      .context()
      .addCookies([
        { name: "integration-auth", value: "anonymous", url: baseURL! },
      ]);
    await visitor.goto(page.url());
    await expect(visitor.getByLabel("Search cultivars")).toBeVisible();
    await expect(manageCard(visitor, flower)).toHaveCount(0);
    expect(await savedListings(visitor)).toEqual([]);
    await visitor.goto(preview.link);
    await expectPlayground(visitor, 3);
    await expect(manageCard(visitor, flower)).toContainText("$17.50");
  } finally {
    await visitor.close();
  }
});

test("a phone opens the native editor directly and keeps edits across reload, re-entry and Back", async ({
  page,
  preview,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(removeAbortSignalAny);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "doNotTrack", { get: () => "1" });
  });
  const leaks: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      (url.href.includes(preview.token) &&
        !(request.isNavigationRequest() && url.href === preview.link)) ||
      JSON.stringify(request.headers()).includes(preview.token)
    )
      leaks.push("request");
    if (url.pathname !== lookup && request.postData()?.includes(preview.token))
      leaks.push("body");
    if (url.pathname === route + "/events") leaks.push("opt-out ignored");
    if (url.pathname === lookup && request.headers().referer)
      leaks.push("referrer");
  });
  await page.goto(preview.link, { waitUntil: "commit" });
  await expectPlayground(page, 3);
  await expect(
    page.getByRole("heading", { name: "Daylily Catalog Playground" }),
  ).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  const options = await openCatalogOptions(page);
  const download = options.getByRole("menuitem", {
    name: "Download spreadsheet",
    exact: true,
  });
  await expect(download).toBeEnabled();
  await expect(download).toHaveAccessibleDescription("");
  await expect(options).not.toContainText("Includes private notes.");
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(page.getByRole("button", { name: "Print cards" })).toBeEnabled();
  const offer = playgroundOffer(page);
  await expect(
    offer.getByRole("button", { name: "Get my catalog link", exact: true }),
  ).toBeEnabled();
  await expect(
    offer.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Edit a free copy|Upgrade to Pro/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /Share usage/ })).toHaveCount(
    0,
  );
  await expect(page.getByText(source.sourceName, { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByText(source.review[0]!)).toHaveCount(0);
  expect(await savedListings(page)).toMatchObject([
    {
      name: flower,
      price: 17.5,
      cultivarReferenceId: reference.id,
      privateNote: "",
    },
    { name: "New Seedling", price: null, cultivarReferenceId: null },
    { name: "Free Seedling", price: 0, cultivarReferenceId: null },
  ]);
  const photo = page
    .getByRole("region", { name: "Your catalog" })
    .getByRole("img", { name: flower, exact: true });
  await expect(photo).toBeVisible();
  await photo.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      photo.evaluate((img: HTMLImageElement) => new URL(img.src).pathname),
    )
    .toBe(image);
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Edit " + flower }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  await editor.getByLabel("Name", { exact: true }).fill("My saved flower");
  await editor.getByLabel("Price", { exact: true }).fill("21.75");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  const edited = page.getByRole("button", { name: "Edit My saved flower" });
  await expect(edited).toBeVisible();
  const before = await savedListings(page);
  await offer.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/sign-in?returnTo=%2Fplayground");
  await page.goBack();
  await expect(edited).toBeVisible();
  await page.reload();
  await expect(edited).toBeVisible();
  await page.goto(preview.link, { waitUntil: "commit" });
  await expectPlayground(page, 3);
  await expect(edited).toBeVisible();
  expect(await savedListings(page)).toEqual(before);
  await page.goBack({ waitUntil: "commit" });
  await expectPlayground(page, 3);
  expect(await savedListings(page)).toEqual(before);
  expect(
    await page.evaluate(
      (key) =>
        JSON.stringify([
          history.state,
          localStorage,
          sessionStorage,
          document.cookie,
        ]).includes(key),
      preview.token,
    ),
  ).toBe(false);
  expect(leaks).toEqual([]);
});

test("a different catalog offers a complete XLSX backup and replaces only on confirmation", async ({
  page,
  preview,
}) => {
  await page.goto("/playground");
  await checkPlaygroundCsv(
    page,
    [
      "Name,Price,Description,Private note,Cultivar reference ID,Lists,Bed",
      "Integration Bloom,12.50,Double fan,Keep separate,integration-cultivar-reference,Sale,A1",
      "Home Seedling,0,Single fan,Hold back,,Display,B2",
    ].join("\n"),
  );
  await page
    .getByRole("button", { name: "Add 2 flowers", exact: true })
    .click();
  await expectPlayground(page, 2);
  const before = await savedListings(page);
  const dialog = page.getByRole("alertdialog", {
    name: "Replace your Playground?",
  });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  const open = async () => {
    await page.goto(preview.link, { waitUntil: "commit" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription(
      "Your Playground has 2 listings. This catalog has 3 listings.",
    );
    await expect(cancel).toBeFocused();
    expect(page.url().includes(preview.token)).toBe(false);
    expect(await savedListings(page)).toEqual(before);
  };
  await open();
  await page.keyboard.press("Escape");
  await expectPlayground(page, 2);
  await open();
  const pending = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download current" }).click();
  const backup = await pending;
  expect(backup.suggestedFilename()).toBe("playground-catalog.xlsx");
  const [sheet] = await readExcelFile(await backup.path());
  const [header, ...rows] = sheet!.data;
  const columns = [
    "Cultivar name",
    "Price",
    "Description",
    "Private note",
    "Cultivar reference ID",
    "Lists",
    "Imported: Bed",
  ];
  expect(
    rows.map((row) => columns.map((label) => row[header!.indexOf(label)])),
  ).toEqual([
    [
      "Integration Bloom",
      12.5,
      "Double fan",
      "Keep separate",
      "integration-cultivar-reference",
      "Sale",
      "A1",
    ],
    ["Home Seedling", 0, "Single fan", "Hold back", null, "Display", "B2"],
  ]);
  await expect(dialog).toBeVisible();
  expect(await savedListings(page)).toEqual(before);
  await cancel.click();
  await expectPlayground(page, 2);
  await open();
  await dialog.getByRole("button", { name: "Replace", exact: true }).click();
  await expectPlayground(page, 3);
  expect(await savedListings(page)).toMatchObject(
    source.rows.map(({ name }) => ({ name })),
  );
});

test("unfinished review survives an incoming shared link", async ({
  page,
  preview,
}) => {
  await page.goto("/playground");
  await page.getByRole("tab", { name: "Paste names" }).click();
  await page
    .getByLabel("Cultivar names", { exact: true })
    .fill("My unfinished seedling");
  await page.getByRole("button", { name: "Check names", exact: true }).click();
  const review = page
    .getByRole("region", { name: "Verify names" })
    .getByRole("textbox", { name: "Name for My unfinished seedling" });
  await expect(review).toHaveValue("My unfinished seedling");
  await page.goto(preview.link, { waitUntil: "commit" });
  await expect(
    page.getByRole("heading", { name: "Catalog unavailable" }),
  ).toBeVisible();
  await page.getByText("Open Playground", { exact: true }).click();
  await expect(review).toHaveValue("My unfinished seedling");
  expect(await savedListings(page)).toEqual([]);
});

test("Cancel returns to the correct editor for separate Playground and spreadsheet checkouts", async ({
  baseURL,
  page,
  request,
  preview,
}) => {
  await db.user.updateMany({
    where: { clerkUserId: importerUser.id },
    data: { stripeCustomerId: null },
  });
  await db.keyValue.deleteMany({
    where: { key: "stripe:customer:cus_integration_checkout" },
  });
  const provider = process.env.INTEGRATION_PROVIDER_URL!;
  await request.delete(provider + "/__checkout");
  await page.route(provider + "/checkout", (route) => route.continue());
  await page.goto(preview.link, { waitUntil: "commit" });
  await expectPlayground(page, 3);
  const before = await savedListings(page);
  await playgroundOffer(page)
    .getByRole("button", { name: "Get my catalog link", exact: true })
    .click();
  const publish = page
    .getByRole("dialog", { name: "Share your catalog" })
    .getByRole("button", { name: "Publish with Pro", exact: true });
  await expect(publish).toBeEnabled();
  expect((await request.get(provider + "/checkout")).status()).toBe(404);
  await publish.click();
  const verify = page.getByRole("button", {
    name: "Verify importer@example.test",
  });
  await expect(verify).toBeVisible({ timeout: 15000 });
  const project = new URL(page.url()).searchParams.get("import_id");
  expect(project).toMatch(/^playground-/);
  await expect(page).toHaveURL(
    `/catalog-importer/checkout?import_id=${project}&return_to=%2Fplayground`,
  );
  expect((await request.get(provider + "/checkout")).status()).toBe(404);
  await verify.click();
  await expect(page).toHaveURL(provider + "/checkout", { timeout: 15000 });
  await page
    .context()
    .addCookies([
      { name: "__session", value: "integration-importer", url: baseURL! },
    ]);
  const checkout: unknown = await (
    await request.get(provider + "/__checkout")
  ).json();
  expect(checkout).toMatchObject({
    cancelUrl: `${baseURL}/playground?checkout=canceled&import_id=${project}`,
    metadata: { import_id: project, entry_source: "catalog_importer" },
  });
  await page.getByRole("link", { name: "Cancel" }).click();
  await expectPlayground(page, 3);
  expect(await savedListings(page)).toEqual(before);

  await page.goto("/catalog-importer");
  await expect(
    page.getByRole("button", { name: "Use sample catalog" }),
  ).toBeVisible();
  const prepare = page.getByRole("button", { name: "Prepare", exact: true });
  await expect(prepare).toBeDisabled();
  await page.locator('input[type="file"]').setInputFiles({
    name: "grower.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`name,price\n${flower},9.50`),
  });
  const price = page.getByRole("combobox", { name: "Price", exact: true });
  await price.click();
  await page.getByRole("option", { name: "Do not include" }).click();
  await page.getByRole("button", { name: "Build catalog preview" }).click();
  const checkoutButton = page.getByRole("button", {
    name: "Continue to secure checkout",
  });
  await expect(checkoutButton).toBeEnabled();
  const workbench = page.locator("#catalog-importer-workbench");
  const importAttribute = "data-ph-capture-attribute-import_id";
  const spreadsheetId = await workbench.getAttribute(importAttribute);
  if (!spreadsheetId) throw new Error("Missing spreadsheet import ID.");
  expect(spreadsheetId).not.toBe(project);
  await checkoutButton.click();
  await expect(page).toHaveURL(provider + "/checkout", { timeout: 15000 });
  const cancel = page.getByRole("link", { name: "Cancel" });
  await expect(cancel).toHaveAttribute(
    "href",
    `${baseURL}/catalog-importer?checkout=canceled&import_id=${spreadsheetId}`,
  );
  await cancel.click();
  await expect(page).toHaveURL("/catalog-importer");
  await expect(workbench).toHaveAttribute(importAttribute, spreadsheetId);
  await prepare.click();
  await expect(price).toHaveText("Do not include");
  expect(await savedListings(page)).toEqual(before);
});

test.describe("large shared Playground", () => {
  test.use({
    catalog: {
      ...source,
      rows: Array.from({ length: 274 }, (_, i) => ({
        name: `Seedling ${i + 1}`,
        unit: "fan",
        priceCents: 1500,
        sourceRow: String(i + 1),
      })),
    },
  });

  test("Pro members can publish all 274 listings in one step after review", async ({
    context,
    page,
    request,
    baseURL,
    preview,
  }) => {
    const provider = process.env.INTEGRATION_PROVIDER_URL!;
    await page.addInitScript(removeAbortSignalAny);
    await request.delete(provider + "/__checkout");
    const where = { clerkUserId: importerUser.id };
    const existing = await db.user.findUnique({ where });
    const stripeCustomerId = "cus_integration_catalog_importer";
    const member = await db.user.upsert({
      where,
      update: { stripeCustomerId },
      create: { ...where, stripeCustomerId },
    });
    let project: string | null = null;
    try {
      await context.addCookies([
        { name: "integration-auth", value: "importer", url: baseURL! },
        { name: "__session", value: "integration-importer", url: baseURL! },
      ]);
      const listings = { where: { userId: member.id } };
      const count = await db.listing.count(listings);
      await page.goto(preview.link, { waitUntil: "commit" });
      await expect(page).toHaveURL(/\/playground$/, { timeout: 45000 });
      await expect(
        page.getByRole("heading", { name: "Temporary list (274)" }),
      ).toBeVisible({ timeout: 15000 });
      const offer = playgroundOffer(page);
      const review = offer.getByRole("button", {
        name: "Review for my catalog",
        exact: true,
      });
      await expect(review).toBeEnabled();
      await expect(offer).not.toContainText(/publish|checkout|month|year/i);
      await expect(offer.getByRole("button")).toHaveCount(1);
      await review.click();
      await expect(
        page.getByRole("heading", { name: "Publish your catalog" }),
      ).toBeVisible({ timeout: 15_000 });
      const previousReview = page.url();
      await page.getByRole("button", { name: "Choose listings" }).click();
      const first = page.getByRole("checkbox", { name: /^Include / }).first();
      await first.uncheck();
      await expect(first).not.toBeChecked();
      await page.getByRole("link", { name: "Edit in Playground" }).click();
      await resetPlaygroundCatalog(page);
      await page.goto(preview.link, { waitUntil: "commit" });
      await expect(review).toBeEnabled({ timeout: 15000 });
      await page.goto(previousReview);
      await expect(
        page.getByRole("heading", { name: "Find your Playground list" }),
      ).toBeVisible();
      await page.getByRole("link", { name: "Open Playground" }).click();
      await review.click();
      await expect(
        page.getByRole("heading", { name: "Publish your catalog" }),
      ).toBeVisible({ timeout: 15000 });
      project = new URL(page.url()).searchParams.get("import_id");
      expect(project).toMatch(/^playground-/);
      expect(project).not.toBe(
        new URL(previousReview).searchParams.get("import_id"),
      );
      await expect(
        page
          .getByRole("list", { name: "Listing preview" })
          .getByRole("listitem"),
      ).toHaveCount(3);
      await expect(page.getByText("+271 more", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("checkbox", { name: /^Include / }),
      ).toHaveCount(0);
      expect(await db.listing.count(listings)).toBe(count);
      await page
        .getByRole("button", { name: "Publish 274 listings", exact: true })
        .click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "Your catalog is live" }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByRole("link", { name: "View public catalog" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Edit listings and photos" }),
      ).toHaveAttribute("href", "/dashboard/listings");
      expect(await db.listing.count(listings)).toBe(count + 274);
      expect((await request.get(provider + "/checkout")).status()).toBe(404);
    } finally {
      if (project)
        await db.listing.deleteMany({
          where: {
            userId: member.id,
            importKey: { startsWith: `${project}:` },
          },
        });
      await db.keyValue.deleteMany({
        where: { key: "stripe:customer:" + stripeCustomerId },
      });
      if (existing)
        await db.user.update({
          where,
          data: { stripeCustomerId: existing.stripeCustomerId },
        });
      else await db.user.delete({ where });
    }
  });
});
