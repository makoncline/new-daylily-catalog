"use client";

import { PrivateCatalog } from "@/components/private-catalog";
import { useCallback, useEffect, useRef, useState } from "react";
import { SignOutButton, useAuth } from "@clerk/nextjs";
import { useDashboardDb } from "@/app/dashboard/_components/dashboard-db-provider";
import {
  readImportCheckout,
  updateImportCheckout,
} from "@/lib/catalog-import-checkout-attempt";
import {
  getCatalogImporterMembershipPath,
  getCatalogImporterMembershipCheckPath,
} from "@/lib/catalog-importer-membership";
import Link from "next/link";
import { PlaygroundSource } from "./playground-source";
import { loadPlaygroundReview } from "@/app/(public)/playground/_lib/playground-import";
import { currentPlaygroundPublication } from "@/app/(public)/playground/_lib/playground-publication";
import { usePrivateColumnReview } from "@/hooks/use-private-column-review";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  readCatalogImporterDraft,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import { usePro } from "@/hooks/use-pro";
import { DashboardCatalogImporter } from "./dashboard-catalog-importer";
import { IMPORT_BUILDER_HREF } from "./dashboard-import-config";
import { DashboardImportProGate } from "./dashboard-import-pro-gate";

export function DashboardCatalogImporterClient({
  expectedImportId,
}: {
  expectedImportId?: string;
}) {
  const { isLoading, isFetching, isPro, subscriptionStatus } = usePro();
  const { userId } = useDashboardDb();
  const { userId: clerkUserId } = useAuth();
  const [checkout, setCheckout] =
    useState<ReturnType<typeof readImportCheckout>>(null);
  const startedLoading = useRef(false);
  const [playground, setPlayground] =
    useState<Awaited<ReturnType<typeof loadPlaygroundReview>>>(null);
  const [reviewError, setReviewError] = useState(false);
  const [savedDraft, setSavedDraft] = useState<
    CatalogImporterDraft | null | undefined
  >(undefined);
  const unavailable =
    expectedImportId && savedDraft?.projectId !== expectedImportId;
  const initialDraft = unavailable ? null : (savedDraft ?? null);
  const differentOwner =
    (!!initialDraft?.importOwnerId && initialDraft.importOwnerId !== userId) ||
    (!!checkout && checkout.clerkUserId !== clerkUserId);
  useEffect(() => {
    if (
      initialDraft &&
      !differentOwner &&
      isPro &&
      !isFetching &&
      checkout?.confirming
    ) {
      updateImportCheckout(checkout.projectId, "confirmed");
    }
  }, [checkout, differentOwner, initialDraft, isFetching, isPro]);
  const columnReview = usePrivateColumnReview(
    initialDraft?.mapping,
    initialDraft?.parsedSpreadsheet?.sheets[initialDraft.selectedSheetIndex],
    initialDraft?.headerRowIndex,
  );
  const loadDraft = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || startedLoading.current) return;

      startedLoading.current = true;
      if (
        expectedImportId?.startsWith("playground-") &&
        currentPlaygroundPublication() === expectedImportId
      ) {
        void loadPlaygroundReview(expectedImportId)
          .then((review) => {
            setCheckout(readImportCheckout(expectedImportId));
            setPlayground(review);
            setSavedDraft(review?.draft ?? null);
          })
          .catch(() => {
            setReviewError(true);
            setSavedDraft(null);
          });
        return;
      }
      void readCatalogImporterDraft()
        .then((draft) => {
          setCheckout(readImportCheckout(draft?.projectId));
          setSavedDraft(draft);
        })
        .catch(() => setSavedDraft(null));
    },
    [expectedImportId],
  );

  return (
    <PrivateCatalog
      id="dashboard-catalog-import-workflow"
      ref={loadDraft}
      className="scroll-mt-4"
      data-ph-capture-attribute-flow="catalog-importer"
      data-ph-capture-attribute-import_id={initialDraft?.projectId}
      data-ph-capture-attribute-step="dashboard-import"
    >
      {!expectedImportId && <PlaygroundSource member={isPro} />}
      {savedDraft === undefined || isLoading || (!isPro && isFetching) ? (
        <p
          className="text-muted-foreground flex items-center gap-2 py-8 text-sm"
          role="status"
        >
          <Spinner />
          {expectedImportId?.startsWith("playground-")
            ? "Checking your catalog…"
            : "Checking your import…"}
        </p>
      ) : reviewError ? (
        <div className="space-y-3">
          <p role="alert">
            We couldn’t check your Playground listings. Nothing was published.
          </p>
          <Button onClick={() => window.location.reload()}>Try again</Button>
          <Button variant="link" asChild>
            <Link href="/playground">Open Playground</Link>
          </Button>
        </div>
      ) : unavailable ? (
        <FindImport
          fromPlayground={expectedImportId.startsWith("playground-")}
          differentDraft={
            !expectedImportId.startsWith("playground-") && Boolean(savedDraft)
          }
        />
      ) : initialDraft?.projectId &&
        (differentOwner ||
          (!isPro &&
            (checkout?.confirming || (playground && !subscriptionStatus)))) ? (
        <RecoverMembership
          projectId={initialDraft.projectId}
          differentOwner={differentOwner}
          confirming={!!checkout?.confirming}
        />
      ) : columnReview ? (
        <div className="space-y-3">
          {columnReview}
          <Link className="underline" href={IMPORT_BUILDER_HREF}>
            Review columns
          </Link>
        </div>
      ) : !isPro ? (
        <DashboardImportProGate initialDraft={initialDraft} />
      ) : playground?.needsNewReview ? (
        <div className="space-y-3 py-4">
          <p className="wrap-anywhere">
            {playground.draft.importListTitle
              ? `Start a new review for “${playground.draft.importListTitle}”`
              : "Start a new review"}{" "}
            to keep these listings separate from “
            {playground.saved?.importListTitle}”.
          </p>
          <PlaygroundSource member restart />
        </div>
      ) : (
        <DashboardCatalogImporter
          initialDraft={initialDraft}
          playground={playground ?? undefined}
        />
      )}
    </PrivateCatalog>
  );
}

