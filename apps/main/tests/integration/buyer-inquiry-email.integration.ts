import type { APIRequestContext, Page } from "@playwright/test";
import { withTempE2EDb } from "@/lib/test-utils/e2e-db";
import { expect, test } from "./fixtures";

interface CapturedEmail {
  bcc: string[];
  from: string;
  replyTo: string[];
  subject: string;
  text: string;
  to: string[];
}

async function sendInquiry(page: Page, request: APIRequestContext) {
  const providerUrl =
    process.env.INTEGRATION_PROVIDER_URL ?? "http://127.0.0.1:3211";
  const buyerEmail = "integration-buyer@example.test";
  const buyerMessage = "Is this daylily available for fall shipping?";

  await request.delete(`${providerUrl}/__emails`);
  await page.getByRole("textbox", { name: "Email" }).fill(buyerEmail);
  await page.getByRole("textbox", { name: "Name (optional)" }).fill("Iris");
  await page
    .getByRole("textbox", { name: "Message (optional)" })
    .fill(buyerMessage);
  await page.getByRole("textbox", { name: "Name (optional)" }).focus();
  const sendMessage = page.getByRole("button", { name: "Send Message" });
  await expect(sendMessage).toBeEnabled();
  await sendMessage.click();

  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Message sent" }),
  ).toBeVisible();

  const response = await request.get(`${providerUrl}/__emails`);
  expect(response.ok()).toBe(true);
  const emails = (await response.json()) as CapturedEmail[];
  expect(emails).toHaveLength(2);

  expect(emails).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        from: "daylily-catalog <noreply@daylilycatalog.com>",
        to: ["integration-seller@example.test"],
        bcc: [
          "admin@daylilycatalog.com",
          "makon+daylilycatalog-messages@hey.com",
        ],
        replyTo: [buyerEmail],
        subject: "New Customer Inquiry | Daylily Catalog",
        text: expect.stringContaining(buyerMessage),
      }),
      expect.objectContaining({
        from: "daylily-catalog <noreply@daylilycatalog.com>",
        to: [buyerEmail],
        bcc: ["makon+daylilycatalog-messages@hey.com"],
        replyTo: [],
        subject: "We've received your inquiry! | Integration Seller 🌸",
        text: expect.stringContaining(buyerMessage),
      }),
    ]),
  );

  return emails;
}

test("buyer inquiry sends the seller and buyer emails", async ({
  page,
  request,
}) => {
  await page.goto("/integration-seller/existing-bloom");
  await page
    .getByRole("button", { name: "Contact Seller", exact: true })
    .click();

  for (const email of await sendInquiry(page, request)) {
    expect(email.text).toContain("Existing Bloom");
    expect(email.text).toContain("Subtotal: Price not provided");
    expect(email.text).not.toContain("No items selected");
  }
});

test("buyers can add the first flower from a shared phone link beside the contact button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await withTempE2EDb(
    async (db) => {
      const listing = await db.listing.create({
        data: {
          id: "phone-cart-bloom",
          slug: "april-bloom",
          userId: "integration-user",
          title: "April Bloom",
          status: "PUBLISHED",
          price: 8,
          description: "One fan",
        },
      });
      try {
        await page.goto("/integration-seller#listings");
        const add = page.getByRole("button", {
          name: "Add April Bloom to cart",
        });
        await expect(add).toHaveText("Add to cart");
        const contact = page.getByRole("button", {
          name: "Contact seller",
          exact: true,
        });
        // A card can pass directly beside the fixed contact button during scrolling.
        const y = await contact.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return box.top + box.height / 2;
        });
        await add.evaluate((el, y) => {
          const box = el.getBoundingClientRect();
          window.scrollBy({
            top: box.top + box.height / 2 - y,
            behavior: "instant",
          });
        }, y);
        await expect(add).toBeInViewport({ ratio: 1 });
        const point = await add.boundingBox();
        if (!point) throw new Error("Missing cart button");
        expect(Math.abs(point.y + point.height / 2 - y)).toBeLessThan(2);
        await page.mouse.click(
          point.x + point.width / 2,
          point.y + point.height / 2,
        );
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: "April Bloom is already in cart" }),
        ).toHaveText("1 in cart");
        const cart = page.getByRole("button", {
          name: "Contact seller and view cart (1 item)",
        });
        const dialog = page.getByRole("dialog");
        await cart.click();
        await expect(dialog).toContainText("April Bloom");
        await dialog
          .getByRole("button", { name: "Close", exact: true })
          .click();
        await expect(dialog).toBeHidden();
        await cart.click();
        await expect(dialog).toContainText("April Bloom");
        await expect(dialog).toContainText("$8.00");
      } finally {
        await db.listing.delete({ where: { id: listing.id } });
      }
    },
    { clearFirst: false },
  );
});

