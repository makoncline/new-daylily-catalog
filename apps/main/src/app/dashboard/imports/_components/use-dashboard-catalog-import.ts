"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useCatalogImporterSession,
  type PlaygroundReviewState,
} from "@/hooks/use-catalog-importer-session";
import { useDashboardDb } from "@/app/dashboard/_components/dashboard-db-provider";

import {
  getCatalogImportRowDisposition,
  prepareCatalogImportListing,
} from "@/lib/catalog-importer";
import {
  getVerifiedImportProgress,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import { getDistinctOffers } from "@/lib/catalog-import-duplicates";
import {
  getSavedImportRowIds,
  getCatalogImportExistingListingMatch,
  type PendingImportRow,
} from "@/lib/catalog-import-existing-listings";
import { capturePosthogEvent } from "@/lib/analytics/posthog";
import { api } from "@/trpc/react";

import { STATUS } from "@/config/constants";
import { IMPORT_BATCH_SIZE } from "./dashboard-import-config";

const interruptedImportMessage =
  "Your import is still saved. Try creating the listings again.";

function getImportErrorMessage(error: unknown) {
  if (
    error instanceof Error &&
    (error.message.includes("Upgrade to Pro") ||
      error.message.includes("Cultivar reference not found") ||
      error.message.includes("Review the existing listing") ||
      error.message.includes("A listing changed after review") ||
      error.message.startsWith("Your garden name changed.") ||
      error.message.startsWith("Your account changed.") ||
      error.message.includes("This import already has a named list") ||
      error.message.includes("Request ID was already used"))
  ) {
    return error.message;
  }

  return interruptedImportMessage;
}

export function useDashboardCatalogImport(
  initialDraft: CatalogImporterDraft | null,
  review?: PlaygroundReviewState,
) {
  const { refreshDashboardCatalog, userId } = useDashboardDb();
  const {
    session,
    sessionRef,
    commitSession,
    prepareKeptDuplicates,
    storageWarning,
    resetSession,
    getSourceCellsForRow,
  } = useCatalogImporterSession(
    review && initialDraft
      ? { ...initialDraft, importOwnerId: initialDraft.importOwnerId ?? userId }
      : initialDraft,
    review,
  );
  const fromPlayground =
    (session.source ?? session.parsedSpreadsheet?.source) === "playground";
  const listTitle = session.importListTitle ?? "";
  const hasList = listTitle.trim().length > 0;
  const setListTitle = (value: string) => {
    if (busy.current || listId) return;
    void commitSession({ importListTitle: value });
    const willHaveList = value.trim().length > 0;
    if (willHaveList === hasList) return;
    setImportedRowIds(new Set());
    if (!willHaveList) {
      setSelectedRowIds(
        (current) =>
          current &&
          new Set([...current].filter((id) => !existingMatches.has(id))),
      );
    }
  };
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string> | null>(
    null,
  );
  const [importedRowIds, setImportedRowIds] = useState(() => new Set<string>());
  const [confirmedListingIds, setConfirmedListingIds] = useState(
    () => new Set<string>(),
  );
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [progress, setProgress] = useState<{
    saved: number;
    total: number;
  } | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const refreshing = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshWarning, setRefreshWarning] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const pendingCheck = useRef<PendingImportRow[] | null>(null);
  const [batchResult, setBatchResult] = useState<{
    alreadyExistedCount: number;
    createdCount: number;
    remainingCount: number;
    totalCreatedCount: number;
  } | null>(null);
  const importCompleted = useRef(false);
  const importTotals = useRef({
    createdCount: 0,
    existingCount: 0,
    importedCount: 0,
  });
  const importRows = api.dashboardV2.listing.importRows.useMutation();
  const wrongOwner =
    !!session.importOwnerId && session.importOwnerId !== userId;
  const profile = api.dashboardV2.userProfile.get.useQuery(undefined, {
    enabled: !wrongOwner && !!session.matchedRows,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    retry: false,
  });
  const status = api.dashboardV2.listing.importStatus.useQuery(
    { projectId: session.projectId },
    {
      enabled: !wrongOwner && !!session.matchedRows,
      refetchOnMount: "always",
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: Infinity,
    },
  );
  const savedList = status.data?.list;
  const listId = session.importListId ?? savedList?.id;
  const checkingCatalog = !wrongOwner && status.isFetching;
  function getCheckFailure():
    | "owner"
    | "catalog"
    | "list-missing"
    | "list-renamed"
    | null {
    if (wrongOwner) return "owner";
    if (checkingCatalog) return null;
    if (status.isError || status.isPaused || status.data?.userId !== userId)
      return "catalog";
    if (
      status.data.listDeleted ||
      (initialDraft?.importListId &&
        savedList?.id !== initialDraft.importListId)
    )
      return "list-missing";
    if (savedList && savedList.title !== listTitle.trim())
      return "list-renamed";
    return null;
  }
  const checkFailure = getCheckFailure();
  const checkFailed = checkFailure !== null;

  const listingRows = useMemo(
    () =>
      (session.matchedRows ?? []).filter((row) => row.rowKind === "listing"),
    [session.matchedRows],
  );
  const reviewRows = useMemo(
    () =>
      listingRows.filter(
        (row) => getCatalogImportRowDisposition(row) === "review",
      ),
    [listingRows],
  );
  const issueRows = useMemo(
    () =>
      listingRows.filter(
        (row) => getCatalogImportRowDisposition(row) === "issue",
      ),
    [listingRows],
  );
  const eligibleRows = useMemo(
    () =>
      listingRows.filter(
        (row) => getCatalogImportRowDisposition(row) === "ready",
      ),
    [listingRows],
  );
  const existingMatchRows = useMemo(() => {
    const listings = status.data?.listings ?? [];
    const bySource = new Map(
      listings.map((listing) => [listing.sourceRowId, listing]),
    );
    const retainedIds = new Set(
      eligibleRows.filter((row) => row.duplicateAccepted).map((row) => row.id),
    );
    const otherListings = listings.filter(
      (listing) =>
        !listing.sourceRowId || !retainedIds.has(listing.sourceRowId),
    );
    return eligibleRows.flatMap((row) => {
      const comparable = prepareCatalogImportListing(row);
      const saved = bySource.get(row.id);
      const match = saved
        ? { kind: "exact" as const, listings: [saved] }
        : getCatalogImportExistingListingMatch(
            comparable,
            row.duplicateAccepted ? otherListings : listings,
          );
      return match.kind === "none" ? [] : [{ comparable, match, row }];
    });
  }, [eligibleRows, status.data]);
  const possibleCount = existingMatchRows.filter(
    ({ match }) => match.kind === "possible",
  ).length;
  const existingMatches = useMemo(
    () => new Map(existingMatchRows.map(({ match, row }) => [row.id, match])),
    [existingMatchRows],
  );
  const members = useMemo(
    () => new Set(savedList?.listings.map(({ id }) => id)),
    [savedList],
  );
  const readyRows = useMemo(() => {
    if (checkingCatalog || checkFailed) return [];
    return eligibleRows.filter((row) => {
      if (importedRowIds.has(row.id)) return false;
      const match = existingMatches.get(row.id);
      if (!match) return true;
      return (
        hasList &&
        match.kind === "exact" &&
        !match.listings.some(({ id }) => members.has(id))
      );
    });
  }, [
    checkingCatalog,
    checkFailed,
    members,
    eligibleRows,
    existingMatches,
    importedRowIds,
    hasList,
  ]);
  const readyRowIds = useMemo(
    () => new Set(readyRows.map((row) => row.id)),
    [readyRows],
  );
  const reviewIds = useMemo(
    () => new Set(session.importReviewRowIds),
    [session.importReviewRowIds],
  );
  const uncheckedIds = useMemo(
    () => new Set(session.importUncheckedRowIds),
    [session.importUncheckedRowIds],
  );
  const defaultSelectedRowIds = useMemo(
    () =>
      new Set(
        (session.source === "playground"
          ? readyRows
          : readyRows.slice(0, IMPORT_BATCH_SIZE)
        )
          .filter((row) => !reviewIds.has(row.id) && !uncheckedIds.has(row.id))
          .map((currentRow) => currentRow.id),
      ),
    [readyRows, reviewIds, uncheckedIds, session.source],
  );
  const effectiveSelectedRowIds = selectedRowIds ?? defaultSelectedRowIds;
  const offerPairs = useMemo(
    () =>
      fromPlayground && issueRows.length && readyRowIds.size
        ? getDistinctOffers(listingRows, readyRowIds, existingMatches)
        : [],
    [fromPlayground, issueRows, readyRowIds, listingRows, existingMatches],
  );
  const pairedIds = new Set(offerPairs.map((pair) => pair.secondId));
  const keepBoth = async (pair: (typeof offerPairs)[number]) => {
    if (busy.current || storageWarning || !offerPairs.includes(pair)) return;
    const ids = [pair.firstId, pair.secondId];
    const update = prepareKeptDuplicates(ids);
    if (!update) return;
    setSelectedRowIds((current) => {
      const next = new Set(current ?? defaultSelectedRowIds);
      for (const id of ids) {
        if (!uncheckedIds.has(id) && !reviewIds.has(id)) next.add(id);
      }
      return next;
    });
    if (await commitSession(update))
      setLiveAnnouncement(`Kept both offers for ${pair.title}.`);
  };
  const additionalRows = readyRows.filter(
    ({ id }) =>
      !effectiveSelectedRowIds.has(id) &&
      !reviewIds.has(id) &&
      !uncheckedIds.has(id),
  );
  const selectRemaining = () => {
    if (busy.current) return;
    setSelectedRowIds(
      new Set([
        ...effectiveSelectedRowIds,
        ...additionalRows.map(({ id }) => id),
      ]),
    );
  };
  const resetSelection = () => {
    if (!busy.current) setSelectedRowIds(null);
  };
  const uncheckedMatch = readyRows.find(
    (row) => reviewIds.has(row.id) && !effectiveSelectedRowIds.has(row.id),
  );
  const reviewWarning =
    !isImporting && uncheckedMatch
      ? `${importError?.startsWith("A listing changed after review.") ? "" : `Check ${uncheckedMatch.title}. `}Select each changed listing individually to include it. New listings go public immediately.`
      : null;
  const selectedReadyRows = useMemo(
    () => readyRows.filter((row) => effectiveSelectedRowIds.has(row.id)),
    [effectiveSelectedRowIds, readyRows],
  );
  const importedRows = useMemo(
    () =>
      eligibleRows.filter(
        (row) => importedRowIds.has(row.id) && !existingMatches.has(row.id),
      ),
    [eligibleRows, existingMatches, importedRowIds],
  );
  const builderExcludedRows = listingRows.filter(
    (row) => getCatalogImportRowDisposition(row) === "excluded",
  );
  const builderExcludedCount = builderExcludedRows.length;

  const setRowsSelected = useCallback(
    (rowIds: string[], selected: boolean, individual = false) => {
      if (busy.current) return;
      const next = new Set(effectiveSelectedRowIds);
      const unchecked = new Set(uncheckedIds);
      for (const rowId of rowIds) {
        if (!readyRowIds.has(rowId)) continue;
        if (selected) {
          if (!individual && reviewIds.has(rowId)) continue;
          unchecked.delete(rowId);
          next.add(rowId);
        } else {
          next.delete(rowId);
          unchecked.add(rowId);
        }
      }
      setSelectedRowIds(next);
      void commitSession({
        importUncheckedRowIds: unchecked.size ? [...unchecked] : undefined,
      });
    },
    [
      commitSession,
      effectiveSelectedRowIds,
      readyRowIds,
      reviewIds,
      uncheckedIds,
    ],
  );

  const setRowSelected = (rowId: string, selected: boolean) => {
    if (
      selected &&
      reviewIds.has(rowId) &&
      importError?.startsWith("A listing changed after review.")
    )
      setImportError(null);
    setRowsSelected([rowId], selected, true);
  };

  const startOver = async () => {
    if (busy.current) return;
    busy.current = true;
    const cleared = await resetSession();
    busy.current = false;
    if (!cleared) return;
    setLiveAnnouncement("Local progress cleared.");
    pendingCheck.current = null;
    setRefreshWarning(false);
    setSelectedRowIds(null);
    setImportedRowIds(new Set());
    setConfirmedListingIds(new Set());
    setImportError(null);
    setBatchResult(null);
    importCompleted.current = false;
    importTotals.current = {
      createdCount: 0,
      existingCount: 0,
      importedCount: 0,
    };
  };

  const retryRefresh = async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    setIsRefreshing(true);
    setRefreshWarning(false);
    try {
      await refreshDashboardCatalog();
    } catch {
      setRefreshWarning(true);
    } finally {
      refreshing.current = false;
      setIsRefreshing(false);
    }
  };

  const checkSavedImport = async () => {
    const pending = pendingCheck.current;
    const latest = await status.refetch();
    if (
      !pending ||
      pending !== pendingCheck.current ||
      !latest?.isSuccess ||
      latest.isFetching ||
      latest.isPaused ||
      latest.data.userId !== userId
    )
      return false;
    const { list, listDeleted, listings } = latest.data;
    if (
      listDeleted ||
      (session.importListId && list?.id !== session.importListId) ||
      (hasList && list?.title !== listTitle.trim())
    )
      return false;

    pendingCheck.current = null;
    const saved = getSavedImportRowIds(
      pending,
      listings,
      hasList ? list : null,
      session.matchedRows,
    );
    const progress = getVerifiedImportProgress(
      sessionRef.current.importPendingRows,
      saved,
      list?.id,
    );
    if (progress) await commitSession(progress);
    return saved.size === pending.length;
  };

  const retryCheck = async () => {
    if (wrongOwner) return window.location.reload();
    if (await checkSavedImport()) {
      setImportError(null);
      setSelectedRowIds(null);
      if (!batchResult || refreshWarning) await retryRefresh();
    }
  };

  const selectionHasNewListings = selectedReadyRows.some(
    (row) => !existingMatches.has(row.id),
  );
  const publicName =
    !profile.isFetching &&
    !profile.isPaused &&
    !profile.isError &&
    profile.data?.userId === userId
      ? (profile.data.title?.trim() ?? "")
      : undefined;
  const checkingGardenName = selectionHasNewListings && profile.isFetching;
  const retryGardenNameCheck =
    selectionHasNewListings && !checkingGardenName && publicName === undefined
      ? () => void profile.refetch()
      : undefined;
  const canNameGarden = selectionHasNewListings && publicName === "";
  const [gardenName, setGardenName] = useState("");

  const runImport = async () => {
    if (busy.current || checkingCatalog || checkFailed || checkingGardenName)
      return;
    pendingCheck.current = null;
    setImportError(null);
    setBatchResult(null);
    const rows = selectedReadyRows.map((row) => ({
      ...prepareCatalogImportListing(row),
      allowExistingDuplicate:
        row.duplicateAccepted && !existingMatches.has(row.id),
      expectedListingId: existingMatches.get(row.id)?.listings[0]?.id,
      importKey: `${session.projectId}:${row.id}`,
    }));

    if (rows.length === 0) {
      setImportError("Select at least one listing to import.");
      return;
    }

    const oversizedRow = rows.find(
      (row) =>
        (row.description?.length ?? 0) > 10_000 ||
        (row.privateNote?.length ?? 0) > 10_000,
    );
    if (oversizedRow) {
      setImportError(
        `Shorten the description or private note for ${oversizedRow.title} to 10,000 characters or fewer in the import builder.`,
      );
      return;
    }

    busy.current = true;
    setIsImporting(true);
    setRefreshWarning(false);
    const protectedIds = new Set(reviewIds);
    for (const row of selectedReadyRows) {
      if (existingMatches.has(row.id)) protectedIds.add(row.id);
    }
    const importedIds = new Set<string>();
    const confirmed = new Set<string>();
    let createdCount = 0;
    let alreadyExistedCount = 0;
    let savedListId = listId;
    let name = canNameGarden ? gardenName.trim() : "";
    let recheck = false;
    // Keep only the outstanding row keys. A tab can close after the server saves a batch.
    const pending = fromPlayground
      ? readyRows
          .filter(({ id }) => !uncheckedIds.has(id))
          .map(({ id }) => ({
            rowId: id,
            expectedListingId: existingMatches.get(id)?.listings[0]?.id,
          }))
      : undefined;
    const saveProgress = () =>
      commitSession({
        importOwnerId: userId,
        importPendingRows: pending?.filter(
          ({ rowId }) => !importedIds.has(rowId),
        ),
        importListId: savedListId,
        importReviewRowIds: protectedIds.size ? [...protectedIds] : undefined,
      });
    try {
      for (let start = 0; start < rows.length; start += IMPORT_BATCH_SIZE) {
        if (rows.length > IMPORT_BATCH_SIZE) {
          setProgress({ saved: start, total: rows.length });
        }
        // Check the draft in case another tab changed it between requests.
        if (!(await saveProgress())) {
          setImportError(
            "Could not save your import progress. Check the saved draft before you retry.",
          );
          return;
        }
        if (!mounted.current) return;
        const batch = rows.slice(start, start + IMPORT_BATCH_SIZE);
        const result = await importRows.mutateAsync({
          rows: batch,
          gardenName: name || undefined,
          list: hasList
            ? { key: session.projectId, title: listTitle.trim() }
            : undefined,
        });
        const previousProtected = protectedIds.size;
        for (const { id } of selectedReadyRows.slice(
          start,
          start + batch.length,
        )) {
          importedIds.add(id);
          protectedIds.delete(id);
        }
        for (const id of result.listingIds) confirmed.add(id);
        const existing = result.existingCount + result.skippedExactCount;
        createdCount += result.createdCount;
        alreadyExistedCount += existing;
        importTotals.current.createdCount += result.createdCount;
        importTotals.current.existingCount += existing;
        importTotals.current.importedCount += batch.length;
        if (result.existingCount > 0) recheck = true;
        if (result.createdCount > 0) {
          if (name) {
            name = "";
            setGardenName("");
            void profile.refetch();
          }
          capturePosthogEvent("catalog_import_listings_created", {
            created_count: result.createdCount,
            existing_count: existing,
            import_id: session.projectId,
            imported_count: batch.length,
            remaining_count: readyRows.length - importedIds.size,
          });
        }
        const newList = result.listId && !savedListId;
        savedListId = result.listId ?? savedListId;
        if (!mounted.current) return;
        if (
          importedIds.size === rows.length &&
          (pending || newList || protectedIds.size !== previousProtected)
        ) {
          await saveProgress();
        }
      }
      if (recheck) {
        await status.refetch();
        if (name) await profile.refetch();
      }
      setSelectedRowIds(null);
      if (importedIds.size === readyRows.length && !importCompleted.current) {
        importCompleted.current = true;
        const otherExactIds = new Set(
          existingMatchRows.flatMap(({ match, row }) =>
            match.kind === "exact" &&
            !importedRowIds.has(row.id) &&
            !importedIds.has(row.id)
              ? [match.listings[0]!.id]
              : [],
          ),
        );
        capturePosthogEvent("catalog_import_completed", {
          created_count: importTotals.current.createdCount,
          existing_count:
            otherExactIds.size + importTotals.current.existingCount,
          import_id: session.projectId,
          imported_count: importTotals.current.importedCount,
          skipped_count:
            reviewRows.length +
            issueRows.length +
            builderExcludedCount +
            possibleCount,
        });
      }
    } catch (error) {
      const message = getImportErrorMessage(error);
      const changed = message.startsWith("A listing changed after review.");
      setSelectedRowIds(
        new Set(
          selectedReadyRows
            .filter(
              ({ id }) =>
                !importedIds.has(id) && !(changed && existingMatches.has(id)),
            )
            .map(({ id }) => id),
        ),
      );
      if (message.startsWith("Your garden name changed.")) {
        await profile.refetch();
        setGardenName("");
      } else {
        // A dropped response can follow a successful write. Check before offering a retry.
        if (message === interruptedImportMessage)
          pendingCheck.current = selectedReadyRows.map(({ id }, index) => ({
            rowId: id,
            expectedListingId: rows[index]?.expectedListingId,
          }));
        const saved = await checkSavedImport();
        if (name) void profile.refetch();
        if (saved) {
          setSelectedRowIds(null);
          if (!importedIds.size) await retryRefresh();
          return;
        }
      }
      setImportError(message.replace("Reload this page and check ", "Check "));
      capturePosthogEvent("catalog_import_failed", {
        error_code: "catalog_write_failed",
        import_id: session.projectId,
        stage: "dashboard-import",
      });
    } finally {
      if (importedIds.size > 0 && mounted.current) {
        setImportedRowIds((current) => new Set([...current, ...importedIds]));
        setConfirmedListingIds(
          (current) => new Set([...current, ...confirmed]),
        );
        setBatchResult({
          alreadyExistedCount,
          createdCount,
          remainingCount: readyRows.length - importedIds.size,
          totalCreatedCount: importTotals.current.createdCount,
        });
        await retryRefresh();
      }
      setProgress(null);
      busy.current = false;
      setIsImporting(false);
    }
  };

  const importListingIds = new Set(confirmedListingIds);
  let hasVisibleImport = false;
  for (const listing of status.data?.listings ?? []) {
    if (!listing.sourceRowId || !existingMatches.has(listing.sourceRowId))
      continue;
    importListingIds.add(listing.id);
    if (listing.status !== STATUS.HIDDEN) hasVisibleImport = true;
  }
  for (const { match } of existingMatchRows) {
    if (match.kind !== "exact") continue;
    const member = match.listings.find(({ id }) => members.has(id));
    if (member) importListingIds.add(member.id);
  }
  const canViewCatalog =
    !checkingCatalog &&
    !checkFailed &&
    !storageWarning &&
    !isImporting &&
    !importError &&
    !refreshWarning &&
    !isRefreshing &&
    ((batchResult?.totalCreatedCount ?? 0) > 0 || hasVisibleImport);

  const onlyUncheckedRemain = readyRows.every(({ id }) => uncheckedIds.has(id));
  return {
    additionalCount: additionalRows.length,
    selectRemaining,
    resetSelection,
    progress,
    possibleCount,
    batchResult,
    canShareCatalog: canViewCatalog && onlyUncheckedRemain,
    directPlayground:
      fromPlayground &&
      !listingRows.some((row) => row.id.startsWith("preview-")),
    canViewPartialCatalog:
      canViewCatalog &&
      !onlyUncheckedRemain &&
      session.importOwnerId === userId,
    builderExcludedRows,
    checkingCatalog,
    checkFailure,
    retryCheck,
    existingMatchRows,
    getSourceCellsForRow,
    hasPreparedRows: session.matchedRows !== null,
    hasSpreadsheet: session.parsedSpreadsheet !== null,
    importedRows,
    importListingCount: importListingIds.size,
    singleListingId:
      importListingIds.size === 1
        ? importListingIds.values().next().value
        : undefined,
    savedListCount: listId
      ? new Set([...members, ...confirmedListingIds]).size
      : 0,
    importedRowCount: importedRowIds.size,
    importError,
    reviewWarning,
    isImporting,
    isRefreshing,
    issueRows: issueRows.filter((row) => !pairedIds.has(row.id)),
    keepBoth,
    offerPairs,
    liveAnnouncement,
    listTitle,
    listId,
    setListTitle,
    storageWarning,
    projectId: session.projectId,
    readyRows,
    refreshWarning,
    retryRefresh,
    reviewRows,
    runImport,
    selectionHasNewListings,
    selectionHasExistingListings: selectedReadyRows.some(({ id }) =>
      existingMatches.has(id),
    ),
    publicName,
    checkingGardenName,
    retryGardenNameCheck,
    canNameGarden,
    gardenName,
    setGardenName,
    selectedReadyRows,
    selectedRowIds: effectiveSelectedRowIds,
    setRowSelected,
    setRowsSelected,
    startOver,
  };
}