function RecoverMembership({
  projectId,
  differentOwner,
  confirming,
}: {
  projectId: string;
  differentOwner: boolean;
  confirming: boolean;
}) {
  const path = getCatalogImporterMembershipPath(projectId);
  const check = confirming ? getCatalogImporterMembershipCheckPath(path) : path;
  return (
    <section
      role="status"
      className="flex max-w-lg flex-col items-start gap-4 py-4"
    >
      <h2 className="text-xl font-semibold">
        {differentOwner
          ? "This import belongs to another account"
          : "Check your membership"}
      </h2>
      <p className="text-muted-foreground text-sm leading-6">
        {differentOwner
          ? "Sign in with the account you used for this import."
          : confirming
            ? "Do not pay again. Check whether your membership is ready."
            : "We couldn’t confirm your membership. Your list is still in Playground."}
      </p>
      {differentOwner ? (
        <SignOutButton
          redirectUrl={`/sign-in?returnTo=${encodeURIComponent(path)}`}
        >
          <Button>Switch accounts</Button>
        </SignOutButton>
      ) : (
        <Button asChild>
          <a href={check}>Check again</a>
        </Button>
      )}
      {projectId.startsWith("playground-") && (
        <Link className="underline" href="/playground">
          Back to Playground
        </Link>
      )}
    </section>
  );
}

function FindImport({
  differentDraft,
  fromPlayground,
}: {
  differentDraft: boolean;
  fromPlayground: boolean;
}) {
  return (
    <section
      className="flex max-w-lg flex-col items-start gap-4 py-4"
      role="status"
    >
      <h2 className="text-xl font-semibold">
        {differentDraft
          ? "This browser has a different draft"
          : fromPlayground
            ? "Find your Playground list"
            : "Find your import"}
      </h2>
      <p className="text-muted-foreground text-sm leading-6">
        {fromPlayground
          ? "Use the same browser you used for Playground. Open your list and choose “Review for my catalog”."
          : "Open your import in the browser you used before checkout or upload your spreadsheet again."}
      </p>
      <Button asChild>
        <Link href={fromPlayground ? "/playground" : IMPORT_BUILDER_HREF}>
          {fromPlayground ? "Open Playground" : "Open import builder"}
        </Link>
      </Button>
    </section>
  );
}
