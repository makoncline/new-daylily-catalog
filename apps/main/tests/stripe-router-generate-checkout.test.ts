// @vitest-environment node

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TRPCInternalContext } from "@/server/api/trpc";

process.env.SKIP_ENV_VALIDATION = "1";
process.env.DATABASE_URL ??= "file:./tests/.tmp/stripe-router.sqlite";
process.env.CLERK_SECRET_KEY ??= "sk_test_clerk";
process.env.CLERK_WEBHOOK_SECRET ??= "whsec_test_clerk";
process.env.STRIPE_SECRET_KEY ??= "sk_test_stripe";
process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_test_stripe";
process.env.AWS_ACCESS_KEY_ID ??= "test";
process.env.AWS_SECRET_ACCESS_KEY ??= "test";
process.env.AWS_REGION ??= "us-east-1";
process.env.AWS_BUCKET_NAME ??= "test";
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ??= "pk_test_clerk";
process.env.NEXT_PUBLIC_CLOUDFLARE_URL ??= "https://example.com";

const stripeMocks = vi.hoisted(() => ({
  customersCreate: vi.fn(),
  customersList: vi.fn(),
  checkoutCreate: vi.fn(),
  billingPortalCreate: vi.fn(),
  pricesList: vi.fn(),
}));

const subscriptionMocks = vi.hoisted(() => ({
  syncStripeSubscriptionToKV: vi.fn(),
}));

vi.mock("@/server/clerk/sync-user", () => ({
  syncClerkUserToKV: async () => ({
    email: "new-user@example.com",
    emailAddresses: [
      {
        emailAddress: "new-user@example.com",
        verification: { status: "verified" },
      },
    ],
  }),
}));

vi.mock("@/server/stripe/client", () => ({
  getStripeClient: () => ({
    customers: {
      create: stripeMocks.customersCreate,
      list: stripeMocks.customersList,
    },
    checkout: {
      sessions: {
        create: stripeMocks.checkoutCreate,
      },
    },
    billingPortal: {
      sessions: {
        create: stripeMocks.billingPortalCreate,
      },
    },
    prices: {
      list: stripeMocks.pricesList,
    },
  }),
}));

vi.mock("@/server/stripe/sync-subscription", () => ({
  syncStripeSubscriptionToKV: subscriptionMocks.syncStripeSubscriptionToKV,
}));

vi.mock("@/lib/utils/getBaseUrl", () => ({
  getCanonicalBaseUrl: () => "https://daylilycatalog.com",
}));

type StripeRouterModule = typeof import("@/server/api/routers/stripe");
let stripeRouter: StripeRouterModule["stripeRouter"];

beforeAll(async () => {
  ({ stripeRouter } = await import("@/server/api/routers/stripe"));
});

interface MockDb {
  user: {
    update: ReturnType<typeof vi.fn>;
  };
}

function createMockDb(): MockDb {
  return {
    user: {
      update: vi.fn().mockResolvedValue(undefined),
    },
  };
}

function createCaller(
  db: MockDb,
  user: {
    id: string;
    stripeCustomerId: string | null;
    clerkEmail?: string;
  },
  headers = new Headers(),
) {
  return stripeRouter.createCaller({
    db: db as unknown as TRPCInternalContext["db"],
    _authUser: {
      id: user.id,
      clerkUserId: user.id,
      stripeCustomerId: user.stripeCustomerId,
      clerk: {
        email: user.clerkEmail ?? "test@example.com",
      },
    } as unknown as TRPCInternalContext["_authUser"],
    headers,
  });
}

