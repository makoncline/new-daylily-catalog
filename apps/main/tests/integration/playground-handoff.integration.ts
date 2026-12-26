import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import type { Page } from "@playwright/test";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { expect, test } from "./fixtures";
import { importerUser } from "./importer-user";
import { installPlaygroundSearchFixture } from "./playground-spreadsheet";

const pitch = "Sell your daylilies with one link";
const benefit =
  "Buyers pick daylilies from your catalog and email you their list.";
const { MONTHLY_USD, ANNUAL_USD } = SUBSCRIPTION_CONFIG.OFFER;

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
  const reset = await request.delete(
    `${process.env.INTEGRATION_PROVIDER_URL}/__checkout`,
  );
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

test("anonymous Playground list survives verification, cancel, retry, and explicit import with edits, unmatched rows, and list title", async ({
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
  const checkoutUrl = `${process.env.INTEGRATION_PROVIDER_URL}/checkout`;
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
    /\/catalog-importer\/checkout\?import_id=playground-/,
    { timeout: 15_000 },
  );
  await expect(
    page.getByRole("heading", { name: "Verify your email to continue." }),
  ).toBeVisible();
  const project = new URL(page.url()).searchParams.get("import_id");
  expect((await request.get(checkoutUrl)).status()).toBe(404);

  await page
    .getByRole("button", { name: "Verify importer@example.test" })
    .click();

  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await expect(page.getByText("importer@example.test")).toBeVisible();

  // Cancel checkout safely, verify Playground storage is preserved, then retry from Playground.
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/catalog-importer(?:\?|$)/, {
    timeout: 15_000,
  });

  await context.addCookies([
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.goto("/playground");
  await expect(
    page.getByRole("heading", { name: "Your catalog (2)" }),
  ).toBeVisible();
  expect(await readPlaygroundStorage(page)).toEqual(beforeStorage);
  await expect(publish).toBeEnabled();
  await expect(signIn).toHaveCount(0);
  await expect(region).toContainText(pitch);
  await publish.click();
  await expect(page.getByText("Pro required")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.locator("#dashboard-catalog-import-workflow"),
  ).toHaveAttribute("data-ph-capture-attribute-import_id", project!);
  await page.getByTestId("dashboard-upgrade-to-pro").click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await page.getByRole("button", { name: "Pay" }).click();

  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", { name: "2 listings are ready to import" }),
  ).toBeVisible({ timeout: 15_000 });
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

  // Explicitly import the 2 prepared listings.
  await page.getByRole("button", { name: "Import 2 listings" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(page.getByText("2 listings imported")).toBeVisible({
    timeout: 15_000,
  });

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

  // Original Playground data remains intact after import.
  await page.goto("/playground");
  expect(await readPlaygroundStorage(page)).toEqual(beforeStorage);
});

test("existing Pro skips payment and can go back to Playground without duplicating listings", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await db.user.create({
    data: {
      clerkUserId: importerUser.id,
      stripeCustomerId: "cus_integration_checkout",
    },
  });
  await db.keyValue.create({
    data: {
      key: "stripe:customer:cus_integration_checkout",
      value: JSON.stringify({
        subscriptionId: "sub_integration_pro",
        status: "active",
        priceId: "price_integration",
        cancelAtPeriodEnd: false,
      }),
    },
  });
  await context.addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.goto("/playground");
  await expect(page.getByLabel("Search cultivars")).toBeVisible();
  await addUnlinkedFlower(page, "Seedling A");

  const { region, publish, signIn, review } = playgroundOffer(page);
  await expect(review).toBeEnabled();
  await expect(region).toContainText("Add to your catalog");
  await expect(region).not.toContainText(pitch);
  await expect(region).not.toContainText(benefit);
  await expect(region).not.toContainText(MONTHLY_USD);
  await expect(region).not.toContainText(ANNUAL_USD);
  await expect(publish).toHaveCount(0);
  await expect(signIn).toHaveCount(0);
  await review.click();
  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 15_000,
  });
  expect(
    await (
      await request.get(`${process.env.INTEGRATION_PROVIDER_URL}/__checkout`)
    ).json(),
  ).toBeNull();

  await expect(
    page.getByRole("heading", { name: "1 listing is ready to import" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Import 1 listing" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(page.getByText("1 listing imported")).toBeVisible({
    timeout: 15_000,
  });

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

  const member = await db.user.findUniqueOrThrow({
    where: { clerkUserId: importerUser.id },
    select: { id: true },
  });
  expect(await db.listing.count({ where: { userId: member.id } })).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/playground$/);
  await page.getByRole("button", { name: "Edit Seedling A" }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  await editor.getByLabel("Name", { exact: true }).fill("Seedling B");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await review.click();
  await page
    .getByRole("button", { name: "Replace draft and continue" })
    .click();
  await page.getByRole("button", { name: "Import 1 listing" }).click();
  await page.getByRole("button", { name: "Import listings" }).click();
  await expect(page.getByText("1 listing imported")).toBeVisible();
  const flowers = await db.listing.findMany({
    where: { userId: member.id },
    select: { title: true },
    orderBy: { title: "asc" },
  });
  expect(flowers).toEqual([{ title: "Seedling A" }, { title: "Seedling B" }]);
});