test("a shared catalog refreshes a buyer’s saved cart and search after a price change", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing integration URL");
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL },
  ]);
  await page.setViewportSize({ width: 375, height: 667 });
  await withTempE2EDb(
    async (db) => {
      const listing = await db.listing.create({
        data: {
          id: "buyer-revisit",
          userId: "integration-user",
          title: "Autumn Bloom",
          status: "PUBLISHED",
          slug: "autumn-bloom",
          description: "Single fan",
          price: 8,
          privateNote: "LOCAL UNLISTED STOCK",
        },
      });
      const href = "/integration-seller?live=1#listings";
      const dialog = page.getByRole("dialog");
      const openSearch = async () => {
        await page
          .getByRole("link", {
            name: "Search and filter listings",
            exact: true,
          })
          .click();
        await expect(page.getByPlaceholder("Search listings...")).toBeVisible();
      };
      try {
        await page.goto(href);
        await page
          .getByRole("button", { name: "Add Autumn Bloom to cart" })
          .click();
        await page
          .getByRole("button", {
            name: "Contact seller and view cart (1 item)",
          })
          .click();
        await dialog
          .getByRole("button", { name: "Increase quantity for Autumn Bloom" })
          .click();
        await expect(dialog).toContainText("$16.00");
        await page.keyboard.press("Escape");
        await openSearch();
        await expect(
          page.getByText("Autumn Bloom", { exact: true }).first(),
        ).toBeVisible();
        await db.listing.update({
          where: { id: listing.id },
          data: {
            price: 12.5,
            description: "Double fan",
            title: "Autumn Gold",
          },
        });
        await page.goto(href);
        await expect(page.locator("#listings")).toContainText("Autumn Gold");
        await page
          .getByRole("button", {
            name: "Contact seller and view cart (2 items)",
          })
          .click();
        await expect(dialog).toContainText("Autumn Gold");
        await expect(dialog).toContainText("Double fan");
        await expect(dialog).toContainText("$25.00");
        await expect(dialog).not.toContainText(
          /Autumn Bloom|Single fan|\$16\.00|LOCAL UNLISTED STOCK/,
        );
        await page.keyboard.press("Escape");
        await openSearch();
        await expect(page).toHaveURL("/integration-seller/search?live=1");
        await page.getByPlaceholder("Search listings...").fill("Autumn");
        await expect(
          page.getByText("Autumn Gold", { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page.getByText("Autumn Bloom", { exact: true }),
        ).toHaveCount(0);
        await page
          .getByRole("button", {
            name: "Contact seller and view cart (2 items)",
          })
          .click();
        await expect(dialog).toContainText("$25.00");
        const emails = await sendInquiry(page, request);
        for (const email of emails) {
          expect(email.text).toContain("Autumn Gold");
          expect(email.text).toContain("Double fan");
          expect(email.text).toContain("Subtotal: $25.00");
          expect(email.text).not.toMatch(
            /Autumn Bloom|Single fan|LOCAL UNLISTED STOCK/,
          );
        }
        const receipt = emails.find((email) =>
          email.to.includes("integration-buyer@example.test"),
        );
        const target = receipt?.text.match(
          /Continue exploring[^\n]*\n(\S+)/,
        )?.[1];
        if (!target) throw new Error("Missing link in the buyer copy");
        const url = new URL(target);
        await page.getByRole("button", { name: "Keep Cart" }).click();
        await page.goto("/integration-seller");
        await page
          .getByRole("button", {
            name: "Contact seller and view cart (2 items)",
          })
          .click();
        await expect(dialog).toContainText("$25.00");
        await expect(dialog).toContainText("Autumn Gold");
        await expect(dialog).not.toContainText(/Autumn Bloom|\$16\.00/);
        await page.keyboard.press("Escape");
        await page.goto(url.pathname + url.search + url.hash);
        await page
          .getByRole("button", {
            name: "Contact seller and view cart (2 items)",
          })
          .click();
        await expect(dialog).toContainText("$25.00");
        await page.keyboard.press("Escape");
        await db.listing.update({
          where: { id: listing.id },
          data: { status: "HIDDEN", title: "Private stock", price: 250 },
        });
        await page
          .getByRole("button", {
            name: "Contact seller and view cart (2 items)",
          })
          .click();
        await expect(dialog).toContainText("no longer listed");
        await expect(dialog).not.toContainText(/Private stock|\$|Double fan/);
        await dialog.getByRole("button", { name: "Remove from cart" }).click();
        await expect(dialog).not.toContainText("no longer listed");
      } finally {
        await db.listing.delete({ where: { id: listing.id } });
      }
    },
    { clearFirst: false },
  );
});

