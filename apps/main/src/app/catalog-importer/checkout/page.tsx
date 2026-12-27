"use client";

import { SignOutButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import {
  importCheckoutResumePath,
  rememberImportCheckout,
} from "@/lib/catalog-import-checkout-attempt";
import { Button } from "@/components/ui/button";
import { capturePosthogEvent } from "@/lib/analytics/posthog";
import {
  catalogImporterImportIdSchema,
  createCatalogImporterCheckoutSource,
  getCatalogImporterCheckoutPath,
  getCatalogImporterMembershipPath,
  parseCatalogImporterReturnPath,
} from "@/lib/catalog-importer-membership";
import { readCatalogImporterDraft } from "@/lib/catalog-importer-draft";
import { api } from "@/trpc/react";
import { CheckoutSignIn } from "./checkout-sign-in";
import { CheckoutStatusPage } from "./checkout-status-page";

export default function ImporterCheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{
    import_id?: string | string[];
    return_to?: string | string[];
  }>;
}) {
  const params = use(searchParams);
  const importId = catalogImporterImportIdSchema.safeParse(
    params.import_id,
  ).data;
  const returnPath = parseCatalogImporterReturnPath(params.return_to);
  const { isLoaded, userId } = useAuth();
  const started = useRef(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const { mutate, error } =
    api.catalogImporter.createSignedInCheckout.useMutation();

  useEffect(() => {
    if (!isLoaded || !userId || !importId || started.current) return;
    let canceled = false;
    void readCatalogImporterDraft().then((draft) => {
      if (canceled || started.current) return;
      started.current = true;
      const resume =
        draft?.projectId === importId
          ? importCheckoutResumePath(importId, userId)
          : getCatalogImporterMembershipPath(importId);
      if (resume) {
        window.location.replace(resume);
        return;
      }
      const input = createCatalogImporterCheckoutSource(importId, returnPath);
      const properties = {
        source: input.entrySource,
        import_id: input.importId,
        entry_source: input.entrySource,
      };
      mutate(input, {
        onSuccess: ({ url }) => {
          if (!url.startsWith("/")) {
            try {
              rememberImportCheckout(importId, userId);
            } catch {
              setSaveFailed(true);
              return;
            }
            capturePosthogEvent("checkout_started", properties);
            capturePosthogEvent("checkout_redirect_ready", properties);
          }
          window.location.replace(url);
        },
        onError: () => capturePosthogEvent("checkout_failed", properties),
      });
    });
    return () => {
      canceled = true;
    };
  }, [importId, isLoaded, mutate, returnPath, userId]);

  if (!importId || error || saveFailed) {
    return (
      <CheckoutStatusPage
        testId="catalog-importer-checkout-error"
        title="Checkout could not open"
        description={
          saveFailed
            ? "This browser could not save your checkout. Return to your catalog and download your list before changing your browser settings."
            : error?.data?.code === "CONFLICT" ||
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
              <SignOutButton redirectUrl={returnPath}>
                <Button variant="outline">Switch accounts</Button>
              </SignOutButton>
            )}
            <Button asChild variant="outline">
              <Link href={returnPath}>Return to catalog</Link>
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
        returnTo={
          getCatalogImporterCheckoutPath(importId, returnPath) ?? returnPath
        }
        returnPath={returnPath}
      />
    );
  }

  return (
    <p className="py-16 text-center" role="status">
      Checking your membership…
    </p>
  );
}
