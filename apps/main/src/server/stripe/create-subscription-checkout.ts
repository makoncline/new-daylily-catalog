import { TRPCError } from "@trpc/server";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";
import type { TRPCInternalContext } from "@/server/api/trpc";
import { getStripeClient } from "@/server/stripe/client";
import {
  getMembershipCheckoutPrice,
  HOSTED_BILLING_CHOICE,
} from "@/server/stripe/membership-checkout-price";
import {
  hasActiveSubscription,
  needsBillingAttention,
} from "@/server/stripe/subscription-utils";
import { syncClerkUserToKV } from "@/server/clerk/sync-user";
import { syncStripeSubscriptionToKV } from "@/server/stripe/sync-subscription";

type AuthenticatedUser = NonNullable<TRPCInternalContext["_authUser"]>;

export async function createSubscriptionCheckout({
  activeSubscriptionPath,
  cancelPath,
  db,
  metadata,
  successPath,
  user,
}: {
  activeSubscriptionPath?: string;
  cancelPath: string;
  db: TRPCInternalContext["db"];
  metadata: Record<string, string>;
  successPath: string;
  user: AuthenticatedUser;
}) {
  const baseUrl = getCanonicalBaseUrl();
  const stripe = getStripeClient();
  const clerk = user.clerkUserId
    ? await syncClerkUserToKV(user.clerkUserId)
    : null;
  const email = clerk?.email.toLowerCase();
  if (
    !email ||
    !clerk?.emailAddresses?.some(
      (address) =>
        address.emailAddress.toLowerCase() === email &&
        address.verification?.status === "verified",
    )
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Verify your account email before starting checkout.",
    });
  }
  let stripeCustomerId = user.stripeCustomerId;

  if (stripeCustomerId) {
    const subscription = await syncStripeSubscriptionToKV(stripeCustomerId);

    if (hasActiveSubscription(subscription.status)) {
      if (activeSubscriptionPath) return { url: activeSubscriptionPath };
      throw new TRPCError({
        code: "CONFLICT",
        message: "An active subscription already exists for this account.",
      });
    }

    if (needsBillingAttention(subscription.status)) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "This account already has a subscription that needs a billing update.",
      });
    }
  }

  // Guest purchases can have a different Stripe customer. Never grant access by email alone.
  for await (const customer of stripe.customers.list({
    email,
    expand: ["data.subscriptions"],
    limit: 100,
  })) {
    if (customer.id === stripeCustomerId) continue;
    const { subscriptions } = customer;
    if (
      subscriptions &&
      !subscriptions.has_more &&
      subscriptions.data.length === 0
    )
      continue;
    const { status } = await syncStripeSubscriptionToKV(customer.id);
    if (hasActiveSubscription(status) || needsBillingAttention(status)) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "This email already has a membership. Please don’t pay again. Use your original checkout link or contact support.",
      });
    }
  }

  const checkoutPrice = await getMembershipCheckoutPrice();
  if (!stripeCustomerId) {
    const customer = await stripe.customers.create(
      {
        email,
        metadata: {
          userId: user.id,
        },
      },
      { idempotencyKey: `customer:user:${user.id}` },
    );
    stripeCustomerId = customer.id;

    await db.user.update({
      where: { id: user.id },
      data: { stripeCustomerId: customer.id },
    });
  }

  // Always bind Checkout to the Customer. Stripe's one-subscription setting
  // handles concurrent sessions.
  const hasMetadata = Object.keys(metadata).length > 0;
  const session = await stripe.checkout.sessions.create({
    customer: stripeCustomerId,
    mode: "subscription",
    line_items: [
      {
        price: checkoutPrice.priceId,
        quantity: 1,
      },
    ],
    subscription_data: {
      metadata: {
        billing_choice: HOSTED_BILLING_CHOICE,
        membership_currency: checkoutPrice.currency,
        membership_product_id: checkoutPrice.productId,
        ...(hasMetadata ? metadata : {}),
      },
    },
    success_url: `${baseUrl}${successPath}`,
    cancel_url: `${baseUrl}${cancelPath}`,
    metadata: {
      userId: user.id,
      billing_choice: HOSTED_BILLING_CHOICE,
      membership_currency: checkoutPrice.currency,
      membership_product_id: checkoutPrice.productId,
      ...metadata,
    },
  });

  if (!session.url) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Failed to create checkout session",
    });
  }

  return { url: session.url };
}
