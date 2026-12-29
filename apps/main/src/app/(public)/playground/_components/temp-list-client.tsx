"use client";

import {
  PrivateCatalog,
  catalogCaptureBlock,
} from "@/components/private-catalog";
import {
  Suspense,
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
import { useListingSelection } from "@/hooks/use-listing-selection";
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
import type {
  CultivarMatchCandidate,
  ParsedSpreadsheet,
} from "@/lib/catalog-importer";
import type { CatalogInputDraft } from "../_lib/catalog-input";
import {
  clearPlaygroundPublication,
  readSaleSelection,
  saveSaleSelection,
} from "../_lib/playground-publication";
import { selectTempSheet } from "../_lib/temp-list-spreadsheet";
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
  addReviewedFlowers,
  getTempDuplicateIds,
  matchReviewListings,
  type TempReviewRow,
} from "../_lib/temp-list-review";
import { TempListInput } from "./temp-list-input";
import { clearFlowerLink, OpenLinkedFlower } from "./temp-list-cultivar-search";
import { usePlaygroundViewer } from "./playground-import";
import { selectPlaygroundListingsForImport } from "../_lib/playground-import";
import { TempListEditor } from "./temp-list-editor";
import { FirstPlaygroundPrice } from "./first-playground-price";
import styles from "../playground.module.css";
import { TempListPreview } from "./temp-list-preview";

const addedToastId = "playground-added";
const unlinkedToastId = "playground-kept-unlinked";