test("a buyer on an open flower page checks the current offer before sending", async ({
  page,
  request,
}) => {
  await withTempE2EDb(
    async (db) => {
      const listing = await db.listing.create({
        data: {
          id: "open-flower",
          slug: "open-flower",
          userId: "integration-user",
          price: 8,
          title: "April Snow",
          description: "Single fan",
          status: "PUBLISHED",
        },
      });
      try {
        await page.goto("/integration-seller/open-flower?live=1");
        const contact = page.getByRole("button", {
          name: "Contact Seller",
          exact: true,
        });
        await expect(contact).toBeVisible();
        await db.listing.update({
          where: { id: listing.id },
          data: { price: 12.5, description: "Double fan" },
        });
        const prices = /public\.getCartListings/;
        await page.route(prices, (route) => route.abort("connectionclosed"));
        await contact.click();
        const dialog = page.getByRole("dialog");
        const emailInput = dialog.getByRole("textbox", { name: "Email" });
        const submit = dialog.getByRole("button", { name: "Send Message" });
        await emailInput.fill("buyer@example.test");
        await expect(
          dialog.getByRole("button", { name: "Try again" }),
        ).toBeVisible();
        await expect(submit).toBeDisabled();
        await expect(dialog).not.toContainText("$8.00");
        await page.unroute(prices);
        await dialog.getByRole("button", { name: "Try again" }).click();
        await expect(submit).toBeEnabled();
        await expect(emailInput).toHaveValue("buyer@example.test");
        await expect(dialog).toContainText("$12.50");
        await expect(dialog).toContainText("Double fan");
        await expect(dialog).not.toContainText(/Single fan|\$8\.00|Cart Items/);
        for (const email of await sendInquiry(page, request)) {
          expect(email.text).toContain("Subtotal: $12.50");
          expect(email.text).toContain("Double fan");
        }
      } finally {
        await db.listing.delete({ where: { id: listing.id } });
      }
    },
    { clearFirst: false },
  );
});

test("direct contact and a restored cart distinguish offers with the same title", async ({
  page,
  request,
}) => {
  const listing = {
    userId: "integration-user",
    title: "Happy Returns",
    status: "PUBLISHED",
    privateNote: "Reserve stock in greenhouse seven",
  };
  const offers = [
    {
      ...listing,
      id: "inquiry-single",
      slug: "happy-returns-single",
      description: "Single fan",
      price: 8,
    },
    {
      ...listing,
      id: "inquiry-double",
      slug: "happy-returns-double",
      description: "Double fan",
      price: 12,
    },
  ];
  const add = page.getByRole("button", { name: "Add Happy Returns to cart" });
  const dialog = page.getByRole("dialog");
  const checkOffers = async () => {
    await expect(
      dialog.getByText("Happy Returns", { exact: true }),
    ).toHaveCount(2);
    for (const offer of offers) {
      const link = dialog.getByRole("link", { name: offer.description });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute(
        "href",
        `/${offer.userId}/${offer.id}`,
      );
    }
    expect(await page.content()).not.toContain(listing.privateNote);
  };
  const sendAndCheckOffers = async (
    singleQuantity: number,
    subtotal: string,
  ) => {
    for (const email of await sendInquiry(page, request)) {
      expect(email.text).toContain(
        `Happy Returns – Qty: ${singleQuantity} ($8.00 each)\n  Single fan`,
      );
      expect(email.text).toContain(
        "Happy Returns – Qty: 1 ($12.00 each)\n  Double fan",
      );
      expect(email.text).toContain(`Subtotal: ${subtotal}`);
      expect(email.text).not.toContain(listing.privateNote);
    }
  };

  await withTempE2EDb(
    async (db) => {
      await db.listing.createMany({ data: offers });
      try {
        await page.goto("/integration-seller/happy-returns-single");
        await add.click();
        await expect(
          page.getByRole("button", {
            name: "Happy Returns is already in cart",
          }),
        ).toBeVisible();

        await page.goto("/integration-seller/happy-returns-double");
        await page
          .getByRole("button", { name: "Contact Seller (1 item)", exact: true })
          .click();
        await expect(
          dialog.getByRole("heading", { name: "About this listing" }),
        ).toBeVisible();
        await checkOffers();
        await expect(dialog.getByText("$20.00")).toBeVisible();
        await sendAndCheckOffers(1, "$20.00");

        await page.getByRole("button", { name: "Keep Cart" }).click();
        await add.click();
        const viewCart = page.getByRole("button", {
          name: "Contact seller and view cart (2 items)",
        });
        await expect(viewCart).toBeVisible();
        await page
          .getByRole("button", {
            name: "Contact Seller (2 items)",
            exact: true,
          })
          .click();
        await checkOffers();
        await dialog
          .getByRole("button", { name: "Remove Happy Returns from cart" })
          .last()
          .click();
        await expect(
          dialog.getByRole("link", { name: "Single fan" }),
        ).toBeVisible();
        await expect(dialog).not.toContainText("Double fan");
        await expect(dialog).not.toContainText("About this listing");
        await page.keyboard.press("Escape");
        await add.click();
        await expect(viewCart).toBeVisible();
        await page.reload();
        await viewCart.click();
        await checkOffers();
        const increase = dialog.getByRole("button", {
          name: "Increase quantity for Happy Returns",
        });
        await expect(increase.first()).toHaveAccessibleDescription(
          /Single fan.*\$8\.00/,
        );
        await expect(increase.last()).toHaveAccessibleDescription(
          /Double fan.*\$12\.00/,
        );
        await increase.first().click();
        await expect(dialog.getByText("$28.00")).toBeVisible();
        await sendAndCheckOffers(2, "$28.00");
      } finally {
        await db.listing.deleteMany({
          where: { id: { in: offers.map((offer) => offer.id) } },
        });
      }
    },
    { clearFirst: false },
  );
});
