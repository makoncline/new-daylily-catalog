import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import { importerUser } from "./importer-user";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { mockCultivarMatches } from "../e2e/utils/catalog-importer";

const db = new PrismaClient({
  adapter: new PrismaLibSql(
    { url: process.env.DATABASE_URL! },
    { timestampFormat: "unixepoch-ms" },
  ),
});
test.beforeEach(async ({ request }) => {
  const reset = await request.delete(
    `${process.env.INTEGRATION_PROVIDER_URL}/__checkout`,
  );
  expect(reset.ok()).toBe(true);
  await db.user.deleteMany({ where: { clerkUserId: importerUser.id } });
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
test.afterAll(() => db.$disconnect());

async function prepareSampleCatalog(page: Page) {
  await mockCultivarMatches(page);
  for (const imagePattern of [
    "https://media.daylilycatalog.com/**",
    "https://media.example.com/**",
  ]) {
    await page.route(imagePattern, async (route) => {
      await route.fulfill({
        body: Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64"),
        contentType: "image/gif",
        status: 200,
      });
    });
  }
  await page.getByRole("button", { name: "Use sample catalog" }).click();
  await page.getByRole("button", { name: "Build catalog preview" }).click();
  await expect(
    page.getByText("$12.99/month or $79.99/year").first(),
  ).toBeVisible();
}

async function reachCheckout(page: Page) {
  await prepareSampleCatalog(page);
  await page
    .getByRole("button", {
      name: "Sign up now",
    })
    .first()
    .click();
}

test("verify a new account before Stripe, then return to the prepared import", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  const checkoutUrl = `${process.env.INTEGRATION_PROVIDER_URL}/checkout`;
  await page.route(checkoutUrl, (route) => route.continue());
  await page.goto("/catalog-importer");
  await reachCheckout(page);

  const verify = page.getByRole("button", {
    name: "Verify importer@example.test",
  });
  await expect(verify).toBeVisible();
  expect((await request.get(checkoutUrl)).status()).toBe(404);
  const resume = page.url();
  await expect(page).toHaveURL(
    /\/catalog-importer\/checkout\?import_id=[^&#]+$/,
  );
  await verify.click();

  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await expect(page.getByText("importer@example.test")).toBeVisible();
  const cancel = page.getByRole("link", { name: "Cancel" });
  await expect(cancel).toHaveAttribute(
    "href",
    /\/catalog-importer\?checkout=canceled/,
  );
  await cancel.click();
  await expect(page).toHaveURL("/catalog-importer");
  await page.goto("/dashboard/imports");
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toBeVisible();
  await page.goto(resume);
  await expect(page).toHaveURL(checkoutUrl);
  await page.getByRole("button", { name: "Pay" }).click();

  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", { name: /listings are ready to import/ }),
  ).toBeVisible({ timeout: 15_000 });
  await page.goto(resume);
  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/);
  await expect(
    page.getByRole("checkbox", { name: "Include Happy Returns" }),
  ).toBeVisible();
});

