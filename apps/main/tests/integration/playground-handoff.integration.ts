import { publicImportPath } from "./public-import-path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import type { APIRequestContext, Page } from "@playwright/test";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { expect, test } from "./fixtures";
import { importerUser } from "./importer-user";
import {
  checkPlaygroundCsv,
  uploadPlaygroundCsv,
  installPlaygroundSearchFixture,
} from "./playground-spreadsheet";

const pitch = "Sell your daylilies with one link";
const benefit =
  "Buyers pick daylilies from your catalog and email you their list.";
const { MONTHLY_USD, ANNUAL_USD } = SUBSCRIPTION_CONFIG.OFFER;
const provider = process.env.INTEGRATION_PROVIDER_URL!;
const checkoutUrl = `${provider}/checkout`;
const signInUrl =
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
  return {
    region,
    publish: region.getByRole("button", {
      name: "Publish with Pro",
      exact: true,
    }),
    signIn: region.getByRole("button", { name: "Sign in", exact: true }),
    review: region.getByRole("button", {
      name: "Review listings",
      exact: true,
    }),
  };
}

const cultivars = [
  { id: "playground-handoff-happy-returns", name: "Happy Returns" },
  { id: "playground-handoff-bela-lugosi", name: "Bela Lugosi" },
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
  for (const { id, name } of cultivars) {
    await db.cultivarReference.create({
      data: {
        id,
        normalizedName: name.toLowerCase(),
        v2AhsCultivar: {
          create: {
            id: `${id}-v2`,
            link_normalized_name: name.toLowerCase(),
            post_title: name,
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

  const { region, publish, signIn } = playgroundOffer(page);
  await expect(
    page.locator(".ph-no-capture[data-sentry-mask]").getByRole("button", {
      name: "Edit North Bed Seedling 42",
    }),
  ).toBeVisible();
  await expect(publish).toBeEnabled();
  await expect(signIn).toBeEnabled();
  await expect(region).toContainText(pitch);
  await expect(region).toContainText(benefit);
  await expect(region).toContainText(
    `${MONTHLY_USD}/month or ${ANNUAL_USD}/year`,
  );
  await expect(
    region.getByText(/prefill the list “Spring Sale”/),
  ).toBeVisible();
  expect((await request.get(checkoutUrl)).status()).toBe(404);
  await publish.click();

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
  await expect(publish).toBeEnabled();
  await expect(signIn).toHaveCount(0);
  await expect(region).toContainText(pitch);
  await expectCheckoutCount(request, 1);
  await publish.click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await expect(cancel).toHaveAttribute("href", cancelUrl);
  await expectCheckoutCount(request, 2);
  await page.getByRole("button", { name: "Pay" }).click();

  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", { name: "2 listings are ready to import" }),
  ).toBeVisible({ timeout: 15_000 });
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
  const gardenField = dialog.getByLabel("Garden name (optional)");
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
  const { region, publish } = playgroundOffer(page);
  const open = region.getByRole("button", { name: "Preview as buyer" });
  const preview = page.getByRole("dialog", { name: "Buyer preview" });
  const cartButtons = preview.getByRole("button", { name: /^Add .+ to cart$/ });
  await expect(publish).toBeEnabled();
  await open.click();
  await expect(preview.getByText("Happy Returns")).toBeVisible();
  await expect(cartButtons).toHaveCount(0);
  await expect(preview).toContainText(/add a price/i);
  await preview.getByRole("button", { name: "Back to catalog" }).click();
  await expect(open).toBeFocused();
  const price = { name: "Price for Bela Lugosi" };
  await page.getByRole("button", price).click();
  const input = page.getByRole("spinbutton", price);
  await input.fill("0");
  await input.press("Enter");
  await expect(region).toContainText("priced");
  await open.click();
  await expect(cartButtons).toHaveCount(1);
  await preview
    .getByRole("button", { name: "Add Bela Lugosi to cart" })
    .click();
  await preview.getByRole("button", { name: "View request (1)" }).click();
  await expect(
    preview.getByText("$0.00", { exact: true }).last(),
  ).toBeVisible();
  await expect(preview).not.toContainText("Happy Returns");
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
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  const original = await readPlaygroundStorage(page);
  expect(original).toHaveLength(2);
  await page.getByRole("button", { name: "Preview as buyer" }).click();
  const preview = page.getByRole("dialog", { name: "Buyer preview" });
  await expect(preview).not.toContainText(/West bed|East bed|A1|B1/);
  await expect(preview).toContainText("Single fan");
  const press = async (name: string) =>
    preview.getByRole("button", { name, exact: true }).click();
  await press("Add Happy Returns to cart");
  await press("Add Bela Lugosi to cart");
  const requestButton = preview.getByRole("button", {
    name: "View request (2)",
  });
  await expect(requestButton).toBeInViewport({ ratio: 1 });
  await requestButton.click();
  await expect(preview.getByText("$24.00", { exact: true })).toBeVisible();
  await press("Increase quantity for Happy Returns");
  await expect(preview).toContainText("$32.00");
  await press("Remove Bela Lugosi from cart");
  await expect(preview).not.toContainText("Bela Lugosi");
  await expect(preview.locator("input, textarea, form")).toHaveCount(0);
  const publish = preview.getByRole("button", { name: "Publish with Pro" });
  await expect(publish).toBeInViewport({ ratio: 1 });
  await expect(
    preview.getByText("After checkout, choose what to publish."),
  ).toBeInViewport({ ratio: 1 });
  await expectCheckoutCount(request, 0);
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
  await page.getByRole("button", { name: "Add ready", exact: true }).click();

  const { region, signIn } = playgroundOffer(page);
  await region
    .getByRole("button", { name: "Preview as buyer", exact: true })
    .click();
  const preview = page.getByRole("dialog", {
    name: "Buyer preview",
    exact: true,
  });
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
  await preview.getByRole("button", { name: "Close", exact: true }).click();

  await signIn.click();
  await page
    .getByRole("button", {
      name: "Sign in as importer@example.test",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("checkbox", { name: "Include Happy Returns", exact: true }),
  ).toBeChecked({ timeout: 15_000 });
  await page
    .getByRole("button", { name: "Import 1 listing", exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Import listings", exact: true })
    .click();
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
  await expect(fan).toHaveText("Download only");
  await fan.click();
  await page.getByRole("option", { name: "Add to description" }).click();
  await input.getByRole("button", { name: "Check names", exact: true }).click();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your catalog (5)" }),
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
  await page.getByRole("button", { name: "Add ready" }).click();
  await review.click();
  await page
    .getByLabel("Save together in a named list (optional)")
    .fill("Spring Sale");
  const project = new URL(page.url()).searchParams.get("import_id");
  await page.getByRole("button", { name: /^Select all \d+$/ }).click();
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
  await page.getByRole("button", { name: "Import 1 listing" }).click();
  const garden = "Dashboard Daylilies";
  await page.getByLabel("Garden name (optional)").fill(garden);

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
  await page
    .getByRole("button", { name: "Import listings", exact: true })
    .click();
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
  const { region, publish, signIn, review } = await openMemberPlayground(
    page,
    baseURL,
  );
  const price = { name: "Price for Seedling A", exact: true };
  await page.getByRole("button", price).click();
  await page.getByRole("spinbutton", price).fill("14");
  await page.getByRole("spinbutton", price).press("Enter");
  await expect(review).toBeEnabled();
  await expect(region).toContainText("Add to your catalog");
  await expect(region).not.toContainText(pitch);
  await expect(region).not.toContainText(benefit);
  await expect(region).not.toContainText(MONTHLY_USD);
  await expect(region).not.toContainText(ANNUAL_USD);
  await expect(publish).toHaveCount(0);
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

  await expect(
    page.getByRole("heading", { name: "1 listing is ready to import" }),
  ).toBeVisible({ timeout: 15_000 });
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
  const changes = page.getByRole("button", {
    name: "Review changes",
    exact: true,
  });
  await expect(page.getByRole("alertdialog")).toContainText(
    "Saved listings won’t change",
  );
  await changes.click();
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
  await changes.click();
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
  test(`Review listings never starts checkout if the grower is ${change}`, async ({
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
      await expect(page).toHaveURL(signInUrl);
      await page
        .getByRole("button", { name: "Sign in as importer@example.test" })
        .click();
      await expect(
        page.getByRole("checkbox", { name: "Include Seedling A" }),
      ).toBeVisible({ timeout: 15_000 });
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
  const { publish } = await openMemberPlayground(page, baseURL, {
    stripeCustomerId: "cus_integration_playground_past_due",
  });
  await publish.click();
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
  await playgroundOffer(page).publish.click();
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
    await expect(
      page.getByText("This import belongs to another account", { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("checkbox", { name: /^Include / })).toHaveCount(
      0,
    );
    await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
    await page.goto("/playground");
    await addUnlinkedFlower(page, "Other seedling");
    await playgroundOffer(page).review.click();
    await page
      .getByRole("button", { name: "Review changes", exact: true })
      .click();
    await expect(
      page.getByText("This import belongs to another account", { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Switch accounts" }).click();
    await page
      .getByRole("button", { name: "Sign in as importer@example.test" })
      .click();
    await expect(
      page.getByRole("checkbox", { name: "Include Daybreak Seedling" }),
    ).toBeChecked({ timeout: 15_000 });
    await expect(
      page.getByRole("checkbox", { name: "Include Other seedling" }),
    ).toHaveCount(0);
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
  await playgroundOffer(page).publish.click();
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

  await page.goto("/dashboard/imports");
  await expect(
    page.getByRole("heading", { name: "Check your membership" }),
  ).toBeVisible();
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
  await page.goto("/playground");
  await playgroundOffer(page).publish.click();
  await expect(page).toHaveURL(checkout.successUrl);
  await expect(retry).toBeVisible();
  await expectCheckoutCount(request, 1);

  // The provider confirms the original subscription after the first lookup.
  expect((await request.post(checkoutUrl, { maxRedirects: 0 })).status()).toBe(
    303,
  );
  await retry.click();
  await expect(
    page.getByRole("checkbox", { name: "Include Sunrise Seedling" }),
  ).toBeChecked({ timeout: 15_000 });
  await expect(
    page.locator("#dashboard-catalog-import-workflow"),
  ).toHaveAttribute(importAttribute, checkout.metadata.import_id);
  await expectCheckoutCount(request, 1);
});

async function changeDraftInAnotherTab(
  page: Page,
  baseURL: string,
  replacement: boolean,
) {
  const builder = await page.context().newPage();
  await builder.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL).origin
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  await builder.goto("/catalog-importer");
  await builder.getByRole("button", { name: "Start", exact: true }).click();
  const clear = { name: "Clear local progress", exact: true };
  await builder.getByRole("button", clear).click();
  await builder.getByRole("alertdialog").getByRole("button", clear).click();
  const sample = builder.getByRole("button", { name: "Use sample catalog" });
  await expect(sample).toBeVisible();
  if (replacement) {
    await sample.click();
    await expect(builder.getByText("Sample daylily catalog.csv")).toBeVisible();
  }
  await builder.close();
}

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
  await playgroundOffer(page).publish.click();
  const verify = page.getByRole("button", {
    name: "Verify importer@example.test",
  });
  await expect(verify).toBeVisible();
  await changeDraftInAnotherTab(page, baseURL, true);
  await verify.click();
  await expect(
    page.getByRole("heading", { name: "This browser has a different draft" }),
  ).toBeVisible({ timeout: 15_000 });
  await expectCheckoutCount(request, 0);
  await page.getByRole("link", { name: "Open Playground" }).click();
  await expect(
    page.getByRole("button", { name: "Edit Spring Bed" }),
  ).toBeVisible();
});

test("sign-in does not offer the draft that replaced a Playground list in another tab", async ({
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
  await addUnlinkedFlower(page, "Copper Ridge Seedling");
  await playgroundOffer(page).signIn.click();
  await expect(page).toHaveURL(signInUrl);
  await changeDraftInAnotherTab(page, baseURL, true);
  await page
    .getByRole("button", { name: "Sign in as importer@example.test" })
    .click();
  await expect(
    page.getByRole("heading", { name: "This browser has a different draft" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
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
    const saved = await readPlaygroundStorage(page);
    await playgroundOffer(page).publish.click();
    await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });

    await changeDraftInAnotherTab(page, baseURL, replacement);
    await page.getByRole("button", { name: "Pay" }).click();
    await expect(
      page.getByRole("heading", {
        name: replacement
          ? "This browser has a different draft"
          : "Find your Playground list",
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("checkbox", { name: /^Include / })).toHaveCount(
      0,
    );
    await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
    await page.getByRole("link", { name: "Open Playground" }).click();
    const review = playgroundOffer(page).review;
    await expect(review).toBeVisible({ timeout: 15_000 });
    expect(await readPlaygroundStorage(page)).toEqual(saved);
    await review.click();
    if (replacement) {
      await expect(
        page.getByText(/Sample daylily catalog[.]csv/),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Replace draft and continue" })
        .click();
    }
    await expect(
      page.getByRole("checkbox", { name: "Include Copper Ridge Seedling" }),
    ).toBeChecked({ timeout: 15_000 });
    await expectCheckoutCount(request, 1);
    expect(
      await db.listing.count({
        where: { user: { clerkUserId: importerUser.id } },
      }),
    ).toBe(0);
  });
}

test("prevents silent overwrite of an unrelated importer draft and supports sign-in handoff", async ({
  context,
  request,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);

  // Create an unrelated importer draft in /catalog-importer first.
  await page.goto("/catalog-importer");
  await page.getByRole("button", { name: "Use sample catalog" }).click();
  await expect(page.getByText("Sample daylily catalog.csv")).toBeVisible();

  await page.goto("/playground");
  await expect(page.getByLabel("Search cultivars")).toBeVisible();
  await addUnlinkedFlower(page, "Seedling Guard Check");

  const { publish, signIn } = playgroundOffer(page);
  await publish.click();
  await expect(
    page.getByRole("heading", { name: "Replace your saved import draft?" }),
  ).toBeVisible();
  await expect(page.getByText(/Sample daylily catalog\.csv/)).toBeVisible();

  // Keep existing draft: stay on Playground and verify /catalog-importer still has the sample draft.
  await page.getByRole("button", { name: "Keep existing draft" }).click();
  await expect(page).toHaveURL(/\/playground$/);
  await page.goto("/catalog-importer");
  await expect(page.getByText("Sample daylily catalog.csv")).toBeVisible();

  // Return to Playground, confirm replacement through Sign in instead.
  await page.goto("/playground");
  await signIn.click();
  await expect(
    page.getByRole("heading", { name: "Replace your saved import draft?" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Replace draft and continue" })
    .click();

  await expect(page).toHaveURL(signInUrl);
  await page
    .getByRole("button", { name: "Sign in as importer@example.test" })
    .click();
  await expect(page).toHaveURL(/\/dashboard\/imports\?import_id=playground-/);
  await expect(page.getByText("Pro required")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: "Create 1 prepared listing" }),
  ).toBeVisible();
  await expectCheckoutCount(request, 0);
  await page.route(checkoutUrl, (route) => route.continue());
  await page.getByTestId("dashboard-upgrade-to-pro").click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL("/playground");
  await expect(
    page.getByRole("button", { name: "Edit Seedling Guard Check" }),
  ).toBeVisible();
  await expectCheckoutCount(request, 1);
});

for (const action of ["offer click", "Forward"] as const) {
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
    const { publish, signIn, review } = playgroundOffer(page);
    await expect(publish).toBeEnabled();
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
    await playgroundOffer(paying).publish.click();
    await expect(paying).toHaveURL(checkoutUrl, { timeout: 15_000 });

    await page.bringToFront();
    await page.goto("/dashboard/imports");
    await expect(page.getByTestId("dashboard-upgrade-to-pro")).toBeVisible({
      timeout: 15_000,
    });
    const workflow = page.locator("#dashboard-catalog-import-workflow");
    const projectId = await workflow.getAttribute(importAttribute);
    if (!projectId?.startsWith("playground-"))
      throw new Error("Missing import ID.");
    await page.goBack();
    await expect(publish).toBeEnabled();

    await paying.bringToFront();
    await paying.getByRole("button", { name: "Pay" }).click();
    await expect(paying).toHaveURL(
      `/dashboard/imports?import_id=${projectId}`,
      {
        timeout: 15_000,
      },
    );
    const row = { name: "Include Spring Seedling" };
    await expect(paying.getByRole("checkbox", row)).toBeVisible({
      timeout: 15_000,
    });
    await paying.close();

    if (action === "Forward") {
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
    await expect(page.getByRole("checkbox", row)).toBeVisible({
      timeout: 15_000,
    });
    await expect(workflow).toHaveAttribute(importAttribute, projectId);
    await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
    await expectCheckoutCount(request, 1);
    expect(
      await db.listing.count({
        where: { user: { clerkUserId: importerUser.id } },
      }),
    ).toBe(0);
  });
}
