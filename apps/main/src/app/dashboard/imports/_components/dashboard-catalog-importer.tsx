"use client";

import { useState } from "react";
import type { PlaygroundReviewState } from "@/hooks/use-catalog-importer-session";
import {
  CatalogGardenNameField,
  PlaygroundPublishReview,
} from "./playground-publish-review";
import { AlertCircle } from "lucide-react";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { formatPrice } from "@/lib/utils";
import { getCatalogImportExistingListingDifferences } from "@/lib/catalog-import-existing-listings";
import type { CatalogImporterDraft } from "@/lib/catalog-importer-draft";
import { DashboardImportExcludedRows } from "./dashboard-import-excluded-rows";
import { DashboardImportAlreadyExistingRows } from "./dashboard-import-existing-listings";
import { DashboardPublicCatalogLink } from "@/app/dashboard/_components/dashboard-public-catalog-link";
import { PlaygroundSource } from "./playground-source";
import { DashboardImportStartOver } from "./dashboard-import-start-over";
import { DashboardImportTable } from "./dashboard-import-table";
import {
  IMPORT_BATCH_SIZE,
  IMPORT_BUILDER_HREF,
} from "./dashboard-import-config";
import { useDashboardCatalogImport } from "./use-dashboard-catalog-import";

function focusUpdate(node: HTMLElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView?.({ block: "center" });
}

const CHECK_FAILURE_COPY = {
  owner: {
    title: "This import belongs to another account",
    description:
      "Sign in to the account that started the import and retry, or start over to begin a new import.",
  },
  catalog: {
    title: "Your existing catalog could not be checked",
    description: "Your import is still saved locally.",
  },
  "list-missing": {
    title: "The saved list for this import was not found",
    description:
      "It may have been deleted, or it may belong to another account. Sign in to the right account and retry, or start over to begin a new import. Your import is still saved locally.",
  },
  "list-renamed": {
    title: "The saved list for this import was renamed",
    description:
      "Restore the original list name and retry, or start over to begin a new import. Your import is still saved locally.",
  },
} as const;

