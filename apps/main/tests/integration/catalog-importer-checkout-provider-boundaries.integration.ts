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

async function reachCheckout(page: Page) {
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
  await verify.click();

  await expect(page).toHaveURL(checkoutUrl, { timeout: 15_000 });
  await expect(page.getByText("importer@example.test")).toBeVisible();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/catalog-importer\?checkout=canceled/);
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
  page,
}) => {
  const checkout =
    "/catalog-importer/checkout/success?session_id=cs_test_integration_catalog_importer";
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
});
