import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import { importerUser } from "./importer-user";
import { expect, test as base } from "./fixtures";

const route = "/catalog-importer/preview";
const lookup = route + "/lookup";
const source = {
  sourceName: "Sample Garden",
  sourceUrl: "https://garden.example/prices.pdf",
  checkedAt: "2026-11-01",
  season: "Spring",
  review: ["Two item names differ. Check the spelling."],
  rows: [
    {
      name: "Integration Bloom",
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
  preview: { link: string; token: string; record: string };
}>({
  preview: async ({ baseURL }, provide) => {
    if (!baseURL) throw new Error("A loopback origin is required.");
    const directory = await mkdtemp(join(tmpdir(), "catalog-preview-"));
    const input = join(directory, "source.json");
    const output = join(directory, "link.md");
    try {
      await writeFile(input, JSON.stringify(source));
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

test.use({ trace: "off", video: "off" });
test.setTimeout(90_000);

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
  expect(entry.headers()["content-security-policy"]).toContain(
    "script-src 'sha256-",
  );
  expect(entry.headers()["cloudflare-cdn-cache-control"]).toBeUndefined();
  expect(JSON.stringify(entry.headers()).includes(preview.token)).toBe(false);
  const html = await entry.text();
  expect(html.includes(preview.token)).toBe(false);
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
  for (const invalid of [
    { ...stored, expiresAt: Date.now() - 1 },
    { ...stored, expiresAt: Date.now() + 8 * 86_400_000 },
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

test("rejects a repeated catalog parameter without looking up either value", async ({
  page,
  preview,
}) => {
  let count = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === lookup) count++;
  });
  await page.goto(preview.link + "&catalog=invalid", { waitUntil: "commit" });
  await expect(page.getByText("Preview unavailable")).toBeVisible({
    timeout: 60_000,
  });
  expect(count).toBe(0);
});

test("an unlisted catalog survives a phone reload and opens a free editable copy", async ({
  page,
  preview,
  baseURL,
  context,
}) => {
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL! },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(AbortSignal, "any", {
      value: undefined,
      configurable: true,
    });
  });
  const leaks: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (
      (url.href.includes(preview.token) &&
        !(r.isNavigationRequest() && url.href === preview.link)) ||
      JSON.stringify(r.headers()).includes(preview.token)
    )
      leaks.push("request");
    if (url.pathname !== lookup && r.postData()?.includes(preview.token))
      leaks.push("body");
    if (url.pathname === route + "/events") leaks.push("unexpected telemetry");
    if (url.pathname === lookup && r.headers().referer) leaks.push("referrer");
  });
  const shell = page.waitForResponse(
    (response) => new URL(response.url()).pathname === route,
  );
  await page.goto(preview.link, { waitUntil: "commit" });
  const response = await shell;
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response.headers()["x-robots-tag"]).toContain("noindex, nofollow");
  const heading = page.getByRole("heading", { name: source.sourceName });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  expect(page.url() === preview.link).toBe(true);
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
  await expect(
    page.getByRole("checkbox", { name: /Share usage/ }),
  ).not.toBeChecked();
  await expect(page.getByText("Unpriced")).toBeVisible();
  await expect(page.getByText("$0.00")).toBeVisible();
  await expect(page.getByText("Limited on price list")).toBeVisible();
  await page.getByRole("button", { name: "1 review note" }).click();
  await expect(page.getByText(source.review[0]!)).toBeVisible();
  await page.getByRole("searchbox").fill("bloom");
  await expect(page.getByRole("rowheader")).toHaveCount(1);
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download full CSV" }).click();
  const csv = await readFile(await (await downloaded).path(), "utf8");
  expect(csv).toContain("Free Seedling,0.00");
  expect(csv).toContain("New Seedling,,");
  expect(csv).not.toContain(source.review[0]);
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
  await page.reload({ waitUntil: "commit" });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await page.goto("/playground?catalog=bad", { waitUntil: "commit" });
  await expect(page.getByText("Preview unavailable")).toBeVisible();
  await expect(heading).toHaveCount(0);
  await page.goBack({ waitUntil: "commit" });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Edit a free copy" }).click();
  await expect(page).toHaveURL(/\/playground$/);
  await expect(
    page.getByRole("button", { name: "Edit Integration Bloom" }),
  ).toBeVisible({ timeout: 15000 });
  await page.reload({ waitUntil: "commit" });
  await expect(
    page.getByRole("button", { name: "Edit Integration Bloom" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit Integration Bloom" }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  await editor.getByLabel("Name", { exact: true }).fill("My saved flower");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await expect(
    page.getByRole("button", { name: "Edit My saved flower" }),
  ).toBeVisible();
  await page.goto(preview.link, { waitUntil: "commit" });
  await page.getByRole("button", { name: "Upgrade to Pro" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "saved draft",
  );
  await page.getByRole("link", { name: "Open saved list" }).click();
  await expect(
    page.getByRole("button", { name: "Edit My saved flower" }),
  ).toBeVisible();
  expect(leaks).toEqual([]);
});

test("upgrade only after verification and keep the same draft on return", async ({
  page,
  request,
  preview,
  baseURL,
  context,
}) => {
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL! },
  ]);
  const db = new PrismaClient({
    adapter: new PrismaLibSql({ url: process.env.DATABASE_URL! }),
  });
  try {
    await db.user.updateMany({
      where: { clerkUserId: importerUser.id },
      data: { stripeCustomerId: null },
    });
    await db.keyValue.deleteMany({
      where: { key: "stripe:customer:cus_integration_checkout" },
    });
  } finally {
    await db.$disconnect();
  }
  const provider = process.env.INTEGRATION_PROVIDER_URL!;
  await request.delete(provider + "/__checkout");
  await page.route(provider + "/checkout", (route) => route.continue());
  await page.goto(preview.link, { waitUntil: "commit" });
  await page.getByRole("button", { name: "Upgrade to Pro" }).click();
  const verify = page.getByRole("button", {
    name: "Verify importer@example.test",
  });
  await expect(verify).toBeVisible({ timeout: 15000 });
  const project = new URL(page.url()).searchParams.get("import_id");
  expect(project).toMatch(/^playground-/);
  expect((await request.get(provider + "/checkout")).status()).toBe(404);
  await verify.click();
  await expect(page).toHaveURL(provider + "/checkout", { timeout: 15000 });
  const checkout: unknown = await (
    await request.get(provider + "/__checkout")
  ).json();
  expect(checkout).toMatchObject({
    metadata: { import_id: project, entry_source: "catalog_importer" },
  });
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.locator("#catalog-importer-workbench")).toHaveAttribute(
    "data-ph-capture-attribute-import_id",
    project!,
    { timeout: 15000 },
  );
});
