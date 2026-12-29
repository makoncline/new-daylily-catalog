import type { Page } from "@playwright/test";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { expect, test } from "./fixtures";
import { manageCard, setPlaygroundPrice } from "./playground-catalog";
import {
  installPlaygroundSearchFixture,
  uploadPlaygroundCsv,
} from "./playground-spreadsheet";

let restoreSearch: Awaited<ReturnType<typeof installPlaygroundSearchFixture>>;
test.beforeAll(async () => {
  restoreSearch = await installPlaygroundSearchFixture();
});
test.afterAll(async () => restoreSearch?.());

test.beforeEach(async ({ page, context, baseURL }) => {
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL! },
  ]);
  await page.route("https://media.daylilycatalog.com/**", (route) =>
    route.fulfill({
      body: Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64"),
      contentType: "image/gif",
    }),
  );
});

async function catalogLinks(page: Page, expectedCount: number) {
  const links = page.getByRole("link", {
    name: "Create your catalog",
    exact: true,
  });
  await expect(links).toHaveCount(expectedCount);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute("href", "/playground");
  }
  return links;
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 960 },
]) {
  test.describe(viewport.width + "px", () => {
    test.use({
      viewport,
      isMobile: viewport.width === 390,
      hasTouch: viewport.width === 390,
    });
    test("growers can start on Home and reopen the same catalog from the Pro offer", async ({
      page,
    }) => {
      const openPlayground = async (count: number) => {
        const create = await catalogLinks(page, count);
        await expect(create.first()).toBeInViewport({ ratio: 1 });
        if (viewport.width === 390) await create.first().tap();
        else await create.first().click();
        await expect(page).toHaveURL("/playground", { timeout: 15_000 });
        await expect(
          page.getByRole("region", { name: "Add flowers" }),
        ).toBeVisible();
        await expect(
          page.getByRole("tab", { name: "Upload file" }),
        ).toBeVisible();
        await page.getByRole("tab", { name: "Paste names" }).click();
        await expect(
          page.getByLabel("Cultivar names", { exact: true }),
        ).toBeEditable();
        await expect(page.getByRole("dialog")).toHaveCount(0);
      };

      await page.goto("/");
      await expect(page.locator("nav a[href^='/playground']")).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Browse catalogs" }).first(),
      ).toHaveAttribute("href", "/catalogs");
      await openPlayground(2);
      await page.getByRole("tab", { name: "Search", exact: true }).click();
      await page.getByLabel("Search cultivars").fill("Integration Blo");
      await page
        .getByRole("button", { name: "Add Integration Bloom", exact: true })
        .click();
      const listing = page.getByRole("button", {
        name: "Edit Integration Bloom",
        exact: true,
      });
      await expect(listing).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Get my catalog link", exact: true }),
      ).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL("/");
      await page.getByRole("link", { name: "See Pro plans" }).click();
      await expect(page).toHaveURL("/start-membership", { timeout: 15_000 });
      const { MONTHLY_USD, ANNUAL_USD } = SUBSCRIPTION_CONFIG.OFFER;
      await expect(
        page.getByRole("heading", {
          name: `${MONTHLY_USD}/month or ${ANNUAL_USD}/year`,
        }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        page.getByRole("link", { name: "See example catalog" }).first(),
      ).toHaveAttribute("href", "/rollingoaksdaylilies");
      const example = page
        .getByRole("article")
        .filter({ hasText: "Willow Bend Daylilies" });
      await expect(
        example.getByRole("link", { name: "View a live catalog" }),
      ).toHaveAttribute("href", "/rollingoaksdaylilies");
      await expect(page.locator("#how-it-works")).toContainText(
        "confirm the import",
      );
      await openPlayground(3);
      await expect(listing).toHaveCount(1);
      await expect(listing).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL("/start-membership");
    });
  });
}

