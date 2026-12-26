"use client";

import {
  PrivateCatalog,
  catalogCaptureBlock,
} from "@/components/private-catalog";
import {
  useState,
  useCallback,
  useSyncExternalStore,
  useRef,
  useEffect,
  useMemo,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Info } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { usePrivateColumnReview } from "@/hooks/use-private-column-review";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCheckoutCanceledAnalytics } from "@/hooks/use-checkout-canceled-analytics";
import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import {
  normalizeCatalogImportName,
  normalizeCatalogListNames,
} from "../_lib/temp-list-values";
import { MAX_LISTS_PER_PLAYGROUND_FLOWER } from "../_lib/temp-list";
import { getQueryClient } from "@/trpc/query-client";
import {
  createTempListing,
  validateTempListingDraft,
  toTempListingDraft,
  type TempListingDraft,
  getTempCultivarQueryKey,
  matchTempListings,
  MAX_TEMP_LISTINGS,
  catalogCapacityMessage,
  toTempPreviewRow,
  tempListSchema,
  type TempListing,
  type TempInputBatch,
  type TempImportIssue,
} from "../_lib/temp-list";
import {
  getTempListServerSnapshot,
  getTempListSnapshot,
  subscribeToTempList,
  writeTempList,
  restoreTempListings,
  resetTempList,
} from "../_lib/temp-list-store";
import {
  getTempReviewSnapshot,
  getTempReviewServerSnapshot,
  subscribeToTempReview,
  updateTempReview,
  commitTempReview,
} from "../_lib/temp-list-review-store";
import { TempListVerify } from "./temp-list-verify";
import {
  getTempDuplicateIds,
  matchReviewListings,
  type TempReviewRow,
} from "../_lib/temp-list-review";
import { TempListInput } from "./temp-list-input";
import { TempListEditor } from "./temp-list-editor";
import { TempListPreview } from "./temp-list-preview";

const addedToastId = "playground-added";

function showUndo(message: string, undo: () => boolean) {
  toast(message, {
    duration: 30_000,
    action: {
      label: "Undo",
      onClick: (event) => {
        if (!undo()) event.preventDefault();
      },
    },
  });
}

function updateTempListing(updated: TempListing) {
  const current = getTempListSnapshot().listings;
  const previous = current.find((row) => row.id === updated.id);
  if (
    !writeTempList(
      current.map((row) => (row.id === updated.id ? updated : row)),
    )
  )
    return false;

  if (previous?.cultivarReferenceId && !updated.cultivarReferenceId) {
    showUndo("Cultivar link removed", () =>
      writeTempList(
        getTempListSnapshot().listings.map((row) =>
          row.id === previous.id && !row.cultivarReferenceId
            ? { ...row, cultivarReferenceId: previous.cultivarReferenceId }
            : row,
        ),
      ),
    );
  }
  return true;
}

function removeTempListings(ids: string[]) {
  const current = getTempListSnapshot().listings;
  const removed = current.filter((listing) => ids.includes(listing.id));
  if (!writeTempList(current.filter((listing) => !ids.includes(listing.id))))
    return false;
  showUndo("Removed from Playground", () => restoreTempListings(removed));
  return true;
}

function addTempListingsToList(ids: string[], title: string) {
  const selectedIds = new Set(ids);
  const next = getTempListSnapshot().listings.map((listing) =>
    selectedIds.has(listing.id)
      ? {
          ...listing,
          lists: normalizeCatalogListNames([...(listing.lists ?? []), title]),
        }
      : listing,
  );
  if (
    next.some(
      (listing) =>
        selectedIds.has(listing.id) &&
        (listing.lists?.length ?? 0) > MAX_LISTS_PER_PLAYGROUND_FLOWER,
    )
  ) {
    toast.error(
      `A listing can be on at most ${MAX_LISTS_PER_PLAYGROUND_FLOWER} lists.`,
    );
    return false;
  }
  return writeTempList(next);
}