test("a member signed in with the wrong email can switch accounts without paying again", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  const checkout =
    "/catalog-importer/checkout/success?session_id=cs_test_integration_catalog_importer";
  const ssrHtml = await (
    await request.get(checkout, {
      headers: { cookie: "integration-auth=anonymous" },
    })
  ).text();
  expect(ssrHtml).not.toContain("Verify your email to continue.");
  expect(ssrHtml).not.toContain("Verify importer@example.test");

  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.goto("/catalog-importer");
  await prepareSampleCatalog(page);
  const importIdAttribute = "data-ph-capture-attribute-import_id";
  const draftProjectId = await page
    .locator("#catalog-importer-workbench")
    .getAttribute(importIdAttribute);
  if (!draftProjectId) throw new Error("Expected a prepared import ID.");

  await context.clearCookies();
  await page.goto(checkout);

  await expect(
    page.getByText("Payment received", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/do not pay again/i)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Contact support" }),
  ).toHaveAttribute("href", "mailto:admin@daylilycatalog.com");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.getByRole("button", { name: "Switch accounts" }).click();

  await expect(
    page.getByRole("heading", { name: "Verify your email to continue." }),
  ).toBeVisible();
  await expect(page).toHaveURL(checkout);
  await page
    .getByRole("button", { name: "Verify importer@example.test" })
    .click();
  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/);
  await expect
    .poll(
      async () =>
        (await db.user.findUnique({ where: { clerkUserId: importerUser.id } }))
          ?.stripeCustomerId,
    )
    .toBe("cus_integration_catalog_importer");
  expect(
    await (
      await request.get(`${process.env.INTEGRATION_PROVIDER_URL}/__checkout`)
    ).json(),
  ).toBeNull();

  // This legacy receipt is for a different import than the local sample.
  expect(new URL(page.url()).searchParams.get("import_id")).toBe(
    "integration-catalog-import",
  );
  await expect(
    page.getByRole("heading", { name: "This browser has a different draft" }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Include Happy Returns" }),
  ).toHaveCount(0);
  await context.addCookies([
    { name: "__session", value: "integration-importer", url: baseURL },
  ]);
  await page.getByRole("link", { name: "Open import builder" }).click();
  await expect(page.locator("#catalog-importer-workbench")).toHaveAttribute(
    importIdAttribute,
    draftProjectId,
  );
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("link", { name: "Continue to import" }).click();
  await expect(
    page.getByRole("checkbox", { name: "Include Happy Returns" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.locator("#dashboard-catalog-import-workflow"),
  ).toHaveAttribute(importIdAttribute, draftProjectId);
});

test("sign in instead from importer upgrades saved draft through importer checkout and survives cancel and success", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  const checkoutUrl = `${process.env.INTEGRATION_PROVIDER_URL}/checkout`;
  await page.route(checkoutUrl, (route) => route.continue());

  await page.goto("/catalog-importer");
  await prepareSampleCatalog(page);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /\d+ listings? ready/ }),
  ).toBeVisible();
  const workbench = page.locator("#catalog-importer-workbench");
  const importIdAttribute = "data-ph-capture-attribute-import_id";
  const draftProjectId = await workbench.getAttribute(importIdAttribute);
  if (!draftProjectId) throw new Error("Expected a prepared import ID.");

  await page.getByRole("button", { name: "Sign in instead" }).click();
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fdashboard%2Fimports$/);
  await page
    .getByRole("button", { name: "Sign in as importer@example.test" })
    .click();

  await expect(page).toHaveURL(/\/dashboard\/imports$/);
  await expect(page.getByText("Pro required")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("button", { name: "Not ready for Pro? Tell us why" }),
  ).toBeVisible();

  await page.getByTestId("dashboard-upgrade-to-pro").click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await expect(page.getByText("importer@example.test")).toBeVisible();

  const checkoutState: unknown = await (
    await request.get(`${process.env.INTEGRATION_PROVIDER_URL}/__checkout`)
  ).json();
  expect(checkoutState).toEqual({
    cancelUrl: `${baseURL}/catalog-importer?checkout=canceled&import_id=${encodeURIComponent(draftProjectId)}`,
    successUrl: `${baseURL}/subscribe/success?redirect=%2Fdashboard%2Fimports%3Fimport_id%3D${draftProjectId}`,
    metadata: {
      entry_source: "catalog_importer",
      import_id: draftProjectId,
      source: "catalog_importer",
    },
    subscriptionDataMetadata: {
      entry_source: "catalog_importer",
      import_id: draftProjectId,
      source: "catalog_importer",
    },
  });

  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL("/catalog-importer");
  await expect(workbench).toHaveAttribute(importIdAttribute, draftProjectId);

  await page.goto("/dashboard/imports");
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toBeVisible({
    timeout: 15_000,
  });
  await page.getByTestId("dashboard-upgrade-to-pro").click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await page.getByRole("button", { name: "Pay" }).click();

  await expect(page).toHaveURL(/\/dashboard\/imports(?:\?|$)/, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", { name: /listings are ready to import/ }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("checkbox", { name: "Include Happy Returns" }),
  ).toBeVisible();
  await expect(
    page.locator("#dashboard-catalog-import-workflow"),
  ).toHaveAttribute(importIdAttribute, draftProjectId);

  const member = await db.user.findUniqueOrThrow({
    where: { clerkUserId: importerUser.id },
    select: { id: true },
  });
  expect(await db.listing.count({ where: { userId: member.id } })).toBe(0);
});

