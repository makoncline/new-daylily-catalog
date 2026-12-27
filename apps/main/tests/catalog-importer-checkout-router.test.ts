// @vitest-environment node

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TRPCInternalContext } from "@/server/api/trpc";
import {
  createLocalE2ECheckoutSession,
  LOCAL_E2E_CHECKOUT_EMAIL,
} from "@/server/catalog-importer/local-checkout";
import { withTempAppDb } from "@/lib/test-utils/app-test-db";
import {
  CATALOG_IMPORTER_ENTRY_SOURCE,
  CATALOG_IMPORTER_RETURN_PATH,
  PLAYGROUND_RETURN_PATH,
} from "@/lib/catalog-importer-membership";

process.env.SKIP_ENV_VALIDATION = "1";
process.env.DATABASE_URL ??=
  "file:./tests/.tmp/catalog-importer-checkout-router.sqlite";
process.env.STRIPE_SECRET_KEY ??= "sk_test_unit";
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ??= "pk_test_clerk";
process.env.NEXT_PUBLIC_CLOUDFLARE_URL ??= "https://example.com";

const stripeMocks = vi.hoisted(() => ({
  checkoutCreate: vi.fn(),
  customersList: vi.fn(),
  clerkUser: vi.fn(),
  checkoutRetrieve: vi.fn(),
  lineItemsList: vi.fn(),
  pricesList: vi.fn(),
  subscriptionRetrieve: vi.fn(),
}));

const subscriptionMocks = vi.hoisted(() => ({
  syncStripeSubscriptionToKV: vi.fn(),
}));

const posthogMocks = vi.hoisted(() => ({
  captureEvent: vi.fn(),
}));

const baseUrlMocks = vi.hoisted(() => ({
  canonicalBaseUrl: "https://daylilycatalog.test",
}));

vi.mock("@/server/clerk/sync-user", () => ({
  syncClerkUserToKV: stripeMocks.clerkUser,
}));

vi.mock("@/server/stripe/client", () => ({
  getStripeClient: () => ({
    customers: { list: stripeMocks.customersList },
    checkout: {
      sessions: {
        create: stripeMocks.checkoutCreate,
        listLineItems: stripeMocks.lineItemsList,
        retrieve: stripeMocks.checkoutRetrieve,
      },
    },
    subscriptions: {
      retrieve: stripeMocks.subscriptionRetrieve,
    },
    prices: {
      list: stripeMocks.pricesList,
    },
  }),
}));

vi.mock("@/server/stripe/sync-subscription", () => ({
  syncStripeSubscriptionToKV: subscriptionMocks.syncStripeSubscriptionToKV,
}));

vi.mock("@/server/analytics/posthog-server", () => ({
  captureServerPosthogEvent: posthogMocks.captureEvent,
}));

vi.mock("@/lib/utils/getBaseUrl", () => ({
  getCanonicalBaseUrl: () => baseUrlMocks.canonicalBaseUrl,
}));

type CatalogImporterRouterModule =
  typeof import("@/server/api/routers/catalog-importer");
let catalogImporterRouter: CatalogImporterRouterModule["catalogImporterRouter"];

beforeAll(async () => {
  ({ catalogImporterRouter } = await import(
    "@/server/api/routers/catalog-importer"
  ));
});

function importerCaller(verified = true) {
  stripeMocks.clerkUser.mockResolvedValue({
    email: "importer@example.com",
    emailAddresses: [
      {
        emailAddress: "Importer@example.com",
        verification: { status: verified ? "verified" : "unverified" },
      },
    ],
  });
  return catalogImporterRouter.createCaller({
    db: {} as TRPCInternalContext["db"],
    headers: new Headers(),
    _authUser: {
      id: "user-importer",
      clerkUserId: "clerk_importer",
      stripeCustomerId: "cus_importer",
      clerk: { email: "old@example.com" },
    } as unknown as TRPCInternalContext["_authUser"],
  });
}

function checkoutInput() {
  return {
    importId: "123e4567-e89b-42d3-a456-426614174000",
    entrySource: CATALOG_IMPORTER_ENTRY_SOURCE,
    returnTo: CATALOG_IMPORTER_RETURN_PATH,
  } as const;
}