function showUndo(message: string, undo: () => boolean, id?: string) {
  toast(message, {
    id,
    className: styles.managerNotice,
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
      current.map((row) =>
        row.id === updated.id ? { ...updated, fromExample: undefined } : row,
      ),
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
  if (removed.length === current.length && !getTempListSnapshot().storageError)
    clearPlaygroundPublication();
  showUndo("Removed from Playground", () => restoreTempListings(removed));
  return true;
}

function addTempListingsToList(ids: string[], title: string) {
  const selectedIds = new Set(ids);
  const next = getTempListSnapshot().listings.map((listing) =>
    selectedIds.has(listing.id)
      ? {
          ...listing,
          fromExample: undefined,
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
  const pendingCount = uniqueReview.length + reviewIssues.length;
  const readyCount = uniqueReview.filter(
    (row) => row.match !== null || row.keepUnlinked,
  ).length;
  const reviewSummary =
    review.length || reviewIssues.length
      ? [
          [readyCount, "ready"],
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
  const [fresh, setFresh] = useState<ReadonlySet<string> | null>(null);
  const [inputView, setInputView] = useState<"auto" | "expanded" | "flower">(
    "auto",
  );
  const inputOpen = inputView !== "auto";
  const openLinkedFlower = useCallback(() => setInputView("flower"), []);
  function setInputOpen(open: boolean) {
    if (inputView === "flower") clearFlowerLink();
    setInputView(open ? "expanded" : "auto");
  }
  const [otherSheets, setOtherSheets] = useState<ParsedSpreadsheet | null>(
    null,
  );
  const [replacement, setReplacement] = useState<{
    original: typeof draft;
    change: Partial<CatalogInputDraft> | TempInputBatch;
  } | null>(null);
  const inputRef = useRef<HTMLDivElement>(null);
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
  const [buyerView, setBuyerView] = useState(false);
  const selection = useListingSelection(readSaleSelection);
  const { rowSelection } = selection;
  const hasCheckedKeys = Object.values(rowSelection).some(Boolean);
  const checkedIds = useMemo(() => {
    if (!hasCheckedKeys) return;
    const ids = listings
      .filter(({ id }) => rowSelection[id])
      .map(({ id }) => id);
    return ids.length ? new Set(ids) : undefined;
  }, [hasCheckedKeys, listings, rowSelection]);
  useEffect(() => {
    if (!ready) return;
    try {
      saveSaleSelection(checkedIds && [...checkedIds]);
    } catch {
      // Checkout keeps its own copy of the selected IDs.
    }
  }, [ready, checkedIds]);
  const lostSelection = ready && hasCheckedKeys && !checkedIds;
  if (lostSelection) selection.clearSelection();
  if (buyerView && (!listings.length || lostSelection)) setBuyerView(false);
  const [editing, setEditing] = useState<{
    listing: TempListing;
    scopeIds?: ReadonlySet<string>;
  } | null>(null);
  const openEditor = useCallback(
    (listing: TempListing, scopeIds?: ReadonlySet<string>) => {
      toast.dismiss(addedToastId);
      setEditing({ listing, scopeIds });
    },
    [],
  );
  const [resetTarget, setResetTarget] = useState<TempListing[] | null>(null);
  const catalogRef = useRef<HTMLElement>(null);
  const reviewRef = useRef<HTMLElement>(null);
  const viewer = usePlaygroundViewer(listings);
  const starting = !listings.length && !reviewSummary;
  const hasMixedReview =
    readyCount !== uniqueReview.length ||
    reviewIssues.length > 0 ||
    duplicates.size > 0;
  const inlineInputToggle =
    Boolean(reviewSummary) &&
    !columnReview &&
    !inputOpen &&
    !hasMixedReview &&
    listings.length === 0;
  const inputToggleButton = (
    <Button
      variant="outline"
      aria-expanded={inputOpen}
      aria-controls="playground-input"
      onClick={() => setInputOpen(!inputOpen)}
    >
      {inputOpen ? "Hide input" : "Show input"}
    </Button>
  );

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

  function changeInput(change: Partial<CatalogInputDraft> | TempInputBatch) {
    if ("listings" in change) return checkListings(change);
    checkVersion.current++;
    pendingCheck.current?.abort();
    setAdding(false);
    setError(null);
    if (change.sheet !== undefined) setOtherSheets(null);
    updateTempReview((current) => ({
      ...current,
      ...change,
      review: [],
      issues: [],
    }));
  }

  function requestInputChange(
    change: Partial<CatalogInputDraft> | TempInputBatch,
  ) {
    if (pendingCount) {
      setReplacement({ original: draft, change });
      return;
    }
    return changeInput(change);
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

  function addFlower(
    name: string,
    cultivar?: CultivarMatchCandidate,
    example = false,
    price: number | null = null,
  ) {
    const current = getTempListSnapshot().listings;
    const duplicate = current.some((listing) =>
      cultivar
        ? listing.cultivarReferenceId === cultivar.cultivarReferenceId
        : !listing.cultivarReferenceId &&
          normalizeCatalogImportName(listing.name) ===
            normalizeCatalogImportName(name),
    );
    if (duplicate) {
      toast.info("Already in your list", { className: styles.managerNotice });
      return;
    }
    if (current.length >= MAX_TEMP_LISTINGS) {
      setError(catalogCapacityMessage(0));
      return;
    }
    const listing = createTempListing(name);
    listing.price = price;
    if (cultivar) listing.cultivarReferenceId = cultivar.cultivarReferenceId;
    if (example && cultivar) listing.fromExample = true;
    if (!save([...current, listing], cultivar ? [cultivar] : [])) return;
    setError(null);
    if (getTempListSnapshot().storageError) return;
    if (!current.length) {
      setFresh(example ? null : new Set([listing.id]));
      focusSection(catalogRef);
      return;
    }
    toast.success(`${name} added`, {
      id: addedToastId,
      className: catalogCaptureBlock,
    });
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
      updateTempReview((current) => ({
        ...current,
        review: checked.rows,
        issues: [...issues, ...checked.issues],
      }));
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
    const next = addReviewedFlowers(
      listings,
      added.map(({ listing }) => listing),
    );
    if (next.length > MAX_TEMP_LISTINGS) {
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
            next,
            added.flatMap(({ match }) => (match ? [match] : [])),
            true,
          ),
      )
    ) {
      setError(
        "This browser could not save the list. These flowers are still in Review. Free browser storage and try again.",
      );
      return;
    }

    toast.dismiss(unlinkedToastId);
    if (listings.every((row) => row.fromExample))
      setFresh(
        new Set(next.filter((row) => !row.fromExample).map((row) => row.id)),
      );
    if (!remaining.length && !reviewIssues.length) {
      const sheet = draft.sheet;
      const workbook = sheet?.workbook;
      setOtherSheets(
        sheet && workbook && workbook.sheets.length > 1
          ? {
              ...workbook,
              sheets: workbook.sheets.filter(
                (_, index) => index !== sheet.index,
              ),
            }
          : null,
      );
    }
    setError(null);
    setInputOpen(false);
    focusSection(catalogRef);
    const created = next.length - listings.length;
    const updated = added.length - created;
    toast.success(
      [
        created && `${created} added`,
        updated && `${updated} updated`,
        duplicates.size && `${duplicates.size} duplicates skipped`,
      ]
        .filter(Boolean)
        .join(" · "),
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
        buyerView ? styles.buyerView : styles.workspace,
        "mx-auto flex w-full min-w-0 flex-col gap-4 px-4 py-4 sm:gap-6 sm:px-6 sm:py-5 lg:px-8",
        buyerView
          ? "max-w-(--breakpoint-lg) px-2 sm:px-2 md:px-6 lg:px-6"
          : starting
            ? "max-w-272 lg:py-10"
            : "max-w-7xl lg:py-6",
      )}
    >
      {!editing && !buyerView && (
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
                {viewer.state === "pro" && (
                  <p className="mt-2 text-sm">
                    Your live catalog stays unchanged.
                  </p>
                )}
                <p className="mt-2 text-sm">
                  Download a copy from the catalog menu. Use Upload file to open
                  it again.
                </p>
              </PopoverContent>
            </Popover>
          </div>
          {starting && (inputView === "flower" || !draft.sheet) && (
            <p className="text-muted-foreground mt-3 max-w-2xl text-pretty sm:text-lg">
              {inputView === "flower"
                ? "Preview only. Nothing goes live."
                : "Temporary catalog and printable sale cards. No account needed."}
            </p>
          )}
        </header>
      )}
      {storageError && !editing && !buyerView ? (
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
                <Button
                  variant="outline"
                  onClick={() => setResetTarget(listings)}
                >
                  Reset saved data
                </Button>
              </div>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className={editing ? "hidden" : "flex flex-col gap-4 sm:gap-6"}>
        <div hidden={buyerView} className={buyerView ? undefined : "contents"}>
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
          <Suspense fallback={null}>
            <OpenLinkedFlower onOpen={openLinkedFlower} />
          </Suspense>
          {columnReview}
          {reviewSummary && !columnReview && !inlineInputToggle && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {hasMixedReview && (
                <p
                  className="text-muted-foreground min-w-0 grow text-sm"
                  role="status"
                >
                  {reviewSummary}
                </p>
              )}
              {listings.length > 0 && (
                <Button variant="link" onClick={() => focusSection(catalogRef)}>
                  View catalog ({listings.length})
                </Button>
              )}
              {inputToggleButton}
            </div>
          )}
          <div
            id="playground-input"
            ref={inputRef}
            tabIndex={-1}
            className="scroll-mt-4 outline-none"
            hidden={Boolean(reviewSummary) && !inputOpen && !columnReview}
          >
            <TempListInput
              sheetNeedsReview={Boolean(columnReview)}
              disabled={!ready || !reviewReady || busy || writeBlocked}
              remaining={remainingCapacity}
              draft={
                inputView === "flower" ? { ...draft, input: "single" } : draft
              }
              onDraftChange={(change) => {
                if (change.input) {
                  if (inputView === "flower") setInputOpen(true);
                  updateTempReview((current) => ({ ...current, ...change }));
                } else {
                  void requestInputChange(change);
                }
              }}
              checking={adding}
              reviewing={Boolean(reviewSummary)}
              hasCatalog={listings.length > 0}
              onAdd={async (batch) =>
                (await requestInputChange(batch)) ?? false
              }
              onSelect={(cultivar, example, price) =>
                addFlower(cultivar.displayName, cultivar, example, price)
              }
              onAddUnlinked={(name, example) =>
                addFlower(name, undefined, example)
              }
              linkedIds={new Set(linked.map((row) => row.cultivarReferenceId!))}
            />
          </div>
          {reviewSummary ? (
            <TempListVerify
              reviewRef={reviewRef}
              headerAction={inlineInputToggle ? inputToggleButton : undefined}
              rows={review}
              issues={reviewIssues}
              duplicates={duplicates}
              onRemoveIssue={(id) =>
                setReviewIssues(reviewIssues.filter((issue) => issue.id !== id))
              }
              onKeepUnlinked={(ids) => {
                setReview((rows) =>
                  rows.map((row) =>
                    ids.has(row.listing.id)
                      ? { ...row, keepUnlinked: true }
                      : row,
                  ),
                );
                if (ids.size > 1) {
                  focusSection(reviewRef);
                  showUndo(
                    `${ids.size} names kept unlinked`,
                    () => {
                      setReview((rows) =>
                        rows.map((row) =>
                          ids.has(row.listing.id) && row.keepUnlinked
                            ? { ...row, keepUnlinked: false }
                            : row,
                        ),
                      );
                      return true;
                    },
                    unlinkedToastId,
                  );
                }
              }}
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
              onClear={() => void requestInputChange({})}
            />
          ) : null}
        </div>
        {listings.length > 0 ? (
          <section
            ref={catalogRef}
            tabIndex={-1}
            className={cn(
              "flex min-w-0 flex-col gap-3 outline-none [&_[id]]:scroll-mt-20",
              !buyerView && "scroll-mt-2 border-t",
            )}
            aria-label="Your catalog"
          >
            <FirstPlaygroundPrice fresh={storageError ? null : fresh}>
              <TempListPreview
                selection={selection}
                checkedIds={checkedIds}
                buyerView={buyerView}
                onBuyerViewChange={(next) => {
                  setBuyerView(next);
                  toast.dismiss(addedToastId);
                  focusSection(catalogRef);
                }}
                viewer={viewer}
                showCards={linked.length > 0}
                rows={rows}
                storageError={storageError}
                loadError={loadError}
                review={
                  pendingCount
                    ? {
                        count: pendingCount,
                        ready: readyCount,
                        saved: !reviewStorageError,
                        onReview: () => focusSection(reviewRef),
                      }
                    : undefined
                }
                waitingForMatches={
                  linked.length > 0 && (details.isPending || details.isFetching)
                }
                onReset={() => setResetTarget(listings)}
                onAnotherSheet={
                  otherSheets &&
                  !draft.sheet &&
                  !draft.names &&
                  !reviewSummary &&
                  remainingCapacity > 0
                    ? () => {
                        void changeInput({
                          input: "spreadsheet",
                          sheet: selectTempSheet(otherSheets, 0),
                        });
                        focusSection(inputRef);
                      }
                    : undefined
                }
                busy={!ready || adding || writeBlocked}
                onEdit={openEditor}
                onUpdate={updateTempListing}
                onRemove={removeTempListings}
                onAddToList={addTempListingsToList}
              />
            </FirstPlaygroundPrice>
          </section>
        ) : null}
      </div>
      {editing ? (
        <TempListEditor
          key={editing.listing.id}
          listing={editing.listing}
          storageError={storageError}
          listOptions={[
            ...new Set(listings.flatMap((row) => row.lists ?? [])),
          ].sort()}
          initialMatch={
            editing.listing.cultivarReferenceId
              ? (matches?.[editing.listing.cultivarReferenceId] ?? null)
              : null
          }
          onClose={() => setEditing(null)}
          viewerState={viewer.state}
          selectedCount={(checkedIds ?? editing.scopeIds)?.size}
          guest={viewer.isOrganicGuest(rows)}
          trackPrepared={viewer.trackPrepared}
          onSignIn={viewer.signIn}
          checkoutDisabled={
            !!storageError ||
            !!loadError ||
            busy ||
            viewer.continuing ||
            writeBlocked ||
            (!!pendingCount && !!reviewStorageError)
          }
          onSave={(listing, match, publish) => {
            if (
              getTempListSnapshot().listings !== listings ||
              !listings.includes(editing.listing)
            ) {
              toast.error("Your list changed. Reopen the listing to edit it.");
              return;
            }
            const next = listings.map((row) =>
              row === editing.listing ? listing : row,
            );
            if (!save(next, match ? [match] : [], publish)) {
              toast.error("Could not save your changes. Try again.");
              return;
            }
            const publishScope = checkedIds ?? editing.scopeIds;
            setEditing(null);
            if (publish) {
              const updated = rows.map((row) =>
                row.listing === editing.listing
                  ? toTempPreviewRow(listing, match)
                  : row,
              );
              void viewer.runHandoff(
                selectPlaygroundListingsForImport(updated, publishScope),
                "continue",
              );
            }
          }}
          onRemove={
            listings.some((row) => row.id === editing.listing.id)
              ? () => {
                  if (removeTempListings([editing.listing.id]))
                    setEditing(null);
                }
              : undefined
          }
        />
      ) : null}
      <Dialog
        open={!!replacement}
        onOpenChange={(open) => {
          if (!open) setReplacement(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear this review?</DialogTitle>
            <DialogDescription>
              You will lose changes to {pendingCount}{" "}
              {pendingCount === 1 ? "flower" : "flowers"} in review. Your
              catalog stays the same.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReplacement(null)}>
              Keep review
            </Button>
            <Button
              variant="destructive"
              disabled={busy || writeBlocked}
              onClick={() => {
                if (replacement?.original === getTempReviewSnapshot().draft) {
                  toast.dismiss(unlinkedToastId);
                  void changeInput(replacement.change);
                }
                setReplacement(null);
              }}
            >
              Clear review
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={resetTarget === listings}
        onOpenChange={(open) => setResetTarget(open ? listings : null)}
      >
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
            <Button variant="outline" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (writeBlocked) {
                  resetTempList();
                  if (!getTempListSnapshot().writeBlocked)
                    clearPlaygroundPublication();
                  setResetTarget(null);
                  return;
                }
                if (
                  getTempListSnapshot().listings !== resetTarget ||
                  !save([], [], true)
                ) {
                  toast.error("Could not reset the saved catalog. Try again.");
                  return;
                }
                setResetTarget(null);
                clearPlaygroundPublication();
                setOtherSheets(null);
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