test("an open upgrade screen recovers a payment made in another tab without a second checkout", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  const checkoutUrl = `${process.env.INTEGRATION_PROVIDER_URL}/checkout`;
  let checkoutVisits = 0;
  await page.route(checkoutUrl, (route) => {
    checkoutVisits++;
    return route.continue();
  });
  await page.goto("/catalog-importer");
  await reachCheckout(page);
  await page
    .getByRole("button", { name: "Verify importer@example.test" })
    .click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });

  await page.goto("/dashboard/imports");
  const upgrade = page.getByTestId("dashboard-upgrade-to-pro");
  await expect(upgrade).toBeVisible();
  const payment = await request.post(checkoutUrl, { maxRedirects: 0 });
  expect(payment.status()).toBe(303);
  await upgrade.click();

  await expect(
    page.getByRole("checkbox", { name: "Include Happy Returns" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(upgrade).toHaveCount(0);
  expect(checkoutVisits).toBe(1);
});

test("dashboard imports keeps a prepared draft and shows Update billing for a past-due member", async ({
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
        subscriptionId: "sub_integration_past_due",
        status: "past_due",
        priceId: "price_integration_monthly",
        cancelAtPeriodEnd: false,
      }),
    },
  });
  await context.addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
  ]);

  await page.goto("/catalog-importer");
  await prepareSampleCatalog(page);
  const importIdAttribute = "data-ph-capture-attribute-import_id";
  const draftProjectId = await page
    .locator("#catalog-importer-workbench")
    .getAttribute(importIdAttribute);
  if (!draftProjectId) throw new Error("Expected a prepared import ID.");

  await page.goto("/dashboard/imports");
  const workflow = page.locator("#dashboard-catalog-import-workflow");
  await expect(workflow).toHaveAttribute(importIdAttribute, draftProjectId, {
    timeout: 15_000,
  });
  await expect(workflow.getByText("Pro required", { exact: true })).toBeVisible(
    { timeout: 15_000 },
  );
  await expect(page).toHaveURL(/\/dashboard\/imports$/);
  await expect(
    workflow.getByRole("heading", { name: "Create 10 prepared listings" }),
  ).toBeVisible();
  await expect(workflow.getByTestId("dashboard-update-billing")).toBeVisible();
  await expect(
    workflow.getByRole("button", { name: "Update billing", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("dashboard-upgrade-to-pro")).toHaveCount(0);
  await expect(workflow.getByRole("button", { name: /upgrade/i })).toHaveCount(
    0,
  );
  expect(
    await (
      await request.get(`${process.env.INTEGRATION_PROVIDER_URL}/__checkout`)
    ).json(),
  ).toBeNull();
});

test("dashboard imports without a saved draft keeps normal dashboard checkout", async ({
  request,
  context,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Integration baseURL is required.");
  await context.addCookies([
    { name: "integration-auth", value: "importer", url: baseURL },
  ]);
  const checkoutUrl = `${process.env.INTEGRATION_PROVIDER_URL}/checkout`;
  await page.route(checkoutUrl, (route) => route.continue());

  await page.goto("/dashboard/imports");
  await expect(page.getByText("Pro required")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("link", { name: "Build an import" }),
  ).toBeVisible();

  await page.getByTestId("dashboard-upgrade-to-pro").click();
  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });

  const checkoutState: unknown = await (
    await request.get(`${process.env.INTEGRATION_PROVIDER_URL}/__checkout`)
  ).json();
  expect(checkoutState).toEqual({
    cancelUrl: `${baseURL}/dashboard`,
    successUrl: `${baseURL}/subscribe/success`,
    metadata: {
      entry_source: "",
      import_id: "",
      source: "dashboard",
    },
    subscriptionDataMetadata: {
      entry_source: "",
      import_id: "",
      source: "dashboard",
    },
  });
});
