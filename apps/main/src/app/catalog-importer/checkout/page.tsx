"use client";

import { SignOutButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { use, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { capturePosthogEvent } from "@/lib/analytics/posthog";
import {
  catalogImporterImportIdSchema,
  createCatalogImporterCheckoutSource,
} from "@/lib/catalog-importer-membership";
import { api } from "@/trpc/react";
import { CheckoutSignIn } from "./checkout-sign-in";
import { CheckoutStatusPage } from "./checkout-status-page";

export default function ImporterCheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ import_id?: string | string[] }>;
}) {
  const importId = catalogImporterImportIdSchema.safeParse(
    use(searchParams).import_id,
  ).data;
  const { isLoaded, userId } = useAuth();
  const started = useRef(false);
  const { mutate, error } =
    api.catalogImporter.createSignedInCheckout.useMutation();

  useEffect(() => {
    if (!isLoaded || !userId || !importId || started.current) return;
    started.current = true;
    const input = createCatalogImporterCheckoutSource(importId);
    const properties = {
      source: input.entrySource,
      import_id: input.importId,
      entry_source: input.entrySource,
    };
    mutate(input, {
      onSuccess: ({ url }) => {
        if (!url.startsWith("/")) {
          capturePosthogEvent("checkout_started", properties);
          capturePosthogEvent("checkout_redirect_ready", properties);
        }
        window.location.replace(url);
      },
      onError: () => capturePosthogEvent("checkout_failed", properties),
    });
  }, [importId, isLoaded, userId, mutate]);

  if (!importId || error) {
    return (
      <CheckoutStatusPage
        testId="catalog-importer-checkout-error"
        title="Checkout could not open"
        description={
          error?.data?.code === "CONFLICT" ||
          error?.data?.code === "PRECONDITION_FAILED"
            ? error.message
            : "Return to your catalog and try again. If you already paid, contact support."
        }
        actions={
          <>
            {error?.data?.code === "CONFLICT" && (
              <Button asChild>
                <Link href="/dashboard?subscriptionSynced=1">
                  Open dashboard
                </Link>
              </Button>
            )}
            {userId && error && (
              <SignOutButton redirectUrl="/catalog-importer">
                <Button variant="outline">Switch accounts</Button>
              </SignOutButton>
            )}
            <Button asChild variant="outline">
              <Link href="/catalog-importer">Return to catalog</Link>
            </Button>
            <Button asChild variant="outline">
              <a href="mailto:admin@daylilycatalog.com">Contact support</a>
            </Button>
          </>
        }
      />
    );
  }

  if (isLoaded && !userId) {
    return (
      <CheckoutSignIn
        returnTo={`/catalog-importer/checkout?import_id=${encodeURIComponent(importId)}`}
      />
    );
  }

  return (
    <p className="py-16 text-center" role="status">
      Checking your membership…
    </p>
  );
}
