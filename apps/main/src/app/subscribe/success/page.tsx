import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ClerkProvider, SignOutButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { CheckoutStatusPage } from "@/app/catalog-importer/checkout/checkout-status-page";
import { Button } from "@/components/ui/button";
import {
  CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH,
  getCatalogImporterMembershipCheckPath,
} from "@/lib/catalog-importer-membership";
import { CheckImportMembership } from "./check-import-membership";
import { tryCatch } from "@/lib/utils";
import { getUserByClerkId } from "@/server/api/trpc";
import { hasActiveSubscription } from "@/server/stripe/subscription-utils";
import { syncStripeSubscriptionToKV } from "@/server/stripe/sync-subscription";
import {
  getSafeSubscribeSuccessRedirect,
  withSubscribeSuccessSyncedParam,
} from "@/lib/utils/safe-redirect";

export const metadata: Metadata = {
  title: "Membership Status | Daylily Catalog",
  description: "Check your Daylily Catalog membership.",
};

async function syncMembership(userId: string) {
  const user = await getUserByClerkId(userId);
  if (!user?.stripeCustomerId) return null;
  return syncStripeSubscriptionToKV(user.stripeCustomerId);
}

export default async function SubscribeSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string | string[] }>;
}) {
  const [{ userId }, params] = await Promise.all([auth(), searchParams]);
  const destination = getSafeSubscribeSuccessRedirect(
    typeof params.redirect === "string" ? params.redirect : undefined,
  );
  const isImport =
    destination.split(/[?#]/, 1)[0] === CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH;
  const checkPath = getCatalogImporterMembershipCheckPath(destination);
  const signInPath = `/sign-in?returnTo=${encodeURIComponent(checkPath)}`;
  if (!userId) {
    redirect(isImport ? signInPath : "/");
  }

  const { data: subscription, error } = await tryCatch(syncMembership(userId));
  if (isImport && !hasActiveSubscription(subscription?.status)) {
    return (
      <main>
        <CheckoutStatusPage
          eyebrow="Daylily Catalog Pro"
          title="We couldn’t confirm your membership yet"
          description="Do not pay again. Wait a moment, then check again. If you used a different account, sign in with the email you used at checkout."
          actions={
            <>
              <CheckImportMembership destination={destination} />
              <ClerkProvider>
                <SignOutButton redirectUrl={signInPath}>
                  <Button type="button" variant="outline">
                    Switch accounts
                  </Button>
                </SignOutButton>
              </ClerkProvider>
              <Button asChild variant="outline">
                <a href="mailto:admin@daylilycatalog.com">Contact support</a>
              </Button>
            </>
          }
        />
      </main>
    );
  }
  if (error) throw error;
  if (!subscription) {
    console.error("No Stripe customer ID found for user", userId);
    redirect("/dashboard");
  }

  redirect(withSubscribeSuccessSyncedParam(destination));
}
