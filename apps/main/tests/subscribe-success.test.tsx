import type { PropsWithChildren } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SubscribeSuccessPage from "@/app/subscribe/success/page";

const { auth, getUserByClerkId, syncStripeSubscriptionToKV } = vi.hoisted(
  () => ({
    auth: vi.fn(),
    getUserByClerkId: vi.fn(),
    syncStripeSubscriptionToKV: vi.fn(),
  }),
);

vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("@/server/api/trpc", () => ({ getUserByClerkId }));
vi.mock("@/server/stripe/sync-subscription", () => ({
  syncStripeSubscriptionToKV,
}));
vi.mock("@clerk/nextjs", () => ({
  ClerkProvider: ({ children }: PropsWithChildren) => children,
  SignOutButton: ({
    children,
    redirectUrl,
  }: PropsWithChildren<{ redirectUrl: string }>) => (
    <div data-redirect-url={redirectUrl}>{children}</div>
  ),
}));

const importPath = "/dashboard/imports?import_id=draft%2B1";
const checkPath = `/subscribe/success?redirect=${encodeURIComponent(importPath)}`;
const signInPath = `/sign-in?returnTo=${encodeURIComponent(checkPath)}`;

function visit(redirect?: string) {
  return SubscribeSuccessPage({ searchParams: Promise.resolve({ redirect }) });
}

function expectRedirect(redirect: string | undefined, destination: string) {
  return expect(visit(redirect)).rejects.toHaveProperty(
    "digest",
    expect.stringContaining(`;${destination};`),
  );
}

describe("Subscription return", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    auth.mockResolvedValue({ userId: "user_grower" });
    getUserByClerkId.mockResolvedValue({ stripeCustomerId: "cus_grower" });
    syncStripeSubscriptionToKV.mockResolvedValue({ status: "none" });
  });

  it("keeps the import available until Stripe confirms membership", async () => {
    render(await visit(importPath));
    expect(screen.getByText(/Do not pay again/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Check again" })).toHaveAttribute(
      "href",
      checkPath,
    );
    expect(
      screen.getByRole("button", { name: "Switch accounts" }).parentElement,
    ).toHaveAttribute("data-redirect-url", signInPath);
    expect(
      screen.getByRole("link", { name: "Contact support" }),
    ).toHaveAttribute("href", "mailto:admin@daylilycatalog.com");

    syncStripeSubscriptionToKV.mockResolvedValue({ status: "active" });
    await expectRedirect(importPath, `${importPath}&subscriptionSynced=1`);
    expect(syncStripeSubscriptionToKV).toHaveBeenCalledTimes(2);
    expect(syncStripeSubscriptionToKV).toHaveBeenLastCalledWith("cus_grower");
  });

  it("returns a trial member to a legacy import link", async () => {
    syncStripeSubscriptionToKV.mockResolvedValue({ status: "trialing" });
    await expectRedirect(
      "/dashboard/imports",
      "/dashboard/imports?subscriptionSynced=1",
    );
  });

  it("keeps the membership check when sign-in expires", async () => {
    auth.mockResolvedValue({ userId: null });
    await expectRedirect(importPath, signInPath);
    expect(getUserByClerkId).not.toHaveBeenCalled();
  });

  it.each([null, { stripeCustomerId: null }])(
    "offers account recovery without a customer for %j",
    async (user) => {
      getUserByClerkId.mockResolvedValue(user);
      render(await visit(importPath));
      expect(
        screen.getByRole("button", { name: "Switch accounts" }),
      ).toBeVisible();
      expect(syncStripeSubscriptionToKV).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["account", getUserByClerkId],
    ["membership", syncStripeSubscriptionToKV],
  ] as const)(
    "lets the grower repeat a failed %s lookup",
    async (_, lookup) => {
      lookup.mockRejectedValue(new Error("Service unavailable"));
      render(await visit(importPath));
      expect(screen.getByRole("link", { name: "Check again" })).toHaveAttribute(
        "href",
        checkPath,
      );
    },
  );

  it("preserves normal dashboard and billing portal returns without an active subscription", async () => {
    await expectRedirect(undefined, "/dashboard?subscriptionSynced=1");
    const portal = "https://billing.stripe.com/p/session/test";
    await expectRedirect(portal, portal);
  });
});