export function DashboardCatalogImporter({
  initialDraft,
  playground,
}: {
  initialDraft: CatalogImporterDraft | null;
  playground?: PlaygroundReviewState;
}) {
  const review = useDashboardCatalogImport(initialDraft, playground);
  const [step, setStep] = useState<"review" | "choose" | "publish">("review");
  const {
    additionalCount,
    selectRemaining,
    resetSelection,
    progress,
    possibleCount,
    batchResult,
    canShareCatalog,
    directPlayground,
    canViewPartialCatalog,
    builderExcludedRows,
    checkingCatalog,
    checkFailure,
    retryCheck,
    existingMatchRows,
    getSourceCellsForRow,
    hasPreparedRows,
    hasSpreadsheet,
    importedRows,
    importListingCount,
    savedListCount,
    importedRowCount,
    importError,
    reviewWarning,
    isImporting,
    isRefreshing,
    issueRows,
    keepBoth,
    offerPairs,
    liveAnnouncement,
    listTitle,
    listId,
    setListTitle,
    storageWarning,
    projectId,
    readyRows,
    refreshWarning,
    retryRefresh,
    reviewRows,
    runImport,
    selectionHasNewListings,
    selectionHasExistingListings,
    publicName,
    checkingGardenName,
    retryGardenNameCheck,
    selectedReadyRows,
    selectedRowIds,
    setRowSelected,
    setRowsSelected,
    startOver,
  } = review;
  if (!hasPreparedRows) {
    return (
      <section
        className="flex max-w-xl flex-col gap-6 py-4"
        aria-labelledby="dashboard-import-empty-heading"
      >
        <div className="flex flex-col gap-2">
          <h2
            id="dashboard-import-empty-heading"
            className="text-xl font-semibold tracking-tight"
          >
            {hasSpreadsheet
              ? "Finish building your import"
              : "Import a spreadsheet"}
          </h2>
          <p className="text-muted-foreground text-sm leading-6">
            {hasSpreadsheet
              ? "Map the spreadsheet, review cultivar matches, and fix data in the shared import builder."
              : "Upload a file to check your listings before you publish."}
          </p>
        </div>
        <div>
          <Button asChild>
            <Link href={IMPORT_BUILDER_HREF}>
              {hasSpreadsheet ? "Continue building import" : "Build import"}
            </Link>
          </Button>
        </div>
      </section>
    );
  }

  if (checkingCatalog) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 py-8 text-sm">
        <Spinner />
        Checking your existing catalog…
      </p>
    );
  }

  if (checkFailure) {
    const copy = CHECK_FAILURE_COPY[checkFailure];
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>{copy.title}</AlertTitle>
          <AlertDescription>{copy.description}</AlertDescription>
        </Alert>
        {storageWarning ? <p role="alert">{storageWarning}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={retryCheck}>
            Retry check
          </Button>
          {playground &&
            (checkFailure === "list-missing" ||
              checkFailure === "list-renamed") && <PlaygroundSource restart />}
          {!playground && checkFailure !== "catalog" ? (
            <DashboardImportStartOver onStartOver={startOver} />
          ) : null}
        </div>
      </div>
    );
  }

  if (
    playground &&
    step !== "choose" &&
    !importError &&
    !storageWarning &&
    !refreshWarning
  ) {
    if (
      step === "publish" &&
      canShareCatalog &&
      !readyRows.length &&
      batchResult?.totalCreatedCount
    ) {
      return (
        <section className="mx-auto flex max-w-lg flex-col gap-4 py-4">
          <DashboardPublicCatalogLink
            projectId={projectId}
            directPlayground={directPlayground}
            showPublishedHeading
          />
          <Link
            className="text-primary w-fit text-sm font-medium underline underline-offset-4"
            href={
              review.singleListingId
                ? "/dashboard/listings?editing=" +
                  encodeURIComponent(review.singleListingId) +
                  "#listing-images"
                : "/dashboard/listings"
            }
          >
            {review.singleListingId ? "Add photos" : "Edit listings and photos"}
          </Link>
          {listId && (
            <Link className="underline" href={`/dashboard/lists/${listId}`}>
              View saved list
            </Link>
          )}
        </section>
      );
    }
    if (
      (step === "publish" && isImporting) ||
      (selectedReadyRows.length > 0 &&
        selectedReadyRows.length === initialDraft?.matchedRows?.length &&
        !existingMatchRows.length &&
        !reviewWarning)
    ) {
      return (
        <PlaygroundPublishReview
          review={review}
          onCustomize={() => setStep("choose")}
          onPublish={() => {
            setStep("publish");
            void runImport();
          }}
        />
      );
    }
  }

  const changedListings =
    playground || initialDraft?.parsedSpreadsheet?.source === "playground"
      ? existingMatchRows.flatMap(({ comparable, match }) => {
          const saved = match.listings[0];
          return saved &&
            match.kind === "exact" &&
            getCatalogImportExistingListingDifferences(comparable, saved).length
            ? [saved]
            : [];
        })
      : [];
  const hasExactMatches = existingMatchRows.length > possibleCount;
  const hasSavedRows = importedRows.length > 0 || hasExactMatches;
  const addedThisVisit = batchResult?.totalCreatedCount ?? 0;
  const leftUnchecked = canShareCatalog && readyRows.length > 0;
  function summaryHeading() {
    if (leftUnchecked)
      return `${importListingCount.toLocaleString()} ${importListingCount === 1 ? "listing" : "listings"} saved`;
    if (!readyRows.length) {
      if (possibleCount) return "Check possible matches";
      if (changedListings.length) return "Review saved listings";
      return hasSavedRows
        ? "All ready listings are in your catalog"
        : "No listings can be imported yet";
    }
    if (batchResult)
      return readyRows.length === 1
        ? "1 listing remains"
        : `${readyRows.length.toLocaleString()} listings remain`;
    return readyRows.length === 1
      ? "1 listing is ready to import"
      : `${readyRows.length.toLocaleString()} listings are ready to import`;
  }
  const buyerView = canViewPartialCatalog ? (
    <DashboardPublicCatalogLink projectId={projectId} inProgress />
  ) : null;
  const importButton =
    readyRows.length > 0 ? (
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          className="h-11 w-full sm:w-auto"
          disabled={selectedReadyRows.length === 0 || isImporting}
        >
          {isImporting ? (
            <>
              <Spinner />
              Importing…
            </>
          ) : selectedReadyRows.length === 0 ? (
            "Import selected"
          ) : (
            `Import ${selectedReadyRows.length.toLocaleString()} ${
              selectedReadyRows.length === 1 ? "listing" : "listings"
            }`
          )}
        </Button>
      </AlertDialogTrigger>
    ) : null;
  const showListFirst =
    hasExactMatches || !!initialDraft?.importListTitle?.trim();
  const canNameList =
    !listId &&
    !canShareCatalog &&
    (readyRows.length > 0 || (hasExactMatches && importListingCount === 0));
  const namedListField = canNameList ? (
    <div className="flex max-w-md flex-col gap-2">
      <Label htmlFor="import-list-title">
        Save together in a named list (optional)
      </Label>
      <Input
        id="import-list-title"
        value={listTitle}
        maxLength={200}
        disabled={isImporting}
        onChange={(event) => setListTitle(event.target.value)}
        placeholder="Club plant sale"
        aria-describedby={hasExactMatches ? "import-list-help" : undefined}
      />
      {hasExactMatches ? (
        <p id="import-list-help" className="text-muted-foreground text-sm">
          Name a list to include exact matches without creating duplicates.
        </p>
      ) : null}
    </div>
  ) : null;

  return (
    <AlertDialog>
      <div
        className="flex min-w-0 flex-col gap-10"
        data-ph-capture-attribute-flow="catalog-importer"
        data-ph-capture-attribute-import_id={projectId}
        data-ph-capture-attribute-step="dashboard-import"
      >
        <section
          className="flex flex-col gap-8"
          aria-labelledby="import-summary-heading"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-2">
              <h2
                id="import-summary-heading"
                tabIndex={-1}
                ref={canShareCatalog && batchResult ? focusUpdate : undefined}
                className="text-xl font-semibold tracking-tight focus:outline-none"
              >
                {summaryHeading()}
              </h2>
              {leftUnchecked ? (
                <p className="text-muted-foreground text-sm">
                  {readyRows.length.toLocaleString()} left unchecked.
                </p>
              ) : readyRows.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span
                    className="font-medium"
                    role="status"
                    tabIndex={-1}
                    ref={progress ? focusUpdate : undefined}
                  >
                    {progress
                      ? `${progress.saved.toLocaleString()} of ${progress.total.toLocaleString()} saved. Keep this page open.`
                      : `${selectedReadyRows.length.toLocaleString()} of ${readyRows.length.toLocaleString()} selected.`}
                  </span>
                  {!isImporting && readyRows.length > IMPORT_BATCH_SIZE ? (
                    additionalCount > 0 ? (
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto p-0"
                        onClick={selectRemaining}
                      >
                        {additionalCount + selectedReadyRows.length ===
                        readyRows.length
                          ? `Select all ${readyRows.length.toLocaleString()}`
                          : `Select ${additionalCount.toLocaleString()} more`}
                      </Button>
                    ) : !playground &&
                      selectedReadyRows.length > IMPORT_BATCH_SIZE ? (
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto p-0"
                        onClick={resetSelection}
                      >
                        Back to first {IMPORT_BATCH_SIZE}
                      </Button>
                    ) : null
                  ) : null}
                </div>
              ) : canShareCatalog ? (
                <p className="text-muted-foreground text-sm">
                  {importListingCount.toLocaleString()}{" "}
                  {importListingCount === 1 ? "listing" : "listings"} from this
                  import
                  {savedListCount > importListingCount
                    ? ` · ${savedListCount.toLocaleString()} in the saved list`
                    : null}
                  {addedThisVisit > 0 && addedThisVisit < importListingCount
                    ? ` · ${addedThisVisit.toLocaleString()} new this visit`
                    : null}
                </p>
              ) : null}
            </div>
            {leftUnchecked ? null : importButton}
          </div>

          {changedListings.length > 0 && (
            <p className="text-muted-foreground text-sm wrap-anywhere">
              {changedListings.length === 1 ? (
                <>
                  Your catalog still shows {changedListings[0]!.title}.{" "}
                  <Link
                    className="text-primary font-medium underline underline-offset-4"
                    href={`/dashboard/listings?editing=${encodeURIComponent(changedListings[0]!.id)}`}
                  >
                    Edit saved listing
                  </Link>
                </>
              ) : (
                <>
                  {changedListings.length.toLocaleString()} saved listings
                  differ from Playground. Open their names below to edit them.
                </>
              )}
            </p>
          )}
          {canShareCatalog ? (
            <DashboardPublicCatalogLink
              projectId={projectId}
              directPlayground={directPlayground}
            />
          ) : null}

          {storageWarning ? <p role="alert">{storageWarning}</p> : null}

          {batchResult && !canShareCatalog ? (
            <Alert>
              <div className="flex flex-wrap items-center gap-x-5">
                <div>
                  <AlertTitle>
                    {batchResult.createdCount === 0
                      ? "No new listings needed"
                      : `${batchResult.createdCount.toLocaleString()} ${batchResult.createdCount === 1 ? "listing" : "listings"} imported`}
                  </AlertTitle>
                  <AlertDescription>
                    {batchResult.alreadyExistedCount > 0
                      ? `${batchResult.alreadyExistedCount.toLocaleString()} already ${
                          batchResult.alreadyExistedCount === 1
                            ? "exists"
                            : "exist"
                        }. `
                      : null}
                    {batchResult.remainingCount.toLocaleString()}{" "}
                    {batchResult.remainingCount === 1
                      ? "listing remains"
                      : "listings remain"}
                    .
                  </AlertDescription>
                </div>
                {buyerView}
              </div>
            </Alert>
          ) : (
            buyerView
          )}

          {importError || reviewWarning ? (
            <Alert
              variant="destructive"
              tabIndex={-1}
              id="import-warning"
              ref={focusUpdate}
            >
              <AlertCircle />
              <AlertTitle>
                {importError
                  ? "Import did not finish"
                  : "Review your selection"}
              </AlertTitle>
              <AlertDescription>
                {importError ? <p>{importError}</p> : null}
                {reviewWarning ? <p>{reviewWarning}</p> : null}
              </AlertDescription>
            </Alert>
          ) : null}

          {refreshWarning ? (
            <Alert>
              <AlertTitle>
                Listings were saved. Dashboard refresh did not finish.
              </AlertTitle>
              <AlertDescription>
                <p>
                  Your import progress is saved. Retry the dashboard refresh.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void retryRefresh()}
                  disabled={isImporting || isRefreshing}
                >
                  Retry refresh
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          {offerPairs.map((pair) => (
            <div
              key={pair.secondId}
              role="group"
              aria-label={`Offers for ${pair.title}`}
              className="flex min-w-0 flex-col gap-3 rounded-lg border p-4 text-sm"
            >
              <h3 className="font-semibold wrap-anywhere">
                Two offers for {pair.title}
              </h3>
              <ul className="flex flex-col gap-2">
                {pair.offers.map(({ description, price }) => (
                  <li
                    key={description}
                    className="flex items-start justify-between gap-3"
                  >
                    <span className="wrap-anywhere whitespace-pre-line">
                      {description}
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatPrice(price)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground">
                  Only the first is ready.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isImporting || !!storageWarning}
                  onClick={() => void keepBoth(pair)}
                >
                  Keep both
                </Button>
              </div>
            </div>
          ))}

          {showListFirst ? namedListField : null}

          {readyRows.length > 0 ? (
            <DashboardImportTable
              key={importedRowCount}
              rows={readyRows}
              disabled={isImporting}
              onRowSelectionChange={setRowSelected}
              onRowsSelectionChange={setRowsSelected}
              selectedRowIds={selectedRowIds}
            />
          ) : null}

          {leftUnchecked ? importButton : null}
          {showListFirst ? null : namedListField}

          <div className="flex flex-wrap items-center gap-3">
            {!isImporting && !readyRows.length && hasSavedRows ? (
              <Button asChild variant={canShareCatalog ? "outline" : "default"}>
                <Link href="/dashboard/listings">View listings</Link>
              </Button>
            ) : null}
            {listId && !isImporting ? (
              <Button asChild variant="outline">
                <Link href={`/dashboard/lists/${listId}`}>View saved list</Link>
              </Button>
            ) : null}
            {playground ? (
              !isImporting && (
                <Button variant="outline" asChild>
                  <Link href="/playground">Edit in Playground</Link>
                </Button>
              )
            ) : isImporting ? (
              <Button variant="outline" disabled>
                Return to import builder
              </Button>
            ) : (
              <Button asChild variant="outline">
                <Link href={IMPORT_BUILDER_HREF}>Return to import builder</Link>
              </Button>
            )}
            {!playground && (
              <DashboardImportStartOver
                disabled={isImporting}
                onStartOver={startOver}
              />
            )}
          </div>

          <DashboardImportAlreadyExistingRows
            importedRows={importedRows}
            rows={existingMatchRows}
          />

          <div className="flex flex-col gap-10">
            <DashboardImportExcludedRows
              getSourceCellsForRow={getSourceCellsForRow}
              kind="review"
              rows={reviewRows}
            />
            <DashboardImportExcludedRows
              getSourceCellsForRow={getSourceCellsForRow}
              kind="issues"
              rows={issueRows}
            />
            <DashboardImportExcludedRows
              getSourceCellsForRow={getSourceCellsForRow}
              kind="builder"
              rows={builderExcludedRows}
            />
          </div>
        </section>

        <AlertDialogContent
          className="max-h-[90dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (
              document.activeElement?.id === "import-warning" ||
              document.activeElement?.id === "import-summary-heading"
            )
              event.preventDefault();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">
              Import {selectedReadyRows.length.toLocaleString()}{" "}
              {selectedReadyRows.length === 1 ? "listing" : "listings"}
              {publicName ? ` to ${publicName}` : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {selectionHasNewListings
                ? "New listings go public immediately. Private notes stay private."
                : null}
              {selectionHasNewListings &&
              selectedReadyRows.some((row) => row.price === null)
                ? " Only priced flowers have an Add to cart button."
                : null}
              {selectedReadyRows.length > IMPORT_BATCH_SIZE
                ? " Keep this page open until we finish."
                : null}
              {listTitle.trim()
                ? ` We’ll add your selection to “${listTitle.trim()}”.`
                : null}
              {selectionHasExistingListings
                ? " Exact matches are reused. Hidden listings stay hidden."
                : null}
              {readyRows.length - selectedReadyRows.length > 0
                ? ` ${(
                    readyRows.length - selectedReadyRows.length
                  ).toLocaleString()} ${
                    readyRows.length - selectedReadyRows.length === 1
                      ? "listing will"
                      : "listings will"
                  } remain.`
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <CatalogGardenNameField review={review} />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-ph-capture-attribute-action="import-catalog"
              disabled={
                isImporting ||
                checkingGardenName ||
                selectedReadyRows.length === 0
              }
              onClick={() => void runImport()}
            >
              {retryGardenNameCheck
                ? "Import listings only"
                : "Import listings"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </div>
      </div>
    </AlertDialog>
  );
}
