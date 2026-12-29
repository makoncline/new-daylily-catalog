import { readFile } from "node:fs/promises";
import readExcelFile from "read-excel-file/node";
import { publicImportPath } from "./public-import-path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import type { APIRequestContext, Page } from "@playwright/test";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { expect, test } from "./fixtures";
import { importerUser } from "./importer-user";
import {
  downloadPlaygroundSpreadsheet,
  expectSelectedView,
  manageCard,
  openBuyerRequest,
  openCatalogOptions,
  resetPlaygroundCatalog,
  setPlaygroundPrice,
  showBuyerView,
} from "./playground-catalog";
import {
  checkPlaygroundCsv,
  uploadPlaygroundCsv,
  installPlaygroundSearchFixture,
} from "./playground-spreadsheet";

const offerText =
  /(?:Sell|Share) your daylilies with one link|email you their list|Publish with Pro|After checkout|\/month|\/year/i;
const { MONTHLY_USD, ANNUAL_USD } = SUBSCRIPTION_CONFIG.OFFER;
const proPrice = `${MONTHLY_USD}/month or ${ANNUAL_USD}/year`;
const provider = process.env.INTEGRATION_PROVIDER_URL!;
const checkoutUrl = `${provider}/checkout`;
const playgroundSignInUrl = "/sign-in?returnTo=%2Fplayground";
const reviewSignInUrl =
  /\/sign-in\?returnTo=%2Fdashboard%2Fimports%3Fimport_id%3Dplayground-[a-z0-9-]+$/i;
const importAttribute = "data-ph-capture-attribute-import_id";

async function expectCheckoutCount(request: APIRequestContext, count: number) {
  const state = await request.get(`${provider}/__checkout`);
  expect(state.headers()["x-checkout-attempts"]).toBe(String(count));
}

function playgroundOffer(page: Page) {
  const region = page.getByRole("region", {
    name: "Save to your account",
    exact: true,
  });
  const shareDialog = page.getByRole("dialog", {
    name: "Share your catalog",
    exact: true,
  });
  return {
    region,
    shareDialog,
    getLink: region.getByRole("button", {
      name: "Get my catalog link",
      exact: true,
    }),
    publish: shareDialog.getByRole("button", {
      name: "Publish with Pro",
      exact: true,
    }),
    signIn: region.getByRole("button", { name: "Sign in", exact: true }),
    review: region.getByRole("button", {
      name: "Review for my catalog",
      exact: true,
    }),
  };
}

async function publishWithPro(page: Page) {
  const { getLink, publish } = playgroundOffer(page);
  await getLink.click();
  await publish.click();
}