test.describe("catalog creation from other public pages", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  test("a grower brings the current flower into Playground, sets prices and tries a request", async ({
    page,
  }) => {
    const path = "/cultivar/integration-bloom?offerSort=price-asc";
    const grow = page.getByRole("link", {
      name: "Preview my listing",
      exact: true,
    });
    const add = page.getByRole("button", {
      name: "Add Integration Bloom",
      exact: true,
    });
    const price = page.getByLabel("Your price (optional)", { exact: true });
    const catalog = page.getByRole("region", { name: "Your catalog" });
    await page.goto(path);
    const available = page.getByRole("link", {
      name: "Available from 1 catalog",
      exact: true,
    });
    await expect(available).toBeInViewport({ ratio: 1 });
    await expect(available).toHaveAttribute("href", "#offers");
    await expect(grow).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("region", { name: "Cultivar summary" }).getByRole("link"),
    ).toHaveText(["Available from 1 catalog", "Preview my listing"]);
    await grow.tap();
    await expect(add).toBeInViewport({ ratio: 1, timeout: 15000 });
    await expect(price).toBeInViewport({ ratio: 1 });
    await expect(add).toContainText("Test Garden");
    await expect(add).toContainText("Add");
    await expect(catalog).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(path);
    await grow.tap();
    await price.fill("16.75");
    await add.tap();
    await expect(page).toHaveURL("/playground");
    await expect(manageCard(page, "Integration Bloom")).toContainText("$16.75");
    await expect(price).toHaveCount(0);
    await page.getByLabel("Search cultivars").fill("My seedling");
    await page
      .getByRole("button", { name: "Add without a cultivar link", exact: true })
      .tap();
    await expect(manageCard(page, "My seedling")).not.toContainText("$");
    await setPlaygroundPrice(page, "My seedling", "9");
    await page.getByRole("button", { name: "Buyer view" }).tap();
    const buyer = page.getByRole("region", { name: "Buyer preview" });
    for (const name of ["Integration Bloom", "My seedling"])
      await buyer
        .getByRole("button", { name: "Add " + name + " to cart" })
        .tap();
    await page.getByRole("button", { name: "View request (2)" }).tap();
    const dialog = page.getByRole("dialog", { name: "Buyer request" });
    await expect(dialog.getByText("$25.75", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).tap();
    await page.getByRole("button", { name: "Manage", exact: true }).tap();
    await expect(catalog).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(path);
    await grow.tap();
    await expect(
      page.getByRole("button", {
        name: "Integration Bloom already in catalog",
      }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(price).toHaveCount(0);
    await expect(manageCard(page, "Integration Bloom")).toContainText("$16.75");
    await expect(manageCard(page, "My seedling")).toContainText("$9.00");
    await page.getByRole("button", { name: "Clear search" }).tap();
    await expect(page).toHaveURL("/playground");
    await page.reload();
    await expect(page.getByLabel("Search cultivars")).toHaveValue("");
    await expect(manageCard(page, "Integration Bloom")).toContainText("$16.75");
  });

  test("a linked flower accepts zero and keeps an invalid price for correction", async ({
    page,
  }) => {
    await page.goto("/cultivar/integration-bloom");
    await page.getByRole("link", { name: "Preview my listing" }).tap();
    const price = page.getByLabel("Your price (optional)");
    await price.fill("-2");
    await price.press("Enter");
    await expect(price).toHaveAccessibleDescription(
      "Enter 0 or a price like 12.50.",
    );
    await expect(price).toHaveValue("-2");
    await expect(
      page.getByRole("region", { name: "Your catalog" }),
    ).toHaveCount(0);
    await price.fill("0");
    await price.press("Enter");
    await expect(manageCard(page, "Integration Bloom")).toContainText("$0.00");
  });

  test("a flower link opens Search over a saved paste and releases it when the grower switches tabs", async ({
    page,
  }) => {
    await page.goto("/playground");
    const paste = page.getByRole("tab", { name: "Paste names" });
    const names = page.getByLabel("Cultivar names", { exact: true });
    const draft = "Garden seedling $14.50\nPink seedling $9";
    await paste.tap();
    await names.fill(draft);

    await page.goto("/cultivar/integration-bloom");
    await page.getByRole("link", { name: "Preview my listing" }).tap();
    const add = page.getByRole("button", { name: "Add Integration Bloom" });
    await expect(add).toBeInViewport({ ratio: 1, timeout: 15_000 });
    await page.reload();
    await expect(add).toBeVisible();
    await paste.tap();
    await expect(page).toHaveURL("/playground");
    await expect(names).toHaveValue(draft);
    await page.reload();
    await expect(names).toHaveValue(draft);
    await page.getByRole("tab", { name: "Search", exact: true }).tap();
    await expect(page.getByLabel("Search cultivars")).toHaveValue("");
    await expect(
      page.getByRole("region", { name: "Your catalog" }),
    ).toHaveCount(0);
  });

  test("adding a linked flower keeps the spreadsheet review, price mapping and unfinished edit", async ({
    page,
  }) => {
    await page.goto("/playground");
    await uploadPlaygroundCsv(page, "Name,Spring\nGarden seedling,17.50");
    const mapping = page.getByRole("combobox", { name: "Map Spring" });
    await mapping.tap();
    await page.getByRole("option", { name: "Price", exact: true }).tap();
    await page.getByRole("button", { name: "Check names", exact: true }).tap();
    const review = page.getByRole("region", { name: "Verify names" });
    const edit = review.getByRole("textbox", {
      name: "Name for Garden seedling",
    });
    await edit.fill("Unfinished edit");

    await page.goto("/cultivar/integration-bloom");
    await page.getByRole("link", { name: "Preview my listing" }).tap();
    const add = page.getByRole("button", { name: "Add Integration Bloom" });
    await expect(add).toBeInViewport({ ratio: 1, timeout: 15_000 });
    await expect(edit).toHaveValue("Unfinished edit");
    await add.tap();
    await expect(page).toHaveURL("/playground");
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Edit Integration Bloom" }),
    ).toBeVisible();
    await expect(manageCard(page, "Integration Bloom")).not.toContainText("$");
    await expect(edit).toHaveValue("Unfinished edit");
    await expect(review).toContainText("$17.50");
    await page.getByRole("button", { name: "Show input" }).tap();
    await expect(mapping).toHaveText("Price");
  });

  test("a stale cultivar link offers a new search without creating a wrong listing", async ({
    page,
  }) => {
    await page.goto(
      "/playground?flower=Onboarding+Rose&reference=integration-cultivar-reference",
    );
    await expect(page.getByText(/could not verify this flower/i)).toBeVisible();
    await expect(page.getByLabel("Your price (optional)")).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: /Add without|Add Integration Bloom|Add Onboarding/,
      }),
    ).toHaveCount(0);
    await page.getByLabel("Search cultivars").fill("Integration Bl");
    await page.getByRole("button", { name: "Add Integration Bloom" }).tap();
    await expect(page).toHaveURL("/playground");
    await expect(
      page.getByRole("button", { name: "Edit Integration Bloom" }),
    ).toBeVisible();
  });
  for (const [path, count] of [
    ["/catalogs", 1],
    ["/daylily-database-software", 2],
    ["/sell-daylilies-online", 2],
  ] as const) {
    test("opens Playground and returns to " + path, async ({ page }) => {
      await page.goto(path);
      const links = await catalogLinks(page, count);
      await links.first().tap();
      await expect(page).toHaveURL("/playground", { timeout: 15_000 });
      await expect(
        page.getByRole("region", { name: "Add flowers" }),
      ).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(path);
    });
  }
});