describe("stripe.generateCheckout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stripeMocks.customersList.mockReturnValue([]);
    subscriptionMocks.syncStripeSubscriptionToKV.mockResolvedValue({
      status: "none",
    });
    stripeMocks.checkoutCreate.mockResolvedValue({
      url: "https://checkout.stripe.com/c/pay/test",
    });
    stripeMocks.pricesList.mockResolvedValue({
      data: [
        {
          id: "price_test_monthly",
          active: true,
          currency: "usd",
          product: "prod_membership",
          recurring: {
            interval: "month",
            interval_count: 1,
          },
          type: "recurring",
          unit_amount: 1299,
          unit_amount_decimal: null,
        },
      ],
    });
  });

  it("creates Stripe-hosted billing choice without a trial for an existing customer", async () => {
    const db = createMockDb();
    const caller = createCaller(db, {
      id: "user-1",
      stripeCustomerId: "cus_existing",
    });

    await caller.generateCheckout();

    expect(stripeMocks.customersCreate).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
    expect(subscriptionMocks.syncStripeSubscriptionToKV).toHaveBeenCalledWith(
      "cus_existing",
    );

    expect(stripeMocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: "cus_existing",
        mode: "subscription",
        line_items: [{ price: "price_test_monthly", quantity: 1 }],
        subscription_data: {
          metadata: {
            billing_choice: "stripe_checkout_upsell",
            membership_currency: "usd",
            membership_product_id: "prod_membership",
            source: "dashboard",
          },
        },
        metadata: {
          userId: "user-1",
          billing_choice: "stripe_checkout_upsell",
          membership_currency: "usd",
          membership_product_id: "prod_membership",
          source: "dashboard",
        },
        success_url: "https://daylilycatalog.com/subscribe/success",
        cancel_url: "https://daylilycatalog.com/dashboard",
      }),
    );
    expect(stripeMocks.checkoutCreate.mock.calls[0]?.[0]).not.toHaveProperty(
      "subscription_data.trial_period_days",
    );
  });

  it("creates the same hosted checkout for a new Stripe customer", async () => {
    stripeMocks.customersCreate.mockResolvedValue({
      id: "cus_new",
    });
    stripeMocks.customersList.mockReturnValue([
      { id: "cus_abandoned", subscriptions: { data: [], has_more: false } },
    ]);
    const db = createMockDb();
    const caller = createCaller(db, {
      id: "user-2",
      stripeCustomerId: null,
      clerkEmail: "new-user@example.com",
    });

    await caller.generateCheckout();

    expect(subscriptionMocks.syncStripeSubscriptionToKV).not.toHaveBeenCalled();
    expect(stripeMocks.customersCreate).toHaveBeenCalledWith(
      {
        email: "new-user@example.com",
        metadata: {
          userId: "user-2",
        },
      },
      { idempotencyKey: "customer:user:user-2" },
    );
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: "user-2" },
      data: { stripeCustomerId: "cus_new" },
    });
    expect(stripeMocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: "cus_new",
        line_items: [{ price: "price_test_monthly", quantity: 1 }],
        subscription_data: {
          metadata: {
            billing_choice: "stripe_checkout_upsell",
            membership_currency: "usd",
            membership_product_id: "prod_membership",
            source: "dashboard",
          },
        },
        success_url: "https://daylilycatalog.com/subscribe/success",
        cancel_url: "https://daylilycatalog.com/dashboard",
      }),
    );
  });

  it.each([
    {
      status: "active",
      subscriptions: { data: [{ status: "active" }], has_more: false },
    },
    { status: "past_due", subscriptions: undefined },
  ])(
    "blocks an unclaimed $status membership without linking it by email",
    async ({ status, subscriptions }) => {
      const db = createMockDb();
      stripeMocks.customersList.mockReturnValue([
        { id: "cus_abandoned", subscriptions: { data: [], has_more: false } },
        { id: "cus_guest", subscriptions },
      ]);
      subscriptionMocks.syncStripeSubscriptionToKV.mockResolvedValue({
        status,
      });
      await expect(
        createCaller(db, {
          id: "user-2",
          stripeCustomerId: null,
        }).generateCheckout(),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(
        subscriptionMocks.syncStripeSubscriptionToKV,
      ).toHaveBeenCalledTimes(1);
      expect(subscriptionMocks.syncStripeSubscriptionToKV).toHaveBeenCalledWith(
        "cus_guest",
      );
      expect(stripeMocks.customersCreate).not.toHaveBeenCalled();
      expect(stripeMocks.checkoutCreate).not.toHaveBeenCalled();
      expect(db.user.update).not.toHaveBeenCalled();
    },
  );

  it("ignores untrusted request hosts when generating checkout URLs", async () => {
    const db = createMockDb();
    const caller = createCaller(
      db,
      {
        id: "user-3",
        stripeCustomerId: "cus_existing",
      },
      new Headers({
        "x-forwarded-host": "evil.example",
        "x-forwarded-proto": "https",
      }),
    );

    await caller.generateCheckout();

    expect(stripeMocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: "https://daylilycatalog.com/subscribe/success",
        cancel_url: "https://daylilycatalog.com/dashboard",
      }),
    );
  });

  it("does not use client-supplied Stripe price IDs", async () => {
    const caller = createCaller(createMockDb(), {
      id: "user-4",
      stripeCustomerId: "cus_existing",
    });

    await caller.generateCheckout({ priceId: "price_attacker" } as never);

    expect(stripeMocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        line_items: [{ price: "price_test_monthly", quantity: 1 }],
      }),
    );
  });
});

describe("stripe.getPortalSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stripeMocks.customersList.mockReturnValue([]);
    stripeMocks.billingPortalCreate.mockResolvedValue({
      url: "https://billing.stripe.com/p/session/test",
    });
  });

  it("returns from the Stripe portal through subscription sync", async () => {
    const db = createMockDb();
    const caller = createCaller(
      db,
      {
        id: "user-1",
        stripeCustomerId: "cus_existing",
      },
      new Headers({
        "x-forwarded-host": "evil.example",
        "x-forwarded-proto": "https",
      }),
    );

    await caller.getPortalSession();

    expect(stripeMocks.billingPortalCreate).toHaveBeenCalledWith({
      customer: "cus_existing",
      return_url: "https://daylilycatalog.com/subscribe/success",
    });
  });
});