describe("catalog importer checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stripeMocks.customersList.mockReturnValue([]);
    baseUrlMocks.canonicalBaseUrl = "https://daylilycatalog.test";
    delete process.env.PLAYWRIGHT_LOCAL_E2E;
    subscriptionMocks.syncStripeSubscriptionToKV.mockResolvedValue({
      status: "none",
    });

    stripeMocks.checkoutCreate.mockResolvedValue({
      url: "https://checkout.stripe.com/c/pay/cs_test_importer",
    });
    stripeMocks.pricesList.mockResolvedValue({
      data: [
        {
          id: "price_test_monthly",
          type: "recurring",
          product: "prod_membership",
          active: true,
          currency: "usd",
          recurring: {
            interval: "month",
            interval_count: 1,
          },
          unit_amount: 1299,
          unit_amount_decimal: null,
        },
      ],
    });
  });

  it("requires sign-in and a verified account email before checkout", async () => {
    const anonymous = catalogImporterRouter.createCaller({
      db: {} as TRPCInternalContext["db"],
      headers: new Headers(),
      _authUser: null,
    });
    await expect(
      anonymous.createSignedInCheckout(checkoutInput()),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      importerCaller(false).createSignedInCheckout(checkoutInput()),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(stripeMocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it.each(["active", "past_due"])(
    "returns a member with a %s subscription to the saved import without checkout",
    async (status) => {
      subscriptionMocks.syncStripeSubscriptionToKV.mockResolvedValue({
        status,
      });
      await expect(
        importerCaller().createSignedInCheckout(checkoutInput()),
      ).resolves.toEqual({
        url: `/dashboard/imports?import_id=${checkoutInput().importId}&subscriptionSynced=1`,
      });
      expect(stripeMocks.checkoutCreate).not.toHaveBeenCalled();
    },
  );

  it("rejects client-supplied Stripe price IDs", async () => {
    const caller = importerCaller();

    await expect(
      caller.createSignedInCheckout({
        ...checkoutInput(),
        priceId: "price_client_supplied",
      } as never),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(stripeMocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it("claims a local checkout without creating profile or listing data", async () => {
    process.env.PLAYWRIGHT_LOCAL_E2E = "true";

    await withTempAppDb(async () => {
      const { db } = await import("@/server/db");
      const { createCaller } = await import("@/server/api/root");
      const { sessionId } = await createLocalE2ECheckoutSession({
        db,
        importId: checkoutInput().importId,
        email: LOCAL_E2E_CHECKOUT_EMAIL,
      });
      const user = await db.user.create({
        data: { clerkUserId: "clerk_importer_user" },
      });
      const authedCaller = createCaller(async () => ({
        db,
        headers: new Headers(),
        _authUser: {
          ...user,
          clerk: {
            email: "importer-onboarding+clerk_test@example.com",
            createdAt: Date.now(),
          },
        } as unknown as TRPCInternalContext["_authUser"],
      }));

      await expect(
        authedCaller.catalogImporter.claimCheckout({ sessionId }),
      ).resolves.toEqual({ ok: true });

      expect(posthogMocks.captureEvent.mock.calls[0]?.[0]).toMatchObject({
        event: "paid_activated",
        properties: {
          billing_option: "annual",
          import_id: checkoutInput().importId,
          source: "catalog_importer",
        },
      });

      const updatedUser = await db.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { stripeCustomerId: true },
      });
      expect(updatedUser.stripeCustomerId).toMatch(/^cus_e2e_/);
      await expect(
        db.userProfile.findUnique({ where: { userId: user.id } }),
      ).resolves.toBeNull();
      await expect(
        db.listing.count({ where: { userId: user.id } }),
      ).resolves.toBe(0);
    });
  });

  it("rejects a claim from a different account email", async () => {
    process.env.PLAYWRIGHT_LOCAL_E2E = "true";

    await withTempAppDb(async () => {
      const { db } = await import("@/server/db");
      const { createCaller } = await import("@/server/api/root");
      const { sessionId } = await createLocalE2ECheckoutSession({
        db,
        importId: checkoutInput().importId,
        email: LOCAL_E2E_CHECKOUT_EMAIL,
      });
      const user = await db.user.create({
        data: { clerkUserId: "clerk_wrong_email" },
      });
      const authedCaller = createCaller(async () => ({
        db,
        headers: new Headers(),
        _authUser: {
          ...user,
          clerk: { email: "other@example.com", createdAt: Date.now() },
        } as unknown as TRPCInternalContext["_authUser"],
      }));

      await expect(
        authedCaller.catalogImporter.claimCheckout({ sessionId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  });

  it("claims attributed Stripe checkouts and rejects legacy metadata", async () => {
    await withTempAppDb(async () => {
      const { db } = await import("@/server/db");
      const { createCaller } = await import("@/server/api/root");
      const { getCatalogImporterCheckoutStatus } = await import(
        "@/server/catalog-importer/checkout-service"
      );
      stripeMocks.checkoutRetrieve.mockResolvedValue({
        id: "cs_test_claim",
        metadata: {
          billing_choice: "stripe_checkout_upsell",
          entry_source: CATALOG_IMPORTER_ENTRY_SOURCE,
          import_id: checkoutInput().importId,
          membership_currency: "usd",
          membership_product_id: "prod_membership",
          return_to: CATALOG_IMPORTER_RETURN_PATH,
          source: "catalog_importer",
        },
        customer: "cus_claimed",
        customer_email: "paid@example.com",
        subscription: { status: "trialing" },
      });
      stripeMocks.lineItemsList.mockResolvedValue({
        data: [
          {
            price: {
              id: "price_test_annual",
              active: true,
              currency: "usd",
              product: "prod_membership",
              recurring: { interval: "year", interval_count: 1 },
              type: "recurring",
              unit_amount: 7999,
              unit_amount_decimal: null,
            },
          },
        ],
      });

      await expect(
        getCatalogImporterCheckoutStatus(db, "cs_test_claim"),
      ).resolves.toMatchObject({
        email: "paid@example.com",
        importId: checkoutInput().importId,
        isActive: true,
      });

      const user = await db.user.create({
        data: { clerkUserId: "clerk_claim_stripe_checkout" },
      });
      const caller = createCaller(async () => ({
        db,
        headers: new Headers(),
        _authUser: {
          ...user,
          clerk: { email: "paid@example.com", createdAt: Date.now() },
        } as unknown as TRPCInternalContext["_authUser"],
      }));

      await expect(
        caller.catalogImporter.claimCheckout({ sessionId: "cs_test_claim" }),
      ).resolves.toEqual({ ok: true });
      expect(subscriptionMocks.syncStripeSubscriptionToKV).toHaveBeenCalledWith(
        "cus_claimed",
      );
      expect(posthogMocks.captureEvent).toHaveBeenCalledWith({
        distinctId: "clerk_claim_stripe_checkout",
        event: "trial_started",
        properties: {
          $insert_id: "catalog-importer:trial_started:cs_test_claim",
          import_id: checkoutInput().importId,
          billing_option: "annual",
          source: "catalog_importer",
          source_page: "/catalog-importer/checkout/success",
          stripe_customer_id: "cus_claimed",
          subscription_status: "trialing",
        },
      });

      await expect(
        db.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { stripeCustomerId: true },
        }),
      ).resolves.toEqual({ stripeCustomerId: "cus_claimed" });

      stripeMocks.checkoutRetrieve.mockResolvedValue({
        id: "cs_test_legacy_onboarding",
        metadata: { flow: "anonymous_onboarding" },
      });
      await expect(
        getCatalogImporterCheckoutStatus(db, "cs_test_legacy_onboarding"),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
  });

  it("creates signed-in importer checkout through its own procedure", async () => {
    const caller = importerCaller();
    const input = checkoutInput();

    await caller.createSignedInCheckout(input);

    expect(stripeMocks.customersList).toHaveBeenCalledWith({
      email: "importer@example.com",
      expand: ["data.subscriptions"],
      limit: 100,
    });
    expect(stripeMocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: "cus_importer",
        cancel_url:
          "https://daylilycatalog.test/catalog-importer?checkout=canceled&import_id=123e4567-e89b-42d3-a456-426614174000",
        metadata: {
          userId: "user-importer",
          billing_choice: "stripe_checkout_upsell",
          membership_currency: "usd",
          membership_product_id: "prod_membership",
          source: "catalog_importer",
          import_id: input.importId,
          entry_source: CATALOG_IMPORTER_ENTRY_SOURCE,
        },
        line_items: [{ price: "price_test_monthly", quantity: 1 }],
        subscription_data: {
          metadata: {
            billing_choice: "stripe_checkout_upsell",
            membership_currency: "usd",
            membership_product_id: "prod_membership",
            source: "catalog_importer",
            import_id: input.importId,
            entry_source: CATALOG_IMPORTER_ENTRY_SOURCE,
          },
        },
        success_url: `https://daylilycatalog.test/subscribe/success?redirect=%2Fdashboard%2Fimports%3Fimport_id%3D${input.importId}`,
      }),
    );
  });

  it("uses /playground as cancel_url only when requested via allowlisted returnTo", async () => {
    const caller = importerCaller();
    const input = {
      ...checkoutInput(),
      importId: "playground-123e4567-e89b-42d3-a456-426614174000",
      returnTo: PLAYGROUND_RETURN_PATH,
    } as const;

    await caller.createSignedInCheckout(input);

    expect(stripeMocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        cancel_url:
          "https://daylilycatalog.test/playground?checkout=canceled&import_id=playground-123e4567-e89b-42d3-a456-426614174000",
        success_url: `https://daylilycatalog.test/subscribe/success?redirect=%2Fdashboard%2Fimports%3Fimport_id%3D${input.importId}`,
        metadata: {
          userId: "user-importer",
          billing_choice: "stripe_checkout_upsell",
          membership_currency: "usd",
          membership_product_id: "prod_membership",
          source: "catalog_importer",
          import_id: input.importId,
          entry_source: CATALOG_IMPORTER_ENTRY_SOURCE,
        },
      }),
    );

    stripeMocks.checkoutCreate.mockClear();
    for (const invalidReturnTo of [
      "/dashboard",
      "https://evil.example/playground",
      "/playground?catalog=abc",
    ]) {
      await expect(
        caller.createSignedInCheckout({
          ...checkoutInput(),
          returnTo: invalidReturnTo as never,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(stripeMocks.checkoutCreate).not.toHaveBeenCalled();
  });
});