async function expectPublishReview(page: Page, count: number) {
  await expect(page).toHaveURL(
    /\/dashboard\/imports\?import_id=playground-[a-z0-9-]+$/i,
    {
      timeout: 15_000,
    },
  );
  await expect(
    page.getByRole("heading", { name: "Publish your catalog", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const publish = page.getByRole("button", {
    name: `Publish ${count} ${count === 1 ? "listing" : "listings"}`,
    exact: true,
  });
  await expect(publish).toBeEnabled();
  await expect(page.getByRole("checkbox", { name: /^Include / })).toHaveCount(
    0,
  );
  return publish;
}

async function expectMissingPlayground(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Find your Playground list" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^Publish \d/ })).toHaveCount(
    0,
  );
  await expect(page.getByRole("checkbox", { name: /^Include / })).toHaveCount(
    0,
  );
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
}

async function chooseListings(page: Page) {
  await page
    .getByRole("button", { name: "Choose listings", exact: true })
    .click();
}

const cultivars = [
  { id: "playground-handoff-happy-returns", name: "Happy Returns", rebloom: 1 },
  { id: "playground-handoff-bela-lugosi", name: "Bela Lugosi" },
  {
    id: "playground-handoff-club-flower",
    name: "Club Flower",
    image: "/assets/home-redesign/cultivar-reference.webp",
    height: 27,
  },
];

const db = new PrismaClient({
  adapter: new PrismaLibSql(
    { url: process.env.DATABASE_URL! },
    { timestampFormat: "unixepoch-ms" },
  ),
});

let restoreSearch:
  | Awaited<ReturnType<typeof installPlaygroundSearchFixture>>
  | undefined;

test.beforeAll(async () => {
  for (const { id, name, image, height, rebloom } of cultivars) {
    await db.cultivarReference.create({
      data: {
        id,
        normalizedName: name.toLowerCase(),
        imageAssets: image
          ? {
              create: {
                kind: "cultivar",
                status: "ready",
                displayUrl: image,
                thumbUrl: image,
              },
            }
          : undefined,
        v2AhsCultivar: {
          create: {
            id: `${id}-v2`,
            link_normalized_name: name.toLowerCase(),
            post_title: name,
            scape_height_in: height,
            rebloom,
          },
        },
      },
    });
  }
  restoreSearch = await installPlaygroundSearchFixture();
});

test.afterAll(async () => {
  try {
    await restoreSearch?.();
    const ids = cultivars.map(({ id }) => id);
    await db.cultivarReference.deleteMany({ where: { id: { in: ids } } });
    await db.v2AhsCultivar.deleteMany({
      where: { id: { in: ids.map((id) => `${id}-v2`) } },
    });
  } finally {
    await db.$disconnect();
  }
});

test.beforeEach(async ({ request }) => {
  const reset = await request.delete(`${provider}/__checkout`);
  expect(reset.ok()).toBe(true);
  const existingImporter = await db.user.findUnique({
    where: { clerkUserId: importerUser.id },
    select: { id: true },
  });
  if (existingImporter) {
    await db.list.deleteMany({ where: { userId: existingImporter.id } });
    await db.listing.deleteMany({ where: { userId: existingImporter.id } });
    await db.user.delete({ where: { id: existingImporter.id } });
  }
  await db.keyValue.deleteMany({
    where: {
      key: {
        in: [
          "stripe:customer:cus_integration_checkout",
          "stripe:customer:cus_integration_catalog_importer",
          "stripe:customer:cus_integration_playground_past_due",
        ],
      },
    },
  });
});

async function addLinkedCultivar(page: Page, name: string) {
  const search = page.getByLabel("Search cultivars");
  await search.fill(name);
  await page.getByRole("button", { name: `Add ${name}` }).click();
  await expect(search).toHaveValue("");
}

async function addUnlinkedFlower(page: Page, name: string) {
  const search = page.getByLabel("Search cultivars");
  await search.fill(name);
  await page
    .getByRole("button", { name: "Add without a cultivar link" })
    .click();
  await expect(search).toHaveValue("");
}

async function signInToPlayground(page: Page, baseURL: string) {
  await expect(page).toHaveURL(playgroundSignInUrl);
  // The viewer endpoint also needs the session cookie set by Clerk.
  await page
    .context()
    .addCookies([
      { name: "__session", value: "integration-importer", url: baseURL },
    ]);
  await page
    .getByRole("button", { name: "Sign in as importer@example.test" })
    .click();
  await expect(page).toHaveURL("/playground");
}

async function resetPlayground(page: Page) {
  await resetPlaygroundCatalog(page);
  expect(await readPlaygroundStorage(page)).toEqual([]);
}

async function expectMemberSavingHelp(page: Page) {
  await page
    .getByRole("button", { name: "How saving works", exact: true })
    .click();
  const help = page.getByRole("dialog");
  await expect(help).toContainText("Your live catalog stays unchanged.");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
}

async function readPlaygroundStorage(page: Page) {
  return page.evaluate(
    () =>
      JSON.parse(
        localStorage.getItem("daylily-catalog:temp-list") ?? "[]",
      ) as Array<{
        id: string;
        name: string;
        price: number | null;
        description: string;
        privateNote: string;
        lists?: string[];
        cultivarReferenceId: string | null;
      }>,
  );
}

test("anonymous Playground list survives verification, cancel, retry, and reopening Imports after payment", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.route(checkoutUrl, (route) => route.continue());

  await page.goto("/playground");
  await expect(page.getByLabel("Search cultivars")).toBeVisible();

  await addLinkedCultivar(page, "Happy Returns");
  await addUnlinkedFlower(page, "North Bed Seedling 42");
  await addLinkedCultivar(page, "Bela Lugosi");

  // Edit linked listing with custom name, decimal price, multiline notes, and list title.
  await page.getByRole("button", { name: "Edit Happy Returns" }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  await editor
    .getByLabel("Name", { exact: true })
    .fill("Happy Returns (Divided 2026)");
  await editor.getByLabel("Price", { exact: true }).fill("15.5");
  await editor
    .getByLabel("Description", { exact: true })
    .fill("Bright yellow rebloomer\nDivided this spring");
  await editor
    .getByLabel("Private Notes", { exact: true })
    .fill("North bed\nRow 2");
  await editor.getByRole("combobox", { name: "Lists" }).click();
  await page
    .getByRole("combobox", { name: "Find or create a list" })
    .fill("Spring Sale");
  await page.getByRole("option", { name: /Create “Spring Sale”/ }).click();
  await page.keyboard.press("Escape");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await expect(
    page.getByRole("heading", { name: "Your catalog (3)" }),
  ).toBeVisible();

  // Edit unmatched seedling with $0 price, private note, and same list title.
  await page
    .getByRole("button", { name: "Edit North Bed Seedling 42" })
    .click();
  await editor.getByLabel("Price", { exact: true }).fill("0");
  await editor
    .getByLabel("Private Notes", { exact: true })
    .fill("Hold for club sale");
  await editor.getByRole("combobox", { name: "Lists" }).click();
  await page.getByRole("option", { name: "Spring Sale" }).click();
  await page.keyboard.press("Escape");
  await editor.getByRole("button", { name: "Save Changes" }).click();

  // Remove the third row so only the 2 prepared listings should hand off.
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  await page.getByRole("button", { name: "Delete Bela Lugosi" }).click();
  await expect(
    page.getByRole("heading", { name: "Your catalog (2)" }),
  ).toBeVisible();

  const beforeStorage = await readPlaygroundStorage(page);
  expect(beforeStorage).toHaveLength(2);
  const linkedRowId = beforeStorage.find(
    (row) => row.name === "Happy Returns (Divided 2026)",
  )!.id;
  const unmatchedRowId = beforeStorage.find(
    (row) => row.name === "North Bed Seedling 42",
  )!.id;

  const { region, getLink, shareDialog, publish, signIn } =
    playgroundOffer(page);
  const dialogSignIn = shareDialog.getByRole("button", {
    name: "Sign in",
    exact: true,
  });
  await expect(
    page.locator(".ph-no-capture[data-sentry-mask]").getByRole("button", {
      name: "Edit North Bed Seedling 42",
    }),
  ).toBeVisible();
  await expect(getLink).toBeEnabled();
  await expect(signIn).toBeEnabled();
  await expect(region).not.toContainText(offerText);
  await expect(shareDialog).toHaveCount(0);
  await getLink.click();
  await expect(shareDialog).toContainText(proPrice);
  await expect(shareDialog).toContainText(
    "After checkout, choose what to publish.",
  );
  await expect(dialogSignIn).toBeEnabled();
  await expect(publish).toBeEnabled();
  await expect(
    shareDialog.getByText("List: Spring Sale", { exact: true }),
  ).toBeVisible();
  await shareDialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(shareDialog).toHaveCount(0);
  await expect(page).toHaveURL("/playground");
  expect(await readPlaygroundStorage(page)).toEqual(beforeStorage);
  await expectCheckoutCount(request, 0);
  expect((await request.get(checkoutUrl)).status()).toBe(404);
  await publishWithPro(page);

  // Account verification must precede Stripe checkout.
  await expect(page).toHaveURL(
    /\/catalog-importer\/checkout\?import_id=playground-[^&#]+&return_to=%2Fplayground$/,
    { timeout: 15_000 },
  );
  await expect(
    page.getByRole("heading", { name: "Verify your email to continue." }),
  ).toBeVisible();
  const project = new URL(page.url()).searchParams.get("import_id")!;
  await expectCheckoutCount(request, 0);

  await page
    .getByRole("button", { name: "Verify importer@example.test" })
    .click();

  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await expect(page.getByText("importer@example.test")).toBeVisible();

  const cancel = page.getByRole("link", { name: "Cancel" });
  const cancelUrl = `${baseURL}/playground?checkout=canceled&import_id=${encodeURIComponent(project)}`;
  await expect(cancel).toHaveAttribute("href", cancelUrl);
  // The sign-in fixture sets integration-auth. The viewer endpoint also needs a session.
  await context.addCookies([
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await cancel.click();
  await expect(page).toHaveURL("/playground", { timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: "Your catalog (2)" }),
  ).toBeVisible();
  for (const row of beforeStorage) {
    await expect(
      page.getByRole("button", { name: `Edit ${row.name}`, exact: true }),
    ).toBeVisible();
  }
  expect(await readPlaygroundStorage(page)).toEqual(beforeStorage);
  await expect(getLink).toBeEnabled();
  await expect(signIn).toHaveCount(0);
  await expect(region).not.toContainText(offerText);
  const buyer = await showBuyerView(page);
  await expect(buyer).not.toContainText(
    /North bed|Row 2|Hold for club sale|Bela Lugosi/,
  );
  await page.getByRole("button", { name: "Get my catalog link" }).click();
  await expect(shareDialog).toContainText(proPrice);
  await expect(dialogSignIn).toHaveCount(0);
  await expectCheckoutCount(request, 1);
  await publish.click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await expect(cancel).toHaveAttribute("href", cancelUrl);
  await expectCheckoutCount(request, 2);
  await page.getByRole("button", { name: "Pay" }).click();

  await expectPublishReview(page, 2);
  await expect(page).toHaveURL(`/dashboard/imports?import_id=${project}`);
  const preview = page.getByRole("list", { name: "Listing preview" });
  await expect(preview).toContainText("Happy Returns (Divided 2026)");
  await expect(preview).toContainText("North Bed Seedling 42");
  await expect(preview).not.toContainText(
    /North bed|Row 2|Hold for club sale|Bela Lugosi/,
  );
  await expect(page.getByText(/“Spring Sale”/)).toBeVisible();
  await expect(
    page.locator("#dashboard-catalog-import-workflow"),
  ).toHaveAttribute(importAttribute, project);

  await page.close();
  page = await context.newPage();
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL).origin
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  await expect(
    page.getByTestId("dashboard-profile-completion-percent"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Toggle Sidebar", exact: true })
    .click();
  await page.getByRole("link", { name: "Import catalog", exact: true }).click();
  await expect(page).toHaveURL("/dashboard/imports");
  await page
    .getByRole("button", { name: "Import from Playground · 2 listings" })
    .click();
  await expectPublishReview(page, 2);
  await expect(page).toHaveURL(`/dashboard/imports?import_id=${project}`);
  await chooseListings(page);
  const workflow = page.locator("#dashboard-catalog-import-workflow");
  await expect(workflow).toHaveAttribute(importAttribute, project);
  await expect(workflow).toContainText("$15.50");
  await expect(workflow).toContainText("$0.00");
  await expect(
    page.getByLabel("Save together in a named list (optional)"),
  ).toHaveValue("Spring Sale");
  await expect(
    page.getByRole("checkbox", {
      name: "Include Happy Returns (Divided 2026)",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Include North Bed Seedling 42" }),
  ).toBeVisible();
  await expect(page.getByText("Not linked")).toBeVisible();
  await expect(page.getByText("Bela Lugosi")).toHaveCount(0);

  // Confirm nothing was automatically created before explicit import.
  const member = await db.user.findUniqueOrThrow({
    where: { clerkUserId: importerUser.id },
    select: { id: true },
  });
  expect(await db.listing.count({ where: { userId: member.id } })).toBe(0);
  expect(await db.list.count({ where: { userId: member.id } })).toBe(0);

  const garden = "Cedar Hill Daylilies";
  await page.getByRole("button", { name: "Import 2 listings" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toHaveClass(/ph-no-capture/);
  await expect(dialog).toHaveClass(/sentry-block/);
  const gardenField = dialog.getByLabel("Public garden name (optional)");
  await expect(gardenField).toHaveValue("");
  await gardenField.fill(`  ${garden}  `);
  await dialog.getByRole("button", { name: "Import listings" }).click();
  await expect(
    page.getByRole("heading", {
      name: "All ready listings are in your catalog",
      exact: true,
    }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByText("2 listings from this import", { exact: true }),
  ).toBeVisible();
  const buyerPath = await publicImportPath(
    page.getByRole("link", { name: "View public catalog", exact: true }),
    member.id,
  );
  await expect(
    page.getByRole("button", { name: "Copy link", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View saved list", exact: true }),
  ).toBeVisible();

  const savedListings = await db.listing.findMany({
    where: { userId: member.id },
    orderBy: { title: "asc" },
  });
  expect(savedListings).toHaveLength(2);
  expect(savedListings[0]).toMatchObject({
    title: "Happy Returns (Divided 2026)",
    cultivarReferenceId: "playground-handoff-happy-returns",
    price: 15.5,
    description: "Bright yellow rebloomer\nDivided this spring",
    privateNote: "North bed\nRow 2",
  });
  expect(savedListings[0]!.importKey).toBe(`${project}:${linkedRowId}`);
  expect(savedListings[1]).toMatchObject({
    title: "North Bed Seedling 42",
    cultivarReferenceId: null,
    price: 0,
    description: null,
    privateNote: "Hold for club sale",
  });
  expect(savedListings[1]!.importKey).toBe(`${project}:${unmatchedRowId}`);

  const savedLists = await db.list.findMany({
    where: { userId: member.id },
    include: { listings: { select: { id: true } } },
  });
  expect(savedLists).toHaveLength(1);
  expect(savedLists[0]!.title).toBe("Spring Sale");
  expect(savedLists[0]!.listings).toHaveLength(2);

  await page.reload();
  const share = page.getByRole("link", {
    name: "View public catalog",
    exact: true,
  });
  await expect(share).toHaveAttribute("href", buyerPath);
  await expect(page.getByText(garden, { exact: true })).toBeVisible();

  await expectCheckoutCount(request, 2);

  // Original Playground data remains intact after import.
  await page.goto("/playground");
  expect(await readPlaygroundStorage(page)).toEqual(beforeStorage);

  await context.clearCookies();
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.setViewportSize({ width: 375, height: 667 });
  const buyerResponse = await page.goto(buyerPath);
  expect(buyerResponse?.headers()["cloudflare-cdn-cache-control"]).toBe(
    "no-store",
  );
  await expect(
    page
      .locator('#listings [data-slot="catalog-listing-card"]')
      .filter({ hasText: "Happy Returns (Divided 2026)" }),
  ).toContainText("$15.50");
  const identifier = page
    .locator("#listings")
    .getByRole("link", { name: garden, exact: true });
  await expect(identifier).toBeInViewport({ ratio: 1 });
  await identifier.click();
  await expect(page).toHaveURL(buyerPath.replace("#listings", "#profile"));
  const heading = page.getByRole("heading", { name: garden, exact: true });
  await expect(heading).toBeInViewport();
  await expect(
    page.getByRole("link", { name: "Images", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Happy Returns (Divided 2026)", { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("link", { name: "Search/filter", exact: true }).click();
  await expect(page).toHaveURL(`/${member.id}/search?live=1`, {
    timeout: 15_000,
  });
  await expect(heading).toBeVisible();
  await expect(
    page.getByRole("link", { name: garden, exact: true }),
  ).toHaveAttribute("href", `/${member.id}?live=1`);
  await expect(page.locator("body")).not.toContainText("Hold for club sale");
  await expect(page.locator("body")).not.toContainText("Row 2");
  const freeListing = savedListings[1]!;
  await page.goto(`/${member.id}/${freeListing.slug ?? freeListing.id}`);
  await expect(page.getByText("$0.00", { exact: true }).first()).toBeVisible();
  await page
    .getByRole("button", { name: "Add North Bed Seedling 42 to cart" })
    .click();
  await expect(
    page.getByRole("button", {
      name: "North Bed Seedling 42 is already in cart",
    }),
  ).toBeVisible();
});

async function openMemberPlayground(
  page: Page,
  baseURL: string | undefined,
  {
    stripeCustomerId = "cus_integration_catalog_importer",
    slug,
  }: { stripeCustomerId?: string; slug?: string } = {},
) {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const { id: userId } = await db.user.create({
    data: {
      clerkUserId: importerUser.id,
      stripeCustomerId,
      profile: slug ? { create: { slug } } : undefined,
    },
  });
  await page.context().addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.goto("/playground");
  await addUnlinkedFlower(page, "Seedling A");
  return { ...playgroundOffer(page), userId };
}

test("a guest can dismiss Add photos, then publish and open the saved flower's photo editor", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/playground");
  await addLinkedCultivar(page, "Happy Returns");
  await expect(playgroundOffer(page).getLink).toBeEnabled();
  const card = page
    .locator('[data-slot="catalog-listing-card"]')
    .filter({ hasText: "Happy Returns" });
  await expect(card).toContainText("Reblooms");
  const saved = await readPlaygroundStorage(page);
  const listingCount = await db.listing.count();
  await page.getByRole("button", { name: "Edit Happy Returns" }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  const price = editor.getByLabel("Price", { exact: true });
  const photos = editor.getByRole("button", { name: "Add photos" });
  await expect(photos).toBeVisible();
  await expect(editor.locator('input[type="file"]')).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Add your own photos" });
  await price.fill("");
  await price.pressSequentially("1e");
  await photos.click();
  await expect(price).toBeFocused();
  await expect(dialog).toHaveCount(0);
  expect(await readPlaygroundStorage(page)).toEqual(saved);
  await price.fill("12.5");
  await photos.click();
  const save = dialog.getByRole("button", { name: "Save edits and continue" });
  await expect(dialog).toContainText(proPrice);
  await expect(dialog).toContainText("in your Pro catalog");
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
  await expect(save).toBeEnabled();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(price).toHaveValue("12.5");
  expect(await readPlaygroundStorage(page)).toEqual(saved);
  await expectCheckoutCount(request, 0);

  await photos.click();
  await save.click();
  await expect(page).toHaveURL(
    /\/catalog-importer\/checkout\?import_id=playground-[^&#]+&return_to=%2Fplayground$/,
    { timeout: 15_000 },
  );
  await expect(
    page.getByRole("heading", { name: "Verify your email to continue." }),
  ).toBeVisible();
  expect(await readPlaygroundStorage(page)).toMatchObject([
    { id: saved[0]!.id, name: "Happy Returns", price: 12.5 },
  ]);
  expect(await db.listing.count()).toBe(listingCount);
  await expectCheckoutCount(request, 0);

  await page.route(checkoutUrl, (route) => route.continue());
  await page
    .getByRole("button", { name: "Verify importer@example.test" })
    .click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await context.addCookies([
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.getByRole("button", { name: "Pay" }).click();
  const publish = await expectPublishReview(page, 1);
  expect(await db.listing.count()).toBe(listingCount);
  await publish.click();
  const editPhotos = page.getByRole("link", {
    name: "Add photos",
    exact: true,
  });
  await expect(editPhotos).toBeVisible({ timeout: 15_000 });
  const flower = await db.listing.findFirstOrThrow({
    where: { user: { clerkUserId: importerUser.id }, title: "Happy Returns" },
    select: { id: true, price: true, userId: true, description: true },
  });
  expect(flower).toMatchObject({ price: 12.5, description: null });
  await expect(editPhotos).toHaveAttribute(
    "href",
    "/dashboard/listings?editing=" +
      encodeURIComponent(flower.id) +
      "#listing-images",
  );
  await editPhotos.click();
  await expect(page.getByLabel("Choose listing image")).toBeAttached({
    timeout: 15_000,
  });
  await expect(
    page.getByText("Drag and drop an image here, or click to select one"),
  ).toBeInViewport();
  await expectCheckoutCount(request, 1);
  await page.goto(`/${flower.userId}/search?live=1`);
  await expect(card).toContainText("Reblooms");
  await expect(card).toContainText("$12.50");
});

test("a Pro member gets the Dashboard photo link and can return to the temporary list", async ({
  page,
  baseURL,
  request,
}) => {
  const { review } = await openMemberPlayground(page, baseURL);
  await expect(review).toBeEnabled();
  const saved = await readPlaygroundStorage(page);
  const edit = page.getByRole("button", { name: "Edit Seedling A" });
  await edit.click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  const photos = editor.getByRole("link", {
    name: "Manage photos in Dashboard",
  });
  await expect(photos).toHaveAttribute("href", "/dashboard/listings");
  await expect(photos).toHaveAttribute("target", "_blank");
  await expect(editor.getByRole("button", { name: "Add photos" })).toHaveCount(
    0,
  );
  await expect(editor).not.toContainText(offerText);
  await editor.getByRole("button", { name: "Back to catalog" }).click();
  await expect(edit).toBeVisible();
  await expect(review).toBeEnabled();
  expect(await readPlaygroundStorage(page)).toEqual(saved);
  await expectCheckoutCount(request, 0);
});

test("a grower can see which flowers buyers can put in their cart before paying", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/playground");
  await addLinkedCultivar(page, "Happy Returns");
  await addLinkedCultivar(page, "Bela Lugosi");
  const { region, getLink } = playgroundOffer(page);
  const manage = page.getByRole("button", { name: "Manage", exact: true });
  await expect(manage).toHaveAttribute("aria-pressed", "true");
  await expect(getLink).toBeEnabled();
  await expect(region).not.toContainText(offerText);

  const preview = await showBuyerView(page);
  await expect(manage).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Add flowers" })).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Playground catalog preview" }),
  ).toBeHidden();
  await expect(region).toBeHidden();
  await expect(
    preview.getByRole("heading", { name: "Happy Returns" }),
  ).toBeVisible();
  const cartButtons = preview.getByRole("button", { name: /^Add .+ to cart$/ });
  await expect(cartButtons).toHaveCount(0);
  await expect(preview.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Get my catalog link" }),
  ).toBeInViewport({ ratio: 1 });

  await manage.click();
  await expect(manage).toHaveAttribute("aria-pressed", "true");
  await expect(preview).toBeHidden();
  await setPlaygroundPrice(page, "Bela Lugosi", "0");
  await expect(manageCard(page, "Bela Lugosi")).toContainText("$0.00");
  await expect(page.getByRole("button", { name: /to cart$/ })).toHaveCount(0);
  await showBuyerView(page);
  await expect(cartButtons).toHaveCount(1);
  await preview
    .getByRole("button", { name: "Add Bela Lugosi to cart" })
    .click();
  const cart = await openBuyerRequest(page, 1);
  await expect(cart).toContainText(/Estimated subtotal:\s*\$0\.00/);
  await expect(cart).toContainText("Bela Lugosi");
  await expect(cart).not.toContainText("Happy Returns");
  await expectCheckoutCount(request, 0);
});

test("a guest tries a buyer request on a phone and continues with the whole Playground catalog", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/playground");
  const input = await uploadPlaygroundCsv(
    page,
    [
      "Name,Price,Description,Private note,Lot",
      "Happy Returns,8,Single fan,West bed,A1",
      "Bela Lugosi,16,Double fan,East bed,B1",
    ].join("\n"),
  );
  await input.getByRole("button", { name: "Check names", exact: true }).click();
  await page
    .getByRole("button", { name: "Add 2 flowers", exact: true })
    .click();
  const original = await readPlaygroundStorage(page);
  expect(original).toHaveLength(2);
  const clearEmails = await request.delete(`${provider}/__emails`);
  expect(clearEmails.ok()).toBe(true);
  const preview = await showBuyerView(page);
  const privateData = /West bed|East bed|A1|B1/;
  await expect(preview).not.toContainText(privateData);
  await expect(preview).toContainText("Single fan");
  await expect(
    page.getByRole("button", { name: "Get my catalog link" }),
  ).toBeInViewport({ ratio: 1 });
  await expect(preview).not.toContainText(offerText);

  const search = preview.getByPlaceholder("Search listings...");
  const cards = preview.locator('[data-slot="catalog-listing-card"]');
  await expect(cards).toHaveCount(2);
  await search.fill("West bed");
  await expect(cards).toHaveCount(0);
  await search.fill("Happy");
  await expect(cards).toHaveCount(1);
  await preview.getByRole("button", { name: "View Happy Returns" }).click();
  const details = page.getByRole("dialog", { name: "View Happy Returns" });
  await expect(details).toContainText("Single fan");
  await expect(details).not.toContainText(privateData);
  await expect(
    details.getByRole("link", { name: "Open listing page" }),
  ).toHaveCount(0);
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(search).toHaveValue("Happy");
  await preview
    .getByRole("button", { name: "Add Happy Returns to cart" })
    .click();

  await search.clear();
  await expect(cards).toHaveCount(2);
  await preview.getByRole("switch", { name: "Advanced" }).click();
  await preview
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("Double fan");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Bela Lugosi");
  await expect(page).toHaveURL("/playground");
  await preview
    .getByRole("button", { name: "Add Bela Lugosi to cart" })
    .click();
  await expect(
    page.getByRole("button", { name: "View request (2)" }),
  ).toBeInViewport({ ratio: 1 });
  const cart = await openBuyerRequest(page, 2);
  await expect(cart).toContainText(/Estimated subtotal:\s*\$24\.00/);
  await expect(cart).not.toContainText(privateData);
  await cart
    .getByRole("button", { name: "Increase quantity for Happy Returns" })
    .click();
  await expect(cart).toContainText(/Estimated subtotal:\s*\$32\.00/);
  await cart
    .getByRole("button", { name: "Remove Bela Lugosi from cart" })
    .click();
  await expect(cart).not.toContainText("Bela Lugosi");
  await expect(cart.locator("input, textarea, form")).toHaveCount(0);
  await expect(
    cart.getByRole("button", { name: /Send Message|Contact seller/i }),
  ).toHaveCount(0);
  await expect(cart).not.toContainText(offerText);
  const getLink = cart.getByRole("button", { name: "Get my catalog link" });
  await expect(getLink).toBeInViewport({ ratio: 1 });
  await getLink.click();
  const { shareDialog, publish } = playgroundOffer(page);
  await expect(shareDialog).toContainText(proPrice);
  await page.keyboard.press("Escape");
  await expect(shareDialog).toHaveCount(0);
  await expect(getLink).toBeFocused();
  await expect(cart).toContainText(/Estimated subtotal:\s*\$16\.00/);
  await expect(cart).not.toContainText("Bela Lugosi");
  await getLink.click();
  await expect(publish).toBeInViewport({ ratio: 1 });
  await expect(
    shareDialog.getByText("After checkout, choose what to publish."),
  ).toBeInViewport({ ratio: 1 });
  await expectCheckoutCount(request, 0);
  const emails = await request.get(`${provider}/__emails`);
  expect(emails.ok()).toBe(true);
  expect(await emails.json()).toEqual([]);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.startsWith("cart_")),
    ),
  ).toEqual([]);
  expect(await readPlaygroundStorage(page)).toEqual(original);
  await publish.click();
  await expect(page).toHaveURL(
    /\/catalog-importer\/checkout\?import_id=playground-/,
    { timeout: 30000 },
  );
  await expectCheckoutCount(request, 0);
  expect(await readPlaygroundStorage(page)).toEqual(original);
  await expect(
    page.getByRole("button", { name: /Verify .*@example.test/ }),
  ).toBeVisible();
});

test("a grower previews and publishes only the selected sale plants after canceling checkout", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const anonymous = {
    name: "integration-auth",
    value: "anonymous",
    url: baseURL,
  };
  await context.addCookies([anonymous]);
  await page.route(checkoutUrl, (route) => route.continue());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/playground");
  await checkPlaygroundCsv(
    page,
    [
      "Name,Price,Private note",
      "Happy Returns,8,West bed",
      "Bela Lugosi,45,Keep for breeding",
      "Club Flower,16,East bed",
    ].join("\n"),
  );
  await page
    .getByRole("button", { name: "Add 3 flowers", exact: true })
    .click();
  await page.getByRole("tab", { name: "Table", exact: true }).click();
  const original = await readPlaygroundStorage(page);
  expect(original).toHaveLength(3);
  const saleFlowers = ["Happy Returns", "Club Flower"];
  for (const name of saleFlowers)
    await page.getByRole("checkbox", { name: "Select " + name }).click();
  const options = await openCatalogOptions(page);
  await expect(
    options.getByRole("menuitem", { name: "Reset catalog", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(
    page.getByRole("button", { name: "2 selected", exact: true }),
  ).toBeVisible();
  for (const name of saleFlowers)
    await expect(
      page.getByRole("checkbox", { name: "Select " + name }),
    ).toBeChecked();
  const download = await downloadPlaygroundSpreadsheet(
    page,
    "Download all 3 listings",
  );
  const workbook = await readExcelFile(await download.path());
  expect(workbook[0]?.data).toHaveLength(4);
  expect(workbook[0]?.data.flat()).toContain("Keep for breeding");
  const buyer = await showBuyerView(page, 2);
  const hidden = /Bela Lugosi|West bed|East bed|Keep for breeding/;
  await expect(buyer).not.toContainText(hidden);
  await expect(
    buyer.getByRole("button", { name: /^Add .+ to cart$/ }),
  ).toHaveCount(2);
  for (const name of saleFlowers)
    await buyer
      .getByRole("button", { name: "Add " + name + " to cart" })
      .click();
  const request = await openBuyerRequest(page, 2);
  await expect(request).toContainText(/Estimated subtotal:\s*\$24\.00/);
  await request
    .getByRole("button", { name: "Get my catalog link for 2 listings" })
    .click();
  const { shareDialog, publish } = playgroundOffer(page);
  await expect(shareDialog).toContainText("2 selected listings");
  await publish.click();
  await page
    .getByRole("button", { name: "Verify importer@example.test" })
    .click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await context.addCookies([
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  const cancel = page.getByRole("link", { name: "Cancel" });
  const returnPath = await cancel.getAttribute("href");
  await cancel.click();
  await expect(page).toHaveURL("/playground");
  await expectSelectedView(page, 2);
  await expect(await showBuyerView(page, 2)).not.toContainText(hidden);
  await buyer
    .getByRole("button", { name: "Get my catalog link for 2 listings" })
    .click();
  await publish.click();
  await expect(cancel).toHaveAttribute("href", returnPath!);
  await page.getByRole("button", { name: "Pay" }).click();
  await expectPublishReview(page, 2);
  const resumed = await context.newPage();
  await resumed.goto("/dashboard/imports");
  await resumed
    .getByRole("button", {
      name: "Import from Playground · 2 selected listings",
    })
    .click();
  await expectPublishReview(resumed, 2);
  await resumed.getByRole("link", { name: "Edit in Playground" }).click();
  await expectSelectedView(resumed, 2);
  await resumed
    .getByRole("button", { name: "Review 2 for my catalog", exact: true })
    .click();
  const confirm = await expectPublishReview(resumed, 2);
  const list = resumed.getByRole("list", { name: "Listing preview" });
  await expect(list).not.toContainText(hidden);
  await expect(list).toContainText("$8.00");
  await expect(list).toContainText("$16.00");
  const { id: userId } = await db.user.findUniqueOrThrow({
    where: { clerkUserId: importerUser.id },
  });
  expect(await db.listing.count({ where: { userId } })).toBe(0);
  await confirm.click();
  const path = await publicImportPath(
    resumed.getByRole("link", { name: "View public catalog", exact: true }),
    userId,
  );
  expect(await readPlaygroundStorage(page)).toEqual(original);
  await context.clearCookies();
  await context.addCookies([anonymous]);
  await page.goto(path);
  const listings = page.locator("#listings");
  await expect(listings).toContainText("Happy Returns");
  await expect(listings).toContainText("Club Flower");
  await expect(listings).not.toContainText(hidden);
});

test("a grower can preview and publish separate seasonal sales from one spreadsheet", async ({
  page,
  baseURL,
}) => {
  const { review, userId } = await openMemberPlayground(page, baseURL);
  await checkPlaygroundCsv(
    page,
    "Name,Price,Lists\nHappy Returns,8,Spring\nBela Lugosi,16,Autumn",
  );
  await page
    .getByRole("button", { name: "Add 2 flowers", exact: true })
    .click();
  const choose = async (name: string, other: string) => {
    await page.getByRole("button", { name: "Search and filters" }).click();
    await page.getByPlaceholder("Search listings...").fill(name);
    const buyer = await showBuyerView(page, 1);
    await expect(
      buyer.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    await expect(buyer).not.toContainText(other);
    await buyer.getByRole("button", { name: "Manage", exact: true }).click();
    await page
      .getByRole("button", { name: "Review 1 for my catalog", exact: true })
      .click();
  };
  const published = page.getByRole("link", {
    name: "View public catalog",
    exact: true,
  });
  await choose("Happy Returns", "Bela Lugosi");
  const spring = await expectPublishReview(page, 1);
  await expect(page.getByText(/“Spring”/)).toBeVisible();
  await spring.click();
  await expect(published).toBeVisible();
  await page.goto("/playground");
  await page.getByRole("button", { name: "Clear selection" }).click();
  await choose("Bela Lugosi", "Happy Returns");
  await expect(page.getByText(/“Autumn”/)).toBeVisible();
  await page.getByRole("button", { name: "Start a new review" }).click();
  const autumn = await expectPublishReview(page, 1);
  await expect(page.getByText(/“Autumn”/)).toBeVisible();
  await autumn.click();
  await expect(published).toBeVisible();
  expect(
    await db.list.findMany({
      where: { userId },
      orderBy: { title: "asc" },
      select: { title: true, listings: { select: { title: true } } },
    }),
  ).toEqual([
    { title: "Autumn", listings: [{ title: "Bela Lugosi" }] },
    { title: "Spring", listings: [{ title: "Happy Returns" }] },
  ]);
});

test("Playground skips sold-out rows by default from buyer preview through Pro import", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const { id: userId } = await db.user.create({
    data: {
      clerkUserId: importerUser.id,
      stripeCustomerId: "cus_integration_catalog_importer",
    },
  });
  const anonymous = [
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ];
  await context.addCookies(anonymous);
  await page.goto("/playground");
  const input = await uploadPlaygroundCsv(
    page,
    [
      "Name,Price,Availability,Private note",
      "Happy Returns,8,Available,Sold out",
      "Bela Lugosi,16,Sold out,Bed B4",
    ].join("\n"),
  );
  await expect(
    input.getByRole("checkbox", { name: "Skip 1 sold-out row", exact: true }),
  ).toBeChecked();
  await input.getByRole("button", { name: "Check names", exact: true }).click();
  await page.getByRole("button", { name: "Add 1 flower", exact: true }).click();

  const { signIn } = playgroundOffer(page);
  const preview = await showBuyerView(page);
  await preview
    .getByRole("button", { name: "Add Happy Returns to cart", exact: true })
    .click();
  await expect(
    preview.getByRole("button", {
      name: "Add Bela Lugosi to cart",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(preview).not.toContainText(/Bela Lugosi|Sold out|Bed B4/);
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await expect(page.getByRole("button", { name: /View request/ })).toHaveCount(
    0,
  );

  await signIn.click();
  await signInToPlayground(page, baseURL);
  await playgroundOffer(page).review.click();
  const publish = await expectPublishReview(page, 1);
  const listings = page.getByRole("list", { name: "Listing preview" });
  await expect(listings).toContainText("Happy Returns");
  await expect(listings).not.toContainText(/Bela Lugosi|Sold out|Bed B4/);
  await publish.click();
  await expect(
    page.getByRole("heading", { name: "Your catalog is live" }),
  ).toBeVisible({ timeout: 15_000 });
  const buyerPath = await publicImportPath(
    page.getByRole("link", { name: "View public catalog", exact: true }),
    userId,
  );
  expect(
    await db.listing.findMany({
      where: { userId },
      select: { title: true, price: true, privateNote: true },
    }),
  ).toEqual([{ title: "Happy Returns", price: 8, privateNote: "Sold out" }]);

  await context.clearCookies();
  await context.addCookies(anonymous);
  await page.goto(buyerPath);
  await expect(
    page.getByRole("link", { name: "View Happy Returns", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#listings")).not.toContainText(
    /Bela Lugosi|Sold out|Bed B4/,
  );
});

test("Playground keeps offers separately without changing other selections", async ({
  page,
  baseURL,
  request,
}) => {
  test.setTimeout(90_000);
  const { review } = await openMemberPlayground(page, baseURL);
  await page.setViewportSize({ width: 390, height: 844 });
  const input = await uploadPlaygroundCsv(
    page,
    [
      "Name,Price,Fan size,Description,Private note,Lot",
      "Happy Returns,12.50,Single fan,Gold petals,West bed,A1",
      "Happy Returns,22,Double fan,Gold petals,East bed,A2",
      "Bela Lugosi,18,Double fan,,,B1",
      "Bela Lugosi,25,,Clump,,B2",
    ].join("\n"),
  );
  const fan = input.getByRole("combobox", { name: "Map Fan size" });
  await expect(fan).toHaveText("Download only (hidden)");
  await fan.click();
  await page.getByRole("option", { name: "Add to description" }).click();
  await input.getByRole("button", { name: "Check names", exact: true }).click();
  await page
    .getByRole("button", { name: "Add 4 flowers", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Temporary list (5)" }),
  ).toBeVisible();
  await review.click();
  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 30_000,
  });

  const offers = (name: string) =>
    page.getByRole("group", { name: `Offers for ${name}` });
  const pair = offers("Happy Returns");
  await expect(
    page.getByRole("button", { name: "Import 3 listings" }),
  ).toBeEnabled();
  await expect(pair.getByRole("listitem")).toHaveText([
    /Single fan · Gold petals.*\$12\.50/,
    /Double fan · Gold petals.*\$22\.00/,
  ]);
  await expect(pair).not.toContainText(/bed|A1|A2/);
  const unrelated = page.getByRole("checkbox", { name: "Include Seedling A" });
  await unrelated.click();
  await pair.getByRole("button", { name: "Keep both" }).click();
  await expect(unrelated).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Include Happy Returns" }),
  ).toHaveCount(2);
  await expect(pair).toHaveCount(0);
  await offers("Bela Lugosi")
    .getByRole("button", { name: "Keep both" })
    .click();
  await page.getByRole("button", { name: "Import 4 listings" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(unrelated).not.toBeChecked();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Import 4 listings" }),
  ).toBeEnabled();
  await expect(unrelated).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Keep both" })).toHaveCount(0);
  await page.getByRole("button", { name: "Import 4 listings" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Import listings" })
    .click();
  const link = page.getByRole("link", {
    name: "View public catalog",
    exact: true,
  });
  await expect(link).toBeVisible({ timeout: 15_000 });
  const href = await link.getAttribute("href");
  await page.context().clearCookies();
  await page
    .context()
    .addCookies([
      { name: "integration-auth", value: "anonymous", url: baseURL! },
    ]);
  await page.goto(href!);
  const cards = page.locator('#listings [data-slot="catalog-listing-card"]');
  await expect(cards).toHaveCount(4);
  const happy = cards.filter({ hasText: "Happy Returns" });
  await expect(happy).toHaveCount(2);
  await expect(
    happy.filter({ hasText: "Single fan · Gold petals" }),
  ).toContainText("$12.50");
  await expect(
    happy.filter({ hasText: "Double fan · Gold petals" }),
  ).toContainText("$22.00");
  await expect(page.locator("body")).not.toContainText(
    /West bed|East bed|Seedling A/,
  );
  await expectCheckoutCount(request, 0);
});

test("Imports resumes an interrupted Playground import before offering the buyer link", async ({
  page,
  baseURL,
  request,
}) => {
  test.setTimeout(90_000);
  const { review, userId } = await openMemberPlayground(page, baseURL);
  const names = Array.from(
    { length: 101 },
    (_, i) => `Nursery seedling ${i + 1}`,
  );
  await checkPlaygroundCsv(
    page,
    ["Name,Price", ...names.map((name) => `${name},12`)].join("\n"),
  );
  await page.getByRole("button", { name: /^Keep \d+ names unlinked$/ }).click();
  await page.getByRole("button", { name: /^Add \d+ flowers$/ }).click();
  await review.click();
  await expectPublishReview(page, 102);
  await chooseListings(page);
  await page
    .getByLabel("Save together in a named list (optional)")
    .fill("Spring Sale");
  const project = new URL(page.url()).searchParams.get("import_id");
  await expect(
    page.getByRole("button", { name: "Import 102 listings" }),
  ).toBeEnabled();
  const excluded = page.getByRole("checkbox", {
    name: "Include Nursery seedling 50",
    exact: true,
  });
  await excluded.click();

  let writes = 0;
  await page.route(
    "**/api/trpc/dashboardV2.listing.importRows**",
    async (route) => {
      writes++;
      if (writes === 1) return route.continue();
      if (writes === 2) return route.abort();
      // Lose the final response after the server saves the remaining listing.
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort();
    },
  );
  const confirmImport = async () => {
    await page.getByRole("button", { name: /^Import \d+ listings?$/ }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Import listings" })
      .click();
  };
  await confirmImport();
  await expect(page.getByText("Import did not finish")).toBeVisible({
    timeout: 15_000,
  });
  expect(await db.listing.count({ where: { userId } })).toBe(100);

  await page.goto("/dashboard/imports?import_id=" + project);
  const copy = page.getByRole("button", { name: "Copy link", exact: true });
  await expect(copy).toHaveCount(0);
  await expect(excluded).not.toBeChecked();
  await confirmImport();
  await expect(copy).toBeVisible({ timeout: 15_000 });
  await publicImportPath(
    page.getByRole("link", { name: "View public catalog" }),
    userId,
  );
  expect(writes).toBe(3);
  const saved = await db.listing.findMany({
    where: { userId },
    select: { title: true },
  });
  expect(saved.map(({ title }) => title).sort()).toEqual(
    [
      "Seedling A",
      ...names.filter((name) => name !== "Nursery seedling 50"),
    ].sort(),
  );
  expect(
    await db.list.findMany({
      where: { userId },
      select: { title: true, _count: { select: { listings: true } } },
    }),
  ).toEqual([{ title: "Spring Sale", _count: { listings: 101 } }]);
  await expectCheckoutCount(request, 0);
});

test("Retry check recovers a named buyer link after the save and its first check both lose connection", async ({
  page,
  baseURL,
  request,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const slug = "dashboard-daylilies";
  const { review, userId } = await openMemberPlayground(page, baseURL, {
    slug,
  });
  await review.click();
  const publish = await expectPublishReview(page, 1);
  const garden = "Dashboard Daylilies";
  await page.getByLabel("Public garden name (optional)").fill(garden);

  let writes = 0;
  await page.route(
    "**/api/trpc/dashboardV2.listing.importRows**",
    async (route) => {
      writes++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await page.route(
        /\/api\/trpc\/.*dashboardV2\.listing\.importStatus/,
        (check) => check.abort(),
        { times: 1 },
      );
      await route.abort();
    },
  );
  await publish.click();
  const retry = page.getByRole("button", { name: "Retry check", exact: true });
  await expect(retry).toBeVisible({ timeout: 15000 });
  const view = page.getByRole("link", { name: "View public catalog" });
  await expect(view).toHaveCount(0);
  await retry.click();
  const link = await publicImportPath(view, slug);
  await expect(
    page.getByRole("button", { name: "Copy link", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Import did not finish")).toHaveCount(0);
  expect(writes).toBe(1);
  expect(await db.listing.count({ where: { userId } })).toBe(1);
  await expectCheckoutCount(request, 0);

  await page.context().clearCookies();
  await page
    .context()
    .addCookies([
      { name: "integration-auth", value: "anonymous", url: baseURL },
    ]);
  await page.goto(link);
  await expect(
    page.getByRole("heading", { name: garden, exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator("#listings")).toContainText("Seedling A");
});

test("existing Pro skips payment and can go back to Playground without duplicating listings", async ({
  request,
  browser,
  editListingDialog,
  page,
  baseURL,
}) => {
  const { region, getLink, signIn, review } = await openMemberPlayground(
    page,
    baseURL,
  );
  await setPlaygroundPrice(page, "Seedling A", "14");
  await expect(review).toBeEnabled();
  await expectMemberSavingHelp(page);
  await expect(region).not.toContainText(
    /Add to your catalog|publish|checkout/i,
  );
  await expect(region).not.toContainText(offerText);
  await expect(region).not.toContainText(MONTHLY_USD);
  await expect(region).not.toContainText(ANNUAL_USD);
  await expect(getLink).toHaveCount(0);
  await expect(signIn).toHaveCount(0);
  await page.context().setOffline(true);
  try {
    await review.click();
    await expect(region.getByRole("alert")).toContainText("Try again.");
    await expect(page).toHaveURL("/playground");
  } finally {
    await page.context().setOffline(false);
  }
  await review.click();
  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 15_000,
  });
  await expectCheckoutCount(request, 0);

  const member = await db.user.findUniqueOrThrow({
    where: { clerkUserId: importerUser.id },
    select: { id: true },
  });
  const view = page.getByRole("link", {
    name: "View public catalog",
    exact: true,
  });

  await expectPublishReview(page, 1);
  await chooseListings(page);
  await expect(
    page.getByRole("heading", { name: "1 listing is ready to import" }),
  ).toBeVisible();
  await page
    .getByLabel("Save together in a named list (optional)")
    .fill("Spring Sale");
  const importUrl = page.url();
  await page.getByRole("button", { name: "Import 1 listing" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(
    page.getByRole("heading", {
      name: "All ready listings are in your catalog",
      exact: true,
    }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByText("1 listing from this import", { exact: true }),
  ).toBeVisible();
  const publicCatalogPath = await publicImportPath(view, member.id);
  await expect(
    page.getByRole("button", { name: "Copy link", exact: true }),
  ).toBeVisible();

  // Returning to Playground and continuing again must not duplicate the listing.
  await page.goBack();
  await expect(page).toHaveURL(/\/playground$/);
  await review.click();
  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", {
      name: "All ready listings are in your catalog",
    }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByText("1 listing from this import", { exact: true }),
  ).toBeVisible();
  await expect(view).toHaveAttribute("href", publicCatalogPath);

  expect(await db.listing.count({ where: { userId: member.id } })).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/playground$/);
  await page.getByRole("button", { name: "Edit Seedling A" }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  await editor.getByLabel("Name", { exact: true }).fill("Seedling B");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await review.click();
  await expect(page).toHaveURL(importUrl);
  const original = await db.listing.findFirstOrThrow({
    where: { userId: member.id },
  });
  const edit = page.getByRole("link", {
    name: "Edit saved listing",
    exact: true,
  });
  await expect(edit).toHaveAttribute(
    "href",
    `/dashboard/listings?editing=${original.id}`,
  );
  await expect(
    page.getByText("Incoming Seedling B", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Import 1 listing" }),
  ).toHaveCount(0);
  await expect(view).toHaveAttribute("href", publicCatalogPath);
  expect(await db.listing.count({ where: { userId: member.id } })).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/playground$/);
  await addUnlinkedFlower(page, "Seedling C");
  await review.click();
  await expect(page).toHaveURL(importUrl);
  await expect(
    page.getByRole("checkbox", { name: "Include Seedling C" }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Include Seedling B" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Import 1 listing" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(
    page.getByText("2 listings from this import · 1 new this visit", {
      exact: true,
    }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(view).toHaveAttribute("href", publicCatalogPath);
  const where = { userId: member.id };
  const listings = {
    select: { title: true },
    orderBy: { title: "asc" as const },
  };
  const expected = [{ title: "Seedling A" }, { title: "Seedling C" }];
  expect(await db.listing.findMany({ where, ...listings })).toEqual(expected);
  expect(
    await db.list.findMany({ where, select: { title: true, listings } }),
  ).toEqual([{ title: "Spring Sale", listings: expected }]);
  const buyer = await browser.newPage({ baseURL });
  try {
    await buyer
      .context()
      .addCookies([
        { name: "integration-auth", value: "anonymous", url: baseURL! },
      ]);
    const listings = buyer.locator("#listings");
    await buyer.goto(publicCatalogPath);
    await expect(listings).toContainText("$14.00");
    await expect(listings).not.toContainText("Seedling B");
    const openDetails = async (title: string) => {
      const details = buyer.getByRole("link", {
        name: "View " + title,
        exact: true,
      });
      await expect(details).toHaveAttribute("href", /\?live=1$/);
      await details.click();
      await expect(
        buyer.getByRole("heading", { name: title + " from Daylily Catalog" }),
      ).toBeVisible();
      await expect(
        buyer
          .getByRole("link", { name: "Daylily Catalog", exact: true })
          .filter({ visible: true })
          .last(),
      ).toHaveAttribute("href", publicCatalogPath.split("#")[0]!);
    };
    await openDetails("Seedling A");
    await buyer
      .getByRole("button", { name: "Contact Seller", exact: true })
      .click();
    await expect(
      buyer.getByRole("dialog", { name: "Contact seller", exact: true }),
    ).toContainText("$14.00");
    await buyer.goto(publicCatalogPath);
    await edit.click();
    await editListingDialog.isReady();
    await expect(editListingDialog.titleInput).toHaveValue("Seedling A");
    await editListingDialog.fillTitle("Seedling B");
    await editListingDialog.fillPrice(24);
    await editListingDialog.saveAndClose();
    await buyer.reload();
    await expect(listings).toContainText("$24.00");
    await expect(listings).toContainText("Seedling B");
    await expect(listings).not.toContainText(/Seedling A|\$14\.00/);
    await openDetails("Seedling B");
    await buyer
      .getByRole("button", { name: "Contact Seller", exact: true })
      .click();
    await expect(buyer.getByRole("dialog")).toContainText("$24.00");
    await expect(buyer.getByRole("dialog")).not.toContainText(
      /Seedling A|\$14\.00/,
    );
    expect(await db.listing.count({ where })).toBe(2);
  } finally {
    await buyer.context().close();
  }
  await expectCheckoutCount(request, 0);
});

for (const change of ["signed out", "no longer Pro"] as const) {
  test(`Review for my catalog never starts checkout if the grower is ${change}`, async ({
    request,
    page,
    context,
    baseURL,
  }) => {
    const { review } = await openMemberPlayground(page, baseURL);
    await expect(review).toBeEnabled();
    const where = { clerkUserId: importerUser.id };
    if (change === "signed out") {
      await context.clearCookies({ name: "__session" });
      await context.addCookies([
        { name: "integration-auth", value: "anonymous", url: baseURL! },
      ]);
    } else {
      await db.user.update({ where, data: { stripeCustomerId: null } });
    }
    await review.click();
    if (change === "signed out") {
      await expect(page).toHaveURL(reviewSignInUrl);
      await page
        .getByRole("button", { name: "Sign in as importer@example.test" })
        .click();
      await expectPublishReview(page, 1);
      await expect(
        page.getByRole("list", { name: "Listing preview" }),
      ).toContainText("Seedling A");
    } else {
      await expect(
        page.getByRole("heading", { name: "Create 1 prepared listing" }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("dashboard-upgrade-to-pro")).toBeVisible();
    }
    await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/);
    await expectCheckoutCount(request, 0);
    expect(await db.listing.count({ where: { user: where } })).toBe(0);
  });
}

test("Publish with Pro sends a past-due member to Update billing without a new checkout", async ({
  page,
  request,
  baseURL,
}) => {
  await openMemberPlayground(page, baseURL, {
    stripeCustomerId: "cus_integration_playground_past_due",
  });
  await publishWithPro(page);
  await expect(page.getByTestId("dashboard-update-billing")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Create 1 prepared listing" }),
  ).toBeVisible();
  await expectCheckoutCount(request, 0);
});

test("a second paid account cannot publish the first account's checkout draft", async ({
  context,
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.route(checkoutUrl, (route) => route.continue());
  await page.goto("/playground");
  await addUnlinkedFlower(page, "Daybreak Seedling");
  await publishWithPro(page);
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });

  const other = await db.user.create({
    data: {
      clerkUserId: "user_integration_other",
      stripeCustomerId: "cus_integration_catalog_importer",
    },
  });
  try {
    await context.addCookies([
      { name: "integration-auth", value: "other-member", url: baseURL },
      { name: "__session", value: "integration-other", url: baseURL },
    ]);
    await page.getByRole("button", { name: "Pay" }).click();
    const expectWrongAccount = async () => {
      await expect(
        page.getByText("This import belongs to another account", {
          exact: true,
        }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByRole("button", { name: /^Publish \d/ }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("checkbox", { name: /^Include / }),
      ).toHaveCount(0);
      await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
    };
    await expectWrongAccount();
    await page.goto("/playground");
    await addUnlinkedFlower(page, "Other seedling");
    await playgroundOffer(page).review.click();
    await expectWrongAccount();
    await page.getByRole("button", { name: "Switch accounts" }).click();
    await page
      .getByRole("button", { name: "Sign in as importer@example.test" })
      .click();
    await expectPublishReview(page, 2);
    const listings = page.getByRole("list", { name: "Listing preview" });
    await expect(listings).toContainText("Daybreak Seedling");
    await expect(listings).toContainText("Other seedling");
    await expectCheckoutCount(request, 1);
    expect(await db.listing.count({ where: { userId: other.id } })).toBe(0);
  } finally {
    await db.user.delete({ where: { id: other.id } });
  }
});

test("a delayed Pro confirmation keeps the grower on the same checkout through account switching", async ({
  context,
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.route(checkoutUrl, (route) => route.continue());
  await page.goto("/playground");
  await addUnlinkedFlower(page, "Sunrise Seedling");
  await publishWithPro(page);
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });

  const checkout = (await (
    await request.get(`${provider}/__checkout`)
  ).json()) as {
    successUrl: string;
    metadata: { import_id: string };
  };
  expect(checkout.successUrl.startsWith(baseURL + "/subscribe/success?")).toBe(
    true,
  );
  await page.goto(checkout.successUrl);
  const retry = page.getByRole("link", { name: "Check again" });
  await expect(retry).toBeVisible();
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
  await page.getByRole("button", { name: "Switch accounts" }).click();
  await page
    .getByRole("button", { name: "Sign in as importer@example.test" })
    .click();
  await expect(page).toHaveURL(checkout.successUrl);
  await expect(retry).toBeVisible();

  const importPath = `/dashboard/imports?import_id=${checkout.metadata.import_id}`;
  await page.goto(importPath);
  const membership = page.getByRole("heading", {
    name: "Check your membership",
  });
  await expect(membership).toBeVisible();
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
  await page.goto("/playground");
  await publishWithPro(page);
  await expect(membership).toBeVisible();
  await expect(page).toHaveURL(importPath);
  await retry.click();
  await expect(page).toHaveURL(checkout.successUrl);
  await expect(retry).toBeVisible();
  await expectCheckoutCount(request, 1);

  // The provider confirms the original subscription after the first lookup.
  expect((await request.post(checkoutUrl, { maxRedirects: 0 })).status()).toBe(
    303,
  );
  await retry.click();
  await expectPublishReview(page, 1);
  await expect(
    page.getByRole("list", { name: "Listing preview" }),
  ).toContainText("Sunrise Seedling");
  await expect(
    page.locator("#dashboard-catalog-import-workflow"),
  ).toHaveAttribute(importAttribute, checkout.metadata.import_id);
  await expectCheckoutCount(request, 1);
});

async function changePlaygroundInAnotherTab(
  page: Page,
  baseURL: string,
  replacement: boolean,
) {
  const other = await page.context().newPage();
  await other.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL).origin
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  await other.goto("/playground");
  await resetPlayground(other);
  if (replacement) await addUnlinkedFlower(other, "Replacement seedling");
  await other.close();
}

test("a review in another tab cannot publish a replaced Playground list", async ({
  page,
  baseURL,
  request,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const { review, userId } = await openMemberPlayground(page, baseURL);
  await review.click();
  const publish = await expectPublishReview(page, 1);
  await changePlaygroundInAnotherTab(page, baseURL, true);
  await publish.click();
  await expect(page.getByText(/Your Playground catalog changed/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View public catalog" }),
  ).toHaveCount(0);
  expect(await db.listing.count({ where: { userId } })).toBe(0);
  await expectCheckoutCount(request, 0);
});

test("verification stops before payment when the Playground draft changed", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.route(checkoutUrl, (route) => route.continue());
  await page.goto("/playground");
  await addUnlinkedFlower(page, "Spring Bed");
  await publishWithPro(page);
  const verify = page.getByRole("button", {
    name: "Verify importer@example.test",
  });
  await expect(verify).toBeVisible();
  await changePlaygroundInAnotherTab(page, baseURL, true);
  await verify.click();
  await expectMissingPlayground(page);
  await expectCheckoutCount(request, 0);
  await page.getByRole("link", { name: "Open Playground" }).click();
  await expect(
    page.getByRole("button", { name: "Edit Replacement seedling" }),
  ).toBeVisible();
});

test("Sign in returns to Playground after Back, Reset and adding the same flower", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/playground");
  const { signIn, getLink, shareDialog } = playgroundOffer(page);
  await addLinkedCultivar(page, "Happy Returns");
  await signIn.click();
  await expect(page).toHaveURL(playgroundSignInUrl);
  await page.goBack();
  await resetPlayground(page);
  await addLinkedCultivar(page, "Happy Returns");
  const saved = await readPlaygroundStorage(page);
  await getLink.click();
  await shareDialog
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await signInToPlayground(page, baseURL);
  await expect(getLink).toBeEnabled();
  await expect(signIn).toHaveCount(0);
  expect(await readPlaygroundStorage(page)).toEqual(saved);
  await expectCheckoutCount(request, 0);
  await page.goto("/catalog-importer");
  await expect(
    page.getByRole("button", { name: "Use sample catalog" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Prepare", exact: true }),
  ).toBeDisabled();
});

test("a guest can retry from the catalog if the account check fails at Publish", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.goto("/playground");
  await addUnlinkedFlower(page, "Spring Seedling");
  const { getLink, region, shareDialog, publish } = playgroundOffer(page);
  await getLink.click();
  await context.setOffline(true);
  try {
    await publish.click();
    await expect(shareDialog).toHaveCount(0);
    await expect(region.getByRole("alert")).toContainText("Try again.");
    await expect(getLink).toBeEnabled();
    await expect(page).toHaveURL("/playground");
  } finally {
    await context.setOffline(false);
  }
  await publishWithPro(page);
  await expect(
    page.getByRole("heading", { name: "Verify your email to continue." }),
  ).toBeVisible({ timeout: 15_000 });
  await expectCheckoutCount(request, 0);
});

test("a failed cultivar lookup blocks publishing but not Sign in", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.goto("/playground");
  await addLinkedCultivar(page, "Happy Returns");
  const saved = await readPlaygroundStorage(page);
  const path = "**/api/v1/cultivars/match";
  await page.route(path, (route) => route.abort("failed"));
  await page.reload();
  await expect(page.getByText("Could not load cultivar details")).toBeVisible();
  const { signIn, getLink } = playgroundOffer(page);
  await expect(getLink).toBeDisabled();
  await expect(signIn).toBeEnabled();
  await page.unroute(path);
  await signIn.click();
  await signInToPlayground(page, baseURL);
  expect(await readPlaygroundStorage(page)).toEqual(saved);
  await expectCheckoutCount(request, 0);
});

test("Imports checks the current Playground links before offering publication", async ({
  page,
  baseURL,
  request,
}) => {
  const { userId } = await openMemberPlayground(page, baseURL);
  await addLinkedCultivar(page, "Happy Returns");
  await page.goto("/dashboard/imports");
  const path = "**/api/v1/cultivars/match";
  await page.route(path, (route) => route.abort("failed"));
  await page
    .getByRole("button", { name: "Import from Playground · 2 listings" })
    .click();
  await expect(page.getByText(/Nothing was published/)).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: /^Publish \d/ })).toHaveCount(
    0,
  );
  await expect(page.getByRole("checkbox", { name: /^Include / })).toHaveCount(
    0,
  );
  await page.unroute(path);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expectPublishReview(page, 2);
  const listings = page.getByRole("list", { name: "Listing preview" });
  await expect(listings).toContainText("Happy Returns");
  await expect(listings).toContainText("Seedling A");
  expect(await db.listing.count({ where: { userId } })).toBe(0);
  await expectCheckoutCount(request, 0);
});

test("Reset gives a new Playground list its own checkout ID even if the name is the same", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.goto("/playground");
  await addUnlinkedFlower(page, "Spring Seedling");
  await publishWithPro(page);
  const verify = page.getByRole("button", {
    name: "Verify importer@example.test",
  });
  await expect(verify).toBeVisible();
  const original = new URL(page.url()).searchParams.get("import_id");
  expect(original).toMatch(/^playground-/);
  await page.goBack();
  await resetPlayground(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit Spring Seedling" }),
  ).toBeVisible();
  await resetPlayground(page);
  await addUnlinkedFlower(page, "Spring Seedling");
  await publishWithPro(page);
  await expect(verify).toBeVisible();
  const next = new URL(page.url()).searchParams.get("import_id");
  expect(next).toMatch(/^playground-/);
  expect(next).not.toBe(original);
  await expectCheckoutCount(request, 0);
});

test("a reset while checkout opens stops the redirect to payment", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.goto("/playground");
  await addUnlinkedFlower(page, "Spring Seedling");
  const other = await context.newPage();
  await other.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL).origin
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  await other.goto("/playground");
  const options = await openCatalogOptions(other);
  await options
    .getByRole("menuitem", { name: "Reset catalog", exact: true })
    .click();
  await expect(other.getByRole("dialog")).toBeVisible();
  await addUnlinkedFlower(page, "Autumn Seedling");
  await expect(other.getByRole("dialog")).toHaveCount(0);
  await expect(
    other.getByRole("button", { name: "Edit Autumn Seedling" }),
  ).toBeVisible();

  await page.route(
    "**/api/trpc/*catalogImporter.createSignedInCheckout*",
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await resetPlayground(other);
      await route.fulfill({ response });
    },
  );
  await publishWithPro(page);
  await expectMissingPlayground(page);
  await expectCheckoutCount(request, 1);
  await other.close();
});

test("signing back in to review listings does not use a replacement from another tab", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const { review } = await openMemberPlayground(page, baseURL);
  await expect(review).toBeEnabled();
  await context.clearCookies({ name: "__session" });
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await review.click();
  await expect(page).toHaveURL(reviewSignInUrl);
  await changePlaygroundInAnotherTab(page, baseURL, true);
  await page
    .getByRole("button", { name: "Sign in as importer@example.test" })
    .click();
  await expectMissingPlayground(page);
  await expectCheckoutCount(request, 0);
});

for (const replacement of [false, true]) {
  test(`checkout recovers from a ${replacement ? "different" : "missing"} browser draft without publishing or paying again`, async ({
    context,
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    if (!baseURL) throw new Error("Integration baseURL is required.");
    await context.addCookies([
      { name: "integration-auth", value: "importer", url: baseURL },
      { name: "__session", value: "integration-importer", url: baseURL },
    ]);
    await page.route(checkoutUrl, (route) => route.continue());
    await page.goto("/playground");
    await addUnlinkedFlower(page, "Copper Ridge Seedling");
    await publishWithPro(page);
    await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });

    await changePlaygroundInAnotherTab(page, baseURL, replacement);
    await page.getByRole("button", { name: "Pay" }).click();
    await expectMissingPlayground(page);
    await page.getByRole("link", { name: "Open Playground" }).click();
    const name = replacement ? "Replacement seedling" : "New seedling";
    if (!replacement) {
      expect(await readPlaygroundStorage(page)).toEqual([]);
      await addUnlinkedFlower(page, name);
    }
    await expect(
      page.getByRole("button", { name: `Edit ${name}` }),
    ).toBeVisible();
    await playgroundOffer(page).review.click();
    await expectPublishReview(page, 1);
    const listings = page.getByRole("list", { name: "Listing preview" });
    await expect(listings).toContainText(name);
    await expect(listings).not.toContainText("Copper Ridge Seedling");
    await expectCheckoutCount(request, 1);
    expect(
      await db.listing.count({
        where: { user: { clerkUserId: importerUser.id } },
      }),
    ).toBe(0);
  });
}

test("a separate spreadsheet survives Playground reset, sign-in, checkout, editing and publication", async ({
  context,
  request,
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.route(checkoutUrl, (route) => route.continue());
  await page.goto("/catalog-importer");
  await page.locator('input[type="file"]').setInputFiles({
    name: "separate.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,price\nBela Lugosi,32.95"),
  });
  await page.getByRole("button", { name: "Build catalog preview" }).click();
  await expect(
    page.getByRole("heading", { name: "Your catalog preview" }),
  ).toBeVisible();
  const spreadsheetId = await page
    .locator("#catalog-importer-workbench")
    .getAttribute(importAttribute);
  if (!spreadsheetId) throw new Error("Missing spreadsheet import ID.");

  await page.goto("/playground");
  await addUnlinkedFlower(page, "Seedling Guard Check");
  await resetPlayground(page);
  await addUnlinkedFlower(page, "Seedling Guard Check");
  const { signIn, review } = playgroundOffer(page);
  await signIn.click();
  await signInToPlayground(page, baseURL);
  await expect(signIn).toHaveCount(0);
  await expectCheckoutCount(request, 0);
  await publishWithPro(page);
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await page.getByRole("button", { name: "Pay" }).click();
  await expectPublishReview(page, 1);
  const reviewUrl = page.url();
  await page.getByRole("link", { name: "Edit in Playground" }).click();
  await expect(page).toHaveURL("/playground");
  await setPlaygroundPrice(page, "Seedling Guard Check", "16.50");
  await review.click();
  const publishListing = await expectPublishReview(page, 1);
  await expect(page).toHaveURL(reviewUrl);
  const preview = page.getByRole("list", { name: "Listing preview" });
  await expect(preview).toContainText("$16.50");
  await expect(preview).not.toContainText("Bela Lugosi");
  await publishListing.click();
  await expect(
    page.getByRole("heading", { name: "Your catalog is live" }),
  ).toBeVisible({ timeout: 15_000 });
  const member = await db.user.findUniqueOrThrow({
    where: { clerkUserId: importerUser.id },
    select: { id: true },
  });
  const view = page.getByRole("link", { name: "View public catalog" });
  const buyerPath = await publicImportPath(view, member.id);
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
  expect(
    await db.listing.findMany({
      where: { userId: member.id },
      select: { title: true, price: true },
    }),
  ).toEqual([{ title: "Seedling Guard Check", price: 16.5 }]);

  const spreadsheet = page.getByRole("checkbox", {
    name: "Include Bela Lugosi",
  });
  const fromPlayground = page.getByRole("button", {
    name: /Import from Playground/,
  });
  await page.goto("/dashboard/imports");
  await expect(
    page.locator("#dashboard-catalog-import-workflow"),
  ).toHaveAttribute(importAttribute, spreadsheetId);
  await expect(spreadsheet).toBeChecked();
  await expect(page.getByText("$32.95", { exact: true })).toBeVisible();
  await fromPlayground.click();
  await expect(page).toHaveURL(reviewUrl);
  await expect(view).toHaveAttribute("href", buyerPath);
  await expect(page.getByRole("button", { name: /^Publish \d/ })).toHaveCount(
    0,
  );
  await page.goto("/playground");
  await resetPlayground(page);
  await page.goto("/dashboard/imports");
  await expect(spreadsheet).toBeChecked();
  await expect(fromPlayground).toHaveCount(0);
  await expectCheckoutCount(request, 1);
});

for (const action of [
  "offer click",
  "Forward",
  "Reset then Forward",
] as const) {
  test(`Playground checks membership on ${action} after payment in another tab`, async ({
    context,
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    if (!baseURL) throw new Error("Integration baseURL is required.");
    await context.addCookies([
      { name: "integration-auth", value: "importer", url: baseURL },
      { name: "__session", value: "integration-importer", url: baseURL },
    ]);
    await page.goto("/playground");
    await addUnlinkedFlower(page, "Spring Seedling");
    const { getLink, publish, signIn, review } = playgroundOffer(page);
    await expect(getLink).toBeEnabled();
    await expect(signIn).toHaveCount(0);
    await expectCheckoutCount(request, 0);

    const paying = await context.newPage();
    await paying.bringToFront();
    await paying.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.origin === new URL(baseURL).origin || url.href === checkoutUrl
        ? route.continue()
        : route.abort("blockedbyclient");
    });
    await paying.goto("/playground");
    await publishWithPro(paying);
    await expect(paying).toHaveURL(checkoutUrl, { timeout: 15_000 });

    await page.bringToFront();
    if (action === "Reset then Forward") {
      await page.route(checkoutUrl, (route) => route.continue());
      await publishWithPro(page);
      await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
      await page.getByRole("link", { name: "Cancel" }).click();
      await expect(page).toHaveURL("/playground");
    }
    const cancelUrl = await paying
      .getByRole("link", { name: "Cancel" })
      .getAttribute("href");
    if (!cancelUrl) throw new Error("Missing checkout cancel URL.");
    const projectId = new URL(cancelUrl).searchParams.get("import_id");
    if (!projectId?.startsWith("playground-"))
      throw new Error("Missing import ID.");
    const reviewPath = `/dashboard/imports?import_id=${projectId}`;
    await page.goto(reviewPath);
    await expect(page.getByTestId("dashboard-upgrade-to-pro")).toBeVisible({
      timeout: 15_000,
    });
    await page.goBack();
    await expect(getLink).toBeEnabled();
    if (action === "offer click") {
      await getLink.click();
      await expect(publish).toBeEnabled();
    }
    if (action === "Reset then Forward") await resetPlayground(page);

    await paying.bringToFront();
    await paying.getByRole("button", { name: "Pay" }).click();
    const checkReview = async (tab: Page) => {
      await expect(tab).toHaveURL(reviewPath, { timeout: 15_000 });
      if (action === "Reset then Forward") {
        await expectMissingPlayground(tab);
      } else {
        await expectPublishReview(tab, 1);
        await expect(
          tab.getByRole("list", { name: "Listing preview" }),
        ).toContainText("Spring Seedling");
        await expect(
          tab.locator("#dashboard-catalog-import-workflow"),
        ).toHaveAttribute(importAttribute, projectId);
        await expect(tab.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(
          0,
        );
      }
    };
    await checkReview(paying);
    await paying.close();

    if (action !== "offer click") {
      await page.goForward();
    } else {
      await page.bringToFront();
      // Headless Chromium can keep both tabs visible throughout payment.
      const [membership] = await Promise.all([
        page.waitForResponse("**/api/catalog-importer/viewer-state"),
        publish.or(review).click(),
      ]);
      expect(await membership.json()).toMatchObject({ viewerState: "pro" });
    }
    await checkReview(page);
    await expectCheckoutCount(request, action === "Reset then Forward" ? 2 : 1);
    expect(
      await db.listing.count({
        where: { user: { clerkUserId: importerUser.id } },
      }),
    ).toBe(0);
  });
}

test("a different grower cannot pay for a review saved by a Pro account", async ({
  page,
  baseURL,
  context,
  request,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const { review, userId } = await openMemberPlayground(page, baseURL);
  await review.click();
  await (await expectPublishReview(page, 1)).click();
  await expect(
    page.getByRole("heading", { name: "Your catalog is live" }),
  ).toBeVisible({ timeout: 15_000 });
  const other = await db.user.create({
    data: { clerkUserId: "user_integration_other" },
  });
  try {
    await context.addCookies([
      { name: "integration-auth", value: "other-member", url: baseURL },
      { name: "__session", value: "integration-other", url: baseURL },
    ]);
    await page.goto("/playground");
    await addUnlinkedFlower(page, "Another seedling");
    await publishWithPro(page);
    await expect(
      page.getByText("This import belongs to another account", { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expectCheckoutCount(request, 0);
    expect(await db.listing.count({ where: { userId } })).toBe(1);
    expect(await db.listing.count({ where: { userId: other.id } })).toBe(0);
  } finally {
    await db.user.delete({ where: { id: other.id } });
  }
});

test("blocked review storage stops checkout before payment", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await page.goto("/playground");
  await addUnlinkedFlower(page, "First Seedling");
  await publishWithPro(page);
  await expect(page.getByText("Checkout could not open")).toBeVisible({
    timeout: 15_000,
  });
  await expectCheckoutCount(request, 0);
  expect(await readPlaygroundStorage(page)).toHaveLength(1);
});

test("a deleted list can be reviewed again without losing Playground or duplicating published flowers", async ({
  page,
  baseURL,
  request,
}) => {
  const { review, userId } = await openMemberPlayground(page, baseURL);
  await page.getByRole("button", { name: "Edit Seedling A" }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  await editor.getByRole("combobox", { name: "Lists" }).click();
  await page
    .getByRole("combobox", { name: "Find or create a list" })
    .fill("Spring Sale");
  await page.getByRole("option", { name: /Create “Spring Sale”/ }).click();
  await page.keyboard.press("Escape");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  const before = await readPlaygroundStorage(page);
  await review.click();
  await (await expectPublishReview(page, 1)).click();
  await expect(
    page.getByRole("heading", { name: "Your catalog is live" }),
  ).toBeVisible({ timeout: 15_000 });
  const original = page.url();
  expect(
    await db.list.deleteMany({ where: { userId, title: "Spring Sale" } }),
  ).toEqual({ count: 1 });
  await page.reload();
  await page.getByRole("button", { name: "Start a new review" }).click();
  await expect(page).not.toHaveURL(original);
  await expect(
    page.getByText("Seedling A", { exact: true }).first(),
  ).toBeVisible();
  expect(await readPlaygroundStorage(page)).toEqual(before);
  expect(await db.listing.count({ where: { userId } })).toBe(1);
  await expectCheckoutCount(request, 0);
});

test("a Pro member can save a club list and print a filtered sale card without publishing", async ({
  page,
  baseURL,
  request,
}) => {
  test.setTimeout(60_000);
  const { userId, review } = await openMemberPlayground(page, baseURL);
  await expect(review).toBeEnabled();
  const existing = await db.listing.create({
    data: {
      userId,
      title: "Club Flower",
      slug: "club-flower",
      price: 37,
      privateNote: "Keep for spring",
      lists: { create: { userId, title: "Club sale" } },
    },
    include: { lists: true },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const saleName = "Club Flower (Double fan)";
  await checkPlaygroundCsv(
    page,
    `Name,Price,Lists,Private note,Description,Cultivar reference ID\n${saleName},12,Club sale,East bed,Local pickup,playground-handoff-club-flower`,
  );
  await page.getByRole("button", { name: "Add 1 flower", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Temporary list (2)" }),
  ).toBeVisible();
  await page.reload();
  await expect(review).toBeEnabled();
  const preview = page.getByRole("region", {
    name: "Playground catalog preview",
  });
  await expectMemberSavingHelp(page);
  const salesOffer =
    /upgrade|publish|sell your|get my catalog link|checkout|\/month|\/year|Sign in/i;
  await expect(page.getByRole("main")).not.toContainText(salesOffer);
  const spreadsheet = await downloadPlaygroundSpreadsheet(page);
  const [sheet] = await readExcelFile(await spreadsheet.path());
  const row = sheet!.data.find((row) => row[0] === saleName)!;
  const header = sheet!.data[0]!;
  expect(row[header.indexOf("Registered name")]).toBe("Club Flower");
  expect(row[header.indexOf("Lists")]).toBe("Club sale");
  expect(row[header.indexOf("Scape height (in)")]).toBe(27);
  expect(row).toContain("East bed");
  await preview
    .getByRole("button", { name: "Search and filters", exact: true })
    .click();
  const search = preview.getByPlaceholder("Search listings...");
  await search.fill("Club Flower");
  const printOne = preview.getByRole("button", {
    name: "Print 1 card",
    exact: true,
  });
  await expect(printOne).toBeEnabled();

  const buyer = await showBuyerView(page, 1);
  await expect(page.getByRole("main")).not.toContainText(salesOffer);
  await expect(
    page.getByRole("button", { name: /^Review .*for my catalog$/ }),
  ).toBeHidden();
  await expect(buyer.getByRole("heading", { name: "Seedling A" })).toHaveCount(
    0,
  );
  await expect(buyer).toContainText("$12.00");
  await expect(buyer).not.toContainText(/East bed|Keep for spring|\$37/);
  await buyer.getByRole("button", { name: `Add ${saleName} to cart` }).click();
  const cart = await openBuyerRequest(page, 1);
  await expect(cart).toContainText(/Estimated subtotal:\s*\$12\.00/);
  await expect(cart).not.toContainText(salesOffer);
  await cart.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await expect(search).toHaveValue("Club Flower");
  await expect(
    page.getByRole("button", { name: "Review 1 for my catalog", exact: true }),
  ).toBeEnabled();
  await printOne.click();
  const print = page.getByRole("region", { name: "Printable cards" });
  await expect(print.getByAltText("First page preview")).toBeVisible({
    timeout: 15000,
  });
  const download = page.waitForEvent("download");
  await print.getByRole("link", { name: "Download PDF", exact: true }).click();
  const pdf = await readFile(await (await download).path());
  expect(pdf.toString("latin1")).toContain("/Subtype /Image");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: true });
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(1);
    const card = await document.getPage(1);
    const { items } = await card.getTextContent();
    const text = items.map((item) => ("str" in item ? item.str : "")).join(" ");
    expect(text).toContain(saleName);
    const { width, height } = card.getViewport({ scale: 1 });
    const topRight = items.filter(
      (item) =>
        "str" in item &&
        item.transform[4] > width / 2 &&
        item.transform[5] > height / 2,
    );
    expect(topRight).toContainEqual(expect.objectContaining({ str: "$12.00" }));
    const bottomLeft = items.filter(
      (item) =>
        "str" in item &&
        item.transform[4] + item.width < width / 2 &&
        item.transform[5] < height / 2,
    );
    expect(bottomLeft).toContainEqual(
      expect.objectContaining({ str: "Local pickup" }),
    );
    expect(text).not.toMatch(/East bed|Keep for spring|Seedling A/);
  } finally {
    await task.destroy();
  }
  await print.getByRole("button", { name: "Close printable cards" }).click();
  await page.goto("/dashboard/imports");
  await expect(
    page.getByRole("button", { name: "Import from Playground · 2 listings" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open Playground" }).click();
  await expect(review).toBeEnabled();
  await resetPlayground(page);
  await page.goto("/dashboard/imports");
  await expect(
    page.getByRole("button", { name: /Import from Playground/ }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Open Playground" }).click();
  await expect(page).toHaveURL("/playground");
  await expect(page.getByRole("tab", { name: "Upload file" })).toBeVisible();
  await expectCheckoutCount(request, 0);
  expect(
    await db.listing.findMany({ where: { userId }, include: { lists: true } }),
  ).toEqual([existing]);
  expect(await db.list.findMany({ where: { userId } })).toEqual(existing.lists);
});

test("a Pro member can return to their list if review cannot check membership", async ({
  page,
  baseURL,
  request,
}) => {
  const { review, userId } = await openMemberPlayground(page, baseURL);
  await expect(review).toBeEnabled();
  const subscription = "**/api/trpc/*stripe.getSubscription*";
  await page.route(subscription, (route) => route.abort("failed"));
  await review.click();
  await expect(
    page.getByRole("heading", { name: "Check your membership" }),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(
    /pay again|upgrade to pro/i,
  );
  await expect(page.getByRole("link", { name: "Check again" })).toHaveAttribute(
    "href",
    /^\/dashboard\/imports\?import_id=playground-/,
  );
  await page.unroute(subscription);
  await page.getByRole("link", { name: "Back to Playground" }).click();
  await expect(
    page.getByRole("heading", { name: "Temporary list (1)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit Seedling A" }),
  ).toBeVisible();
  await expectCheckoutCount(request, 0);
  expect(await db.listing.count({ where: { userId } })).toBe(0);
});
