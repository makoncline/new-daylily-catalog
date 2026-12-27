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
  const { isLoading, isFetching, isPro } = usePro();
  const { userId } = useDashboardDb();
  const { userId: clerkUserId } = useAuth();
  const [checkout, setCheckout] =
    useState<ReturnType<typeof readImportCheckout>>(null);
  const startedLoading = useRef(false);
  const [savedDraft, setSavedDraft] = useState<
    CatalogImporterDraft | null | undefined
  >(undefined);
  const unavailable =
    expectedImportId && savedDraft?.projectId !== expectedImportId;
  const initialDraft = unavailable ? null : (savedDraft ?? null);
  const differentOwner = initialDraft?.importOwnerId
    ? initialDraft.importOwnerId !== userId
    : Boolean(checkout && checkout.clerkUserId !== clerkUserId);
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
  const loadDraft = useCallback((node: HTMLDivElement | null) => {
    if (!node || startedLoading.current) return;

    startedLoading.current = true;
    void readCatalogImporterDraft()
      .then((draft) => {
        setCheckout(readImportCheckout(draft?.projectId));
        setSavedDraft(draft);
      })
      .catch(() => setSavedDraft(null));
  }, []);

  return (
    <PrivateCatalog
      id="dashboard-catalog-import-workflow"
      ref={loadDraft}
      className="scroll-mt-4"
      data-ph-capture-attribute-flow="catalog-importer"
      data-ph-capture-attribute-import_id={initialDraft?.projectId}
      data-ph-capture-attribute-step="dashboard-import"
    >
      {savedDraft === undefined || isLoading || (!isPro && isFetching) ? (
        <p
          className="text-muted-foreground flex items-center gap-2 py-8 text-sm"
          role="status"
        >
          <Spinner />
          Checking your import…
        </p>
      ) : unavailable ? (
        <FindImport
          fromPlayground={expectedImportId.startsWith("playground-")}
          differentDraft={Boolean(savedDraft)}
        />
      ) : initialDraft?.projectId &&
        (differentOwner || (!isPro && checkout?.confirming)) ? (
        <RecoverMembership
          projectId={initialDraft.projectId}
          differentOwner={differentOwner}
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
      ) : (
        <DashboardCatalogImporter initialDraft={initialDraft} />
      )}
    </PrivateCatalog>
  );
}

function RecoverMembership({
  projectId,
  differentOwner,
}: {
  projectId: string;
  differentOwner: boolean;
}) {
  const path = getCatalogImporterMembershipPath(projectId);
  const check = getCatalogImporterMembershipCheckPath(path);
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
          : "Do not pay again. Check whether your membership is ready."}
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
          ? "Open Playground in the browser you used before checkout. Choose “Review listings” or upload your spreadsheet again."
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
