"use client";

import { PrivateCatalog } from "@/components/private-catalog";
import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { usePrivateColumnReview } from "@/hooks/use-private-column-review";
import { Spinner } from "@/components/ui/spinner";
import {
  readCatalogImporterDraft,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import { usePro } from "@/hooks/use-pro";
import { DashboardCatalogImporter } from "./dashboard-catalog-importer";
import { IMPORT_BUILDER_HREF } from "./dashboard-import-config";
import { DashboardImportProGate } from "./dashboard-import-pro-gate";

export function DashboardCatalogImporterClient() {
  const { isLoading, isFetching, isPro } = usePro();
  const startedLoading = useRef(false);
  const [initialDraft, setInitialDraft] = useState<
    CatalogImporterDraft | null | undefined
  >(undefined);
  const columnReview = usePrivateColumnReview(
    initialDraft?.mapping,
    initialDraft?.parsedSpreadsheet?.sheets[initialDraft.selectedSheetIndex],
    initialDraft?.headerRowIndex,
  );
  const loadDraft = useCallback((node: HTMLDivElement | null) => {
    if (!node || startedLoading.current) return;

    startedLoading.current = true;
    void readCatalogImporterDraft()
      .then(setInitialDraft)
      .catch(() => setInitialDraft(null));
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
      {initialDraft === undefined || isLoading || (!isPro && isFetching) ? (
        <p
          className="text-muted-foreground flex items-center gap-2 py-8 text-sm"
          role="status"
        >
          <Spinner />
          Checking your import…
        </p>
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