test("prevents silent overwrite of an unrelated importer draft and supports sign-in handoff", async ({
  context,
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

  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fdashboard%2Fimports$/);
  await page
    .getByRole("button", { name: "Sign in as importer@example.test" })
    .click();
  await expect(page).toHaveURL(/\/dashboard\/imports$/);
  await expect(page.getByText("Pro required")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: "Create 1 prepared listing" }),
  ).toBeVisible();
});

for (const action of ["offer click", "Forward"] as const) {
  test(`Playground checks membership on ${action} after payment in another tab`, async ({
    context,
    page,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    if (!baseURL) throw new Error("Integration baseURL is required.");
    await context.addCookies([
      { name: "integration-auth", value: "importer", url: baseURL },
      { name: "__session", value: "integration-importer", url: baseURL },
    ]);
    const checkoutUrl = `${process.env.INTEGRATION_PROVIDER_URL}/checkout`;
    let checkouts = 0;
    context.on("request", (request) => {
      if (
        /catalogImporter\.createSignedInCheckout|stripe\.generateCheckout/.test(
          request.url(),
        )
      ) {
        checkouts++;
      }
    });
    await page.goto("/playground");
    await addUnlinkedFlower(page, "Spring Seedling");
    const { publish, signIn, review } = playgroundOffer(page);
    await expect(publish).toBeEnabled();
    await expect(signIn).toHaveCount(0);
    expect(checkouts).toBe(0);
    await publish.click();
    await expect(page.getByTestId("dashboard-upgrade-to-pro")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page).toHaveURL(/\/dashboard\/imports$/);
    const workflow = page.locator("#dashboard-catalog-import-workflow");
    const attribute = "data-ph-capture-attribute-import_id";
    const projectId = await workflow.getAttribute(attribute);
    if (!projectId?.startsWith("playground-"))
      throw new Error("Missing import ID.");
    await page.goBack();
    await expect(publish).toBeEnabled();

    const paying = await context.newPage();
    await paying.bringToFront();
    await paying.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.origin === new URL(baseURL).origin || url.href === checkoutUrl
        ? route.continue()
        : route.abort("blockedbyclient");
    });
    await paying.goto("/dashboard/imports");
    await paying.getByTestId("dashboard-upgrade-to-pro").click();
    await expect(paying).toHaveURL(checkoutUrl, { timeout: 15_000 });
    await paying.getByRole("button", { name: "Pay" }).click();
    await expect(paying).toHaveURL(/\/dashboard\/imports$/, {
      timeout: 15_000,
    });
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
    await expect(workflow).toHaveAttribute(attribute, projectId);
    await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
    expect(checkouts).toBe(1);
    expect(
      await db.listing.count({
        where: { user: { clerkUserId: importerUser.id } },
      }),
    ).toBe(0);
  });
}
