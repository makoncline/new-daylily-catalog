"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useCatalogImporterSession } from "@/hooks/use-catalog-importer-session";
import { useDashboardDb } from "@/app/dashboard/_components/dashboard-db-provider";

import {
  getCatalogImportRowDisposition,
  prepareCatalogImportListing,
} from "@/lib/catalog-importer";
import { type CatalogImporterDraft } from "@/lib/catalog-importer-draft";
import { getCatalogImportExistingListingMatch } from "@/lib/catalog-import-existing-listings";
import { capturePosthogEvent } from "@/lib/analytics/posthog";
import { api } from "@/trpc/react";

import { STATUS } from "@/config/constants";
import { IMPORT_BATCH_SIZE } from "./dashboard-import-config";

function getImportErrorMessage(error: unknown) {
  if (
    error instanceof Error &&
    (error.message.includes("Upgrade to Pro") ||
      error.message.includes("Cultivar reference not found") ||
      error.message.includes("Review the existing listing") ||
      error.message.includes("This import already has a named list") ||
      error.message.includes("Request ID was already used"))
  ) {
    return error.message;
  }

  return "Your import is still saved. Try creating the listings again.";
}

export function useDashboardCatalogImport(
  initialDraft: CatalogImporterDraft | null,
) {
  const { refreshDashboardCatalog, userId } = useDashboardDb();
  const {
    session,
    commitSession,
    storageWarning,
    resetSession,
    getSourceCellsForRow,
  } = useCatalogImporterSession(initialDraft);
  const listTitle = session.importListTitle ?? "";
  const hasList = listTitle.trim().length > 0;
  const setListTitle = (value: string) => {
    if (busy.current || listId) return;
    void commitSession({ importListTitle: value });
    setSelectedRowIds(null);
    if (Boolean(value.trim()) !== hasList) setImportedRowIds(new Set());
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
  const [isImporting, setIsImporting] = useState(false);
  const refreshing = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshWarning, setRefreshWarning] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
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
  const retryCheck = () => {
    if (wrongOwner) window.location.reload();
    else void status.refetch();
  };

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
  const defaultSelectedRowIds = useMemo(
    () =>
      new Set(
        readyRows
          .slice(0, IMPORT_BATCH_SIZE)
          .map((currentRow) => currentRow.id),
      ),
    [readyRows],
  );
  const effectiveSelectedRowIds = selectedRowIds ?? defaultSelectedRowIds;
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
    (rowIds: string[], selected: boolean) => {
      if (busy.current) return;
      setSelectedRowIds((current) => {
        const next = new Set(current ?? defaultSelectedRowIds);
        for (const rowId of rowIds) {
          if (
            selected &&
            readyRowIds.has(rowId) &&
            next.size < IMPORT_BATCH_SIZE
          )
            next.add(rowId);
          else if (!selected) next.delete(rowId);
        }
        return next;
      });
    },
    [defaultSelectedRowIds, readyRowIds],
  );

  const setRowSelected = (rowId: string, selected: boolean) =>
    setRowsSelected([rowId], selected);

  const startOver = async () => {
    if (busy.current) return;
    busy.current = true;
    const cleared = await resetSession();
    busy.current = false;
    if (!cleared) return;
    setLiveAnnouncement("Local progress cleared.");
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

  const runImport = async () => {
    if (busy.current || checkingCatalog || checkFailed) return;
    setImportError(null);
    setBatchResult(null);
    const rows = selectedReadyRows.map((row) => ({
      ...prepareCatalogImportListing(row),
      allowExistingDuplicate:
        row.duplicateAccepted && !existingMatches.has(row.id),
      importKey: `${session.projectId}:${row.id}`,
    }));

    if (rows.length === 0) {
      setImportError("Select at least one listing to import.");
      return;
    }
    if (rows.length > IMPORT_BATCH_SIZE) {
      setImportError("Select no more than 100 listings.");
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
    try {
      const saved = await commitSession({
        importOwnerId: userId,
        importListId: listId,
      });
      if (!saved) {
        setImportError(
          "Could not save your import progress. Check the saved draft before you retry.",
        );
        return;
      }
      const result = await importRows.mutateAsync({
        rows,
        list: hasList
          ? { key: session.projectId, title: listTitle.trim() }
          : undefined,
      });
      if (result.listId && !listId)
        await commitSession({ importListId: result.listId });
      const importedIds = selectedReadyRows.map((row) => row.id);
      const remainingCount = Math.max(0, readyRows.length - rows.length);
      const batchExistingCount =
        result.existingCount + result.skippedExactCount;
      const nextTotals = {
        createdCount: importTotals.current.createdCount + result.createdCount,
        existingCount: importTotals.current.existingCount + batchExistingCount,
        importedCount: importTotals.current.importedCount + rows.length,
      };
      importTotals.current = nextTotals;
      setImportedRowIds((current) => new Set([...current, ...importedIds]));
      setConfirmedListingIds(
        (current) => new Set([...current, ...result.listingIds]),
      );
      setSelectedRowIds(null);
      setBatchResult({
        alreadyExistedCount: batchExistingCount,
        createdCount: result.createdCount,
        remainingCount,
        totalCreatedCount: nextTotals.createdCount,
      });
      if (result.createdCount > 0) {
        capturePosthogEvent("catalog_import_listings_created", {
          created_count: result.createdCount,
          existing_count: batchExistingCount,
          import_id: session.projectId,
          imported_count: rows.length,
          remaining_count: remainingCount,
        });
      }
      if (remainingCount === 0 && !importCompleted.current) {
        importCompleted.current = true;
        capturePosthogEvent("catalog_import_completed", {
          created_count: nextTotals.createdCount,
          existing_count:
            existingMatchRows.filter(
              ({ row }) =>
                !importedRowIds.has(row.id) && !importedIds.includes(row.id),
            ).length + nextTotals.existingCount,
          import_id: session.projectId,
          imported_count: nextTotals.importedCount,
          skipped_count:
            reviewRows.length + issueRows.length + builderExcludedCount,
        });
      }
      await retryRefresh();
    } catch (error) {
      setImportError(getImportErrorMessage(error));
      capturePosthogEvent("catalog_import_failed", {
        error_code: "catalog_write_failed",
        import_id: session.projectId,
        stage: "dashboard-import",
      });
    } finally {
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
  const canShareCatalog =
    !checkingCatalog &&
    !checkFailed &&
    !storageWarning &&
    readyRows.length === 0 &&
    !isImporting &&
    !importError &&
    !refreshWarning &&
    !isRefreshing &&
    ((batchResult?.totalCreatedCount ?? 0) > 0 || hasVisibleImport);

  return {
    batchResult,
    canShareCatalog,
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
    savedListCount: listId
      ? new Set([...members, ...confirmedListingIds]).size
      : 0,
    importedRowCount: importedRowIds.size,
    importError,
    isImporting,
    isRefreshing,
    issueRows,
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
    selectedReadyRows,
    selectedRowIds: effectiveSelectedRowIds,
    setRowSelected,
    setRowsSelected,
    startOver,
  };
}