export function TempListClient() {
  useCheckoutCanceledAnalytics();
  const { listings, storageError, ready, writeBlocked, recoveryRaw } =
    useSyncExternalStore(
      subscribeToTempList,
      getTempListSnapshot,
      getTempListServerSnapshot,
    );
  const {
    draft,
    ready: reviewReady,
    error: reviewStorageError,
  } = useSyncExternalStore(
    subscribeToTempReview,
    getTempReviewSnapshot,
    getTempReviewServerSnapshot,
  );
  const columnReview = usePrivateColumnReview(
    draft.sheet?.mapping,
    draft.sheet?.workbook.sheets[draft.sheet.index],
    draft.sheet?.header,
  );
  const { review, issues: reviewIssues } = draft;
  function setReview(
    next: TempReviewRow[] | ((rows: TempReviewRow[]) => TempReviewRow[]),
  ) {
    updateTempReview((current) => ({
      ...current,
      review: typeof next === "function" ? next(current.review) : next,
    }));
  }
  function setReviewIssues(
    next:
      | TempImportIssue[]
      | ((issues: TempImportIssue[]) => TempImportIssue[]),
  ) {
    updateTempReview((current) => ({
      ...current,
      issues: typeof next === "function" ? next(current.issues) : next,
    }));
  }
  const duplicates = getTempDuplicateIds(review, listings);
  const uniqueReview = review.filter((row) => !duplicates.has(row.listing.id));
  const reviewSummary =
    review.length || reviewIssues.length
      ? [
          [
            uniqueReview.filter((row) => row.match !== null || row.keepUnlinked)
              .length,
            "ready",
          ],
          [
            uniqueReview.filter(
              (row) => !row.match && row.candidates.length && !row.keepUnlinked,
            ).length,
            "potential",
          ],
          [
            uniqueReview.filter(
              (row) =>
                !row.match && !row.keepUnlinked && !row.candidates.length,
            ).length,
            "no match",
          ],
          [reviewIssues.length, "invalid"],
          [duplicates.size, duplicates.size === 1 ? "duplicate" : "duplicates"],
        ]
          .filter(([count]) => count)
          .map(([count, label]) => `${count} ${label}`)
          .join(" · ")
      : null;
  const [adding, setAdding] = useState(false);
  const [inputOpen, setInputOpen] = useState(false);
  const checkVersion = useRef(0);
  const pendingCheck = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      checkVersion.current++;
      pendingCheck.current?.abort();
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<TempListing | null>(null);
  const openEditor = useCallback((listing: TempListing) => {
    toast.dismiss(addedToastId);
    setEditing(listing);
  }, []);
  const [resetOpen, setResetOpen] = useState(false);
  const [exampleIds, setExampleIds] = useState<string[]>([]);
  const catalogRef = useRef<HTMLElement>(null);
  const reviewRef = useRef<HTMLElement>(null);
  const starting = !listings.length && !reviewSummary;

  function focusSection(ref: React.RefObject<HTMLElement | null>) {
    requestAnimationFrame(() => {
      ref.current?.focus({ preventScroll: true });
      ref.current?.scrollIntoView?.({ block: "start" });
    });
  }

  const queryClient = getQueryClient();
  const linked = listings.filter((listing) => listing.cultivarReferenceId);
  const details = useQuery(
    {
      queryKey: getTempCultivarQueryKey(listings),
      queryFn: async ({ signal }) => {
        const results = await matchTempListings(linked, {
          signal,
          preserveLinks: true,
        });
        return Object.fromEntries(
          results.flatMap((result) =>
            result.exactMatch &&
            result.exactMatch.cultivarReferenceId ===
              result.inputCultivarReferenceId
              ? [[result.exactMatch.cultivarReferenceId, result.exactMatch]]
              : [],
          ),
        );
      },
      enabled: ready && linked.length > 0,
      staleTime: Infinity,
      retry: false,
      retryOnMount: false,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    queryClient,
  );
  const matches = details.data;
  const busy = adding || details.isFetching;
  const remainingCapacity = Math.max(0, MAX_TEMP_LISTINGS - listings.length);
  const loadError = details.error?.message;

  function clearReview() {
    checkVersion.current++;
    pendingCheck.current?.abort();
    setAdding(false);
    setReview([]);
    setReviewIssues([]);
    setError(null);
  }

  function save(
    next: TempListing[],
    found: CultivarMatchCandidate[] = [],
    requirePersistence = false,
  ) {
    if (getTempListSnapshot().writeBlocked) return false;
    const known = {
      ...matches,
      ...Object.fromEntries(
        found.map((match) => [match.cultivarReferenceId, match]),
      ),
    };
    if (
      next.every(
        (listing) =>
          !listing.cultivarReferenceId || known[listing.cultivarReferenceId],
      )
    ) {
      queryClient.setQueryData(getTempCultivarQueryKey(next), known);
    }
    return writeTempList(next, { requirePersistence });
  }

  function addFlower(name: string, cultivar?: CultivarMatchCandidate) {
    const current = getTempListSnapshot().listings;
    const duplicate = current.some((listing) =>
      cultivar
        ? listing.cultivarReferenceId === cultivar.cultivarReferenceId
        : !listing.cultivarReferenceId &&
          normalizeCatalogImportName(listing.name) ===
            normalizeCatalogImportName(name),
    );
    if (duplicate) {
      toast.info("Already in your list");
      return;
    }
    if (current.length >= MAX_TEMP_LISTINGS) {
      setError(catalogCapacityMessage(0));
      return;
    }
    const listing = createTempListing(name);
    if (cultivar) listing.cultivarReferenceId = cultivar.cultivarReferenceId;
    if (!save([...current, listing], cultivar ? [cultivar] : [])) return;
    setError(null);
    if (!getTempListSnapshot().storageError)
      toast.success(`${name} added`, {
        id: addedToastId,
        className: catalogCaptureBlock,
      });
  }

  function addExamples(flowers: CultivarMatchCandidate[]) {
    if (getTempListSnapshot().listings.length || !flowers.length) return;
    const examples = flowers.map((flower) => ({
      ...createTempListing(flower.displayName),
      cultivarReferenceId: flower.cultivarReferenceId,
    }));
    if (!save(examples, flowers)) return;
    setError(null);
    setExampleIds(examples.map((row) => row.id));
    focusSection(catalogRef);
    if (!getTempListSnapshot().storageError)
      toast.success(
        `${examples.length} ${examples.length === 1 ? "flower" : "flowers"} added. Select a flower to edit it.`,
        { id: addedToastId },
      );
  }

  async function checkListings({
    listings: added,
    issues = [],
    preserveLinks = false,
    preserveNames = false,
  }: TempInputBatch) {
    if (
      (!added.length && !issues.length) ||
      writeBlocked ||
      added.length + issues.length > remainingCapacity
    )
      return false;
    const version = ++checkVersion.current;
    pendingCheck.current?.abort();
    const controller = new AbortController();
    pendingCheck.current = controller;
    setAdding(true);
    setError(null);
    try {
      added = tempListSchema.parse(added);
      const checked = await matchReviewListings(
        added,
        preserveLinks,
        preserveNames,
        controller.signal,
      );
      if (version !== checkVersion.current) return false;
      setReview(checked.rows);
      setReviewIssues([...issues, ...checked.issues]);
      setInputOpen(false);
      focusSection(reviewRef);
      return true;
    } catch (failure) {
      if (version !== checkVersion.current) return false;
      setError(
        failure instanceof TypeError
          ? "Could not check names. Check your connection, then select Check names again."
          : failure instanceof Error
            ? failure.message
            : "Could not check names. Select Check names again to retry.",
      );
      return false;
    } finally {
      if (version === checkVersion.current) setAdding(false);
    }
  }

  async function recheckName(id: string, name: string) {
    const row = review.find((row) => row.listing.id === id);
    if (!row) return;
    const parsed = validateTempListingDraft({
      ...toTempListingDraft(row.listing),
      name,
      cultivarReferenceId: null,
    });
    if (!parsed.success) {
      setReview((rows) => rows.filter((row) => row.listing.id !== id));
      setReviewIssues((issues) => [
        ...issues,
        { ...parsed.issue, preserveNames: row.preserveName },
      ]);
      return;
    }
    const version = ++checkVersion.current;
    pendingCheck.current?.abort();
    const controller = new AbortController();
    pendingCheck.current = controller;
    setAdding(true);
    setError(null);
    try {
      const checked = await matchReviewListings(
        [parsed.listing],
        false,
        row.preserveName,
        controller.signal,
      );
      if (version !== checkVersion.current) return;
      setReview((current) => [
        ...current.filter((row) => row.listing.id !== id),
        ...checked.rows,
      ]);
      setReviewIssues((current) => [...current, ...checked.issues]);
    } catch {
      if (version === checkVersion.current)
        setError("Could not check this name. Try again.");
    } finally {
      if (version === checkVersion.current) setAdding(false);
    }
  }

  async function correctIssue(issue: TempImportIssue, draft: TempListingDraft) {
    setError(null);
    const parsed = validateTempListingDraft(
      draft,
      issue.rowNumber,
      issue.preserveLinks,
    );
    if (!parsed.success) {
      setReviewIssues((current) =>
        current.map((item) =>
          item.id === issue.id
            ? { ...parsed.issue, preserveNames: issue.preserveNames }
            : item,
        ),
      );
      return;
    }
    const version = ++checkVersion.current;
    pendingCheck.current?.abort();
    const controller = new AbortController();
    pendingCheck.current = controller;
    setAdding(true);
    setError(null);
    try {
      const checked = await matchReviewListings(
        [parsed.listing],
        issue.preserveLinks,
        issue.preserveNames,
        controller.signal,
      );
      if (version !== checkVersion.current) return;
      setReview((current) => [...current, ...checked.rows]);
      setReviewIssues((current) => [
        ...current.filter((item) => item.id !== issue.id),
        ...checked.issues,
      ]);
    } catch {
      if (version === checkVersion.current)
        setError("Could not check this row. Try again.");
    } finally {
      if (version === checkVersion.current) setAdding(false);
    }
  }

  function addReady() {
    if (getTempListSnapshot().writeBlocked) return;
    const added = review.filter(
      (row) =>
        !duplicates.has(row.listing.id) &&
        (row.match !== null || row.keepUnlinked),
    );
    const addedIds = new Set(added.map((row) => row.listing.id));
    const remaining = review.filter(
      (row) => !duplicates.has(row.listing.id) && !addedIds.has(row.listing.id),
    );
    if (listings.length + added.length > MAX_TEMP_LISTINGS) {
      setError(catalogCapacityMessage(remainingCapacity));
      return;
    }
    if (
      !commitTempReview(
        remaining.length || reviewIssues.length
          ? { ...draft, review: remaining }
          : null,
        () =>
          save(
            [...listings, ...added.map(({ listing }) => listing)],
            added.flatMap(({ match }) => (match ? [match] : [])),
            true,
          ),
      )
    ) {
      setError(
        "This browser could not save the list. These flowers are still in Review. Free browser storage and select Add ready again.",
      );
      return;
    }

    setError(null);
    setInputOpen(false);
    focusSection(
      remaining.length || reviewIssues.length ? reviewRef : catalogRef,
    );
    toast.success(
      `${added.length} added${duplicates.size ? ` · ${duplicates.size} duplicates skipped` : ""}`,
      { id: addedToastId },
    );
  }

  const rows = useMemo(
    () =>
      listings.map((listing) =>
        toTempPreviewRow(
          listing,
          listing.cultivarReferenceId
            ? (matches?.[listing.cultivarReferenceId] ?? null)
            : null,
        ),
      ),
    [listings, matches],
  );
  return (
    <PrivateCatalog
      data-sentry-mask
      className={cn(
        "mx-auto flex w-full min-w-0 flex-col gap-4 px-4 py-4 sm:gap-6 sm:px-6 sm:py-5 lg:px-8",
        starting ? "max-w-272 lg:py-10" : "max-w-7xl lg:py-6",
      )}
    >
      {!editing && (
        <header>
          <div className="flex items-center justify-between gap-2">
            <h1
              className={cn(
                "font-bold tracking-tight text-balance",
                starting
                  ? "text-2xl min-[360px]:text-3xl sm:text-5xl"
                  : "text-2xl sm:text-3xl",
              )}
            >
              <span className="sr-only">Daylily </span>Catalog Playground
            </h1>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" aria-label="How saving works">
                  <Info aria-hidden="true" />
                  <span className="hidden sm:inline">How saving works</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={16}>
                <h2 className="font-semibold">
                  Your work stays in this browser
                </h2>
                <p className="mt-2 text-sm">
                  Download a spreadsheet to keep a backup or move to another
                  device. Use Upload file to open it again.
                </p>
              </PopoverContent>
            </Popover>
          </div>
          {starting && (
            <p className="text-muted-foreground mt-3 max-w-2xl text-pretty sm:text-lg">
              Try prices and print cards without an account. Your work stays in
              this browser and never changes your live catalog.
            </p>
          )}
        </header>
      )}
      {storageError && !editing ? (
        <Alert variant="destructive">
          <AlertTitle>Browser storage unavailable</AlertTitle>
          <AlertDescription>
            <p>{storageError}</p>
            {writeBlocked ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={recoveryRaw === null}
                  onClick={() => {
                    const url = URL.createObjectURL(
                      new Blob([recoveryRaw ?? ""], {
                        type: "application/json",
                      }),
                    );
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = "playground-saved-data.json";
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  Download saved data
                </Button>
                <Button variant="outline" onClick={() => setResetOpen(true)}>
                  Reset saved data
                </Button>
              </div>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className={editing ? "hidden" : "flex flex-col gap-4 sm:gap-6"}>
        {reviewStorageError ? (
          <Alert variant="destructive">
            <AlertTitle>Review storage unavailable</AlertTitle>
            <AlertDescription>{reviewStorageError}</AlertDescription>
          </Alert>
        ) : null}
        {loadError ? (
          <Alert variant="destructive">
            <AlertTitle>Could not load cultivar details</AlertTitle>
            <AlertDescription>
              {loadError}
              <Button
                type="button"
                variant="outline"
                disabled={details.isFetching}
                onClick={() => void details.refetch()}
              >
                Retry
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {columnReview}
        {reviewSummary && !columnReview && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-muted-foreground min-w-0 text-sm" role="status">
              {reviewSummary}
            </p>
            <Button
              variant="outline"
              aria-expanded={inputOpen}
              aria-controls="playground-input"
              onClick={() => setInputOpen(!inputOpen)}
            >
              {inputOpen ? "Hide input" : "Show input"}
            </Button>
          </div>
        )}
        <div
          id="playground-input"
          hidden={Boolean(reviewSummary) && !inputOpen && !columnReview}
        >
          <TempListInput
            sheetNeedsReview={Boolean(columnReview)}
            onSourceChange={clearReview}
            disabled={!ready || !reviewReady || busy || writeBlocked}
            remaining={remainingCapacity}
            draft={draft}
            onDraftChange={(change) =>
              updateTempReview((current) => ({ ...current, ...change }))
            }
            checking={adding}
            reviewing={Boolean(reviewSummary)}
            hasCatalog={listings.length > 0}
            onAdd={checkListings}
            onSelect={(cultivar) => addFlower(cultivar.displayName, cultivar)}
            onAddUnlinked={addFlower}
            onAddExamples={
              starting &&
              !draft.sheet &&
              !draft.names.trim() &&
              ready &&
              reviewReady &&
              !writeBlocked
                ? addExamples
                : undefined
            }
            linkedIds={new Set(linked.map((row) => row.cultivarReferenceId!))}
          />
        </div>
        {reviewSummary ? (
          <TempListVerify
            reviewRef={reviewRef}
            rows={review}
            issues={reviewIssues}
            duplicates={duplicates}
            onRemoveIssue={(id) =>
              setReviewIssues(reviewIssues.filter((issue) => issue.id !== id))
            }
            onKeepUnlinked={(id) =>
              setReview(
                review.map((row) =>
                  row.listing.id === id ? { ...row, keepUnlinked: true } : row,
                ),
              )
            }
            onAccept={(id, candidate) =>
              setReview(
                review.map((row) =>
                  row.listing.id === id
                    ? {
                        ...row,
                        match: candidate,
                        listing: {
                          ...row.listing,
                          name: row.preserveName
                            ? row.listing.name
                            : candidate.displayName,
                          cultivarReferenceId: candidate.cultivarReferenceId,
                        },
                      }
                    : row,
                ),
              )
            }
            onRemove={(id) =>
              setReview(review.filter(({ listing }) => listing.id !== id))
            }
            disabled={busy || writeBlocked || Boolean(columnReview)}
            remaining={remainingCapacity}
            onEditName={(id, draftName) =>
              setReview((rows) =>
                rows.map((row) =>
                  row.listing.id === id ? { ...row, draftName } : row,
                ),
              )
            }
            onEditIssue={(id, draft) =>
              setReviewIssues((issues) =>
                issues.map((issue) =>
                  issue.id === id ? { ...issue, draft } : issue,
                ),
              )
            }
            onRecheck={recheckName}
            onCorrectIssue={correctIssue}
            onAddReady={addReady}
            onClear={clearReview}
          />
        ) : null}
        {listings.length > 0 ? (
          <section
            ref={catalogRef}
            tabIndex={-1}
            className="flex min-w-0 scroll-mt-4 flex-col gap-3 border-t pt-4 outline-none sm:pt-5"
            aria-label="Your catalog"
          >
            <TempListPreview
              showCards={listings.some((row) => exampleIds.includes(row.id))}
              rows={rows}
              storageError={storageError}
              loadError={loadError}
              pendingReviewCount={uniqueReview.length + reviewIssues.length}
              waitingForMatches={linked.length > 0 && details.isPending}
              onReset={() => setResetOpen(true)}
              busy={!ready || busy || writeBlocked}
              onEdit={openEditor}
              onUpdate={updateTempListing}
              onRemove={removeTempListings}
              onAddToList={addTempListingsToList}
            />
          </section>
        ) : null}
      </div>
      {editing ? (
        <TempListEditor
          key={editing.id}
          listing={editing}
          storageError={storageError}
          listOptions={[
            ...new Set(listings.flatMap((row) => row.lists ?? [])),
          ].sort()}
          initialMatch={
            editing.cultivarReferenceId
              ? (matches?.[editing.cultivarReferenceId] ?? null)
              : null
          }
          onClose={() => setEditing(null)}
          onSave={(listing, match) => {
            if (
              save(
                listings.map((row) => (row.id === listing.id ? listing : row)),
                match ? [match] : [],
              )
            )
              setEditing(null);
          }}
          onRemove={
            listings.some((row) => row.id === editing.id)
              ? () => {
                  if (removeTempListings([editing.id])) setEditing(null);
                }
              : undefined
          }
        />
      ) : null}
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {writeBlocked
                ? "Reset unreadable saved data?"
                : "Reset your Playground catalog?"}
            </DialogTitle>
            <DialogDescription>
              {writeBlocked
                ? "This removes the unreadable saved data from this browser. Download the saved data first to keep a copy."
                : `This removes ${listings.length === 1 ? "1 listing" : `all ${listings.length} listings`} from Playground. Download a copy first to keep your work. Your live catalog stays unchanged.`}
            </DialogDescription>
          </DialogHeader>
          {storageError && !writeBlocked ? (
            <p role="alert" className="text-destructive text-sm">
              {storageError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (writeBlocked) {
                  resetTempList();
                  setResetOpen(false);
                  return;
                }
                if (!save([], [], true)) {
                  toast.error("Could not reset the saved catalog. Try again.");
                  return;
                }
                setResetOpen(false);
                showUndo("List reset", () => restoreTempListings(listings));
              }}
            >
              Reset to empty
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PrivateCatalog>
  );
}
