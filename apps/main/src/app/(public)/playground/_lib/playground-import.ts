import {
  assignCatalogImportDuplicateGroups,
  getCatalogImportGroupStarts,
  getCatalogImportState,
} from "@/lib/catalog-importer";
import {
  createCatalogImporterProjectId,
  readPlaygroundReview,
  serializeCatalogImporterSession,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import {
  getCatalogImporterMembershipPath,
  catalogImporterViewerResponseSchema,
  getCatalogImporterCheckoutPath,
  PLAYGROUND_RETURN_PATH,
  type CatalogImporterViewerState,
} from "@/lib/catalog-importer-membership";
import { readImportCheckout } from "@/lib/catalog-import-checkout-attempt";
import { withSubscribeSuccessSyncedParam } from "@/lib/utils/safe-redirect";
import {
  matchTempListings,
  toTempPreviewRow,
  tempListingInputSchema,
  type TempPreviewRow,
} from "./temp-list";
import { getTempListSnapshot } from "./temp-list-store";
import { normalizeCatalogListNames } from "./temp-list-values";
import {
  currentPlaygroundPublication,
  getPlaygroundPublication,
  startPlaygroundPublication,
} from "./playground-publication";

export const PLAYGROUND_SIGN_IN_PATH =
  "/sign-in?returnTo=" + encodeURIComponent(PLAYGROUND_RETURN_PATH);

export type PlaygroundHandoffIntent = "continue" | "review";

export function selectPlaygroundListingsForImport(
  sourceRows: TempPreviewRow[],
  selectedIds?: ReadonlySet<string>,
) {
  const rows = selectedIds
    ? sourceRows.filter(({ listing }) => selectedIds.has(listing.id))
    : sourceRows;
  const valid: TempPreviewRow[] = [];
  const ids = new Set<string>();
  const lists: string[][] = [];

  for (const row of rows) {
    const { listing, match } = row;
    const id = listing.id.trim();
    if (
      !id ||
      id.length > 200 ||
      ids.has(id) ||
      !tempListingInputSchema.safeParse(listing).success ||
      listing.cultivarReferenceId !== (match?.cultivarReferenceId ?? null)
    )
      continue;

    ids.add(id);
    lists.push(normalizeCatalogListNames(listing.lists ?? []));
    valid.push(row);
  }

  const groupStarts = getCatalogImportGroupStarts(
    valid.map(({ listing }) => ({
      title: listing.name,
      cultivarReferenceId: listing.cultivarReferenceId,
    })),
  );
  const previewRows = valid.filter((_, index) => groupStarts[index] === index);
  const title = lists[0]?.[0];
  const sharedListTitle =
    title &&
    lists.every(
      (names) =>
        names.length === 1 && names[0]?.toLowerCase() === title.toLowerCase(),
    )
      ? title
      : undefined;

  return {
    sourceRows,
    selectedIds,
    rows,
    valid,
    duplicates: valid.length - previewRows.length,
    previewRows,
    skipped: rows.length - valid.length,
    sharedListTitle,
    hasLists: lists.some((names) => names.length > 0),
  };
}

type Selection = ReturnType<typeof selectPlaygroundListingsForImport>;

export function createPlaygroundImportDraft(
  { valid, sharedListTitle }: Selection,
  projectId = `playground-${createCatalogImporterProjectId()}`,
) {
  if (!valid.length) throw new Error("No listings are ready to publish.");
  const matchedRows = assignCatalogImportDuplicateGroups(
    valid.map(({ listing, match }, index) => ({
      id: listing.id.trim(),
      title: listing.name.trim(),
      sourceTitle: listing.name,
      rowKind: "listing",
      sourceRow: index + 1,
      preserveTitle: true,
      outputState: "included",
      match,
      suggestedMatch: match,
      linkState: match ? "linked" : "intentionally-unmatched",
      linkProvenance: match ? "saved-id" : null,
      sourceCultivarReferenceId: listing.cultivarReferenceId ?? "",
      cultivarReferenceIdWarning: null,
      price: listing.price,
      sourcePrice: listing.price === null ? "" : String(listing.price),
      priceWarning: null,
      description: listing.description.trim(),
      privateNote: listing.privateNote.trim(),
      duplicateAccepted: false,
      duplicateOfSourceRow: null,
    })),
  );
  const { counts } = getCatalogImportState(matchedRows);
  return serializeCatalogImporterSession({
    source: "playground",
    activeReviewRowId: null,
    headerRowIndex: null,
    importListTitle: sharedListTitle,
    initialIssueCount: counts.issueCount + counts.warningCount,
    initialReviewCount: counts.reviewQueueCount,
    mapping: {
      title: null,
      price: null,
      description: null,
      privateNote: null,
      cultivarReferenceId: null,
    },
    matchedRows,
    matchedRowsKey: null,
    parsedSpreadsheet: null,
    projectId,
    reviewedIssueActions: [],
    selectedSheetIndex: 0,
  });
}

function restoreReview(
  previous: CatalogImporterDraft,
  next: CatalogImporterDraft,
) {
  const byId = new Map(previous.matchedRows?.map((row) => [row.id, row]));
  const reviewIds = new Set(previous.importReviewRowIds);
  const rows = next.matchedRows!.map((row) => {
    const old = byId.get(row.id);
    if (!old) return row;
    const sameOffer =
      row.title === old.title &&
      row.sourceCultivarReferenceId === old.sourceCultivarReferenceId &&
      row.description === old.description &&
      row.privateNote === old.privateNote;
    if (!sameOffer || old.price !== row.price) reviewIds.add(row.id);
    return sameOffer && old.duplicateAccepted
      ? { ...row, duplicateAccepted: true }
      : row;
  });
  return {
    ...next,
    importOwnerId: previous.importOwnerId,
    importListId: previous.importListId,
    importPendingRows: previous.importPendingRows,
    importListTitle: previous.importListTitle ?? next.importListTitle,
    importUncheckedRowIds: previous.importUncheckedRowIds,
    importReviewRowIds: reviewIds.size ? [...reviewIds] : undefined,
    matchedRows: assignCatalogImportDuplicateGroups(rows),
  };
}

export async function loadPlaygroundReview(projectId: string) {
  const publication = getPlaygroundPublication();
  if (publication?.projectId !== projectId) return null;
  const { included: listings } = publication;
  const source = getTempListSnapshot().listings;
  const isCurrent = () => {
    const current = getPlaygroundPublication();
    return (
      current?.projectId === projectId &&
      getTempListSnapshot().listings === source &&
      current.included.length === listings.length &&
      current.included.every((row, i) => row === listings[i])
    );
  };
  const [saved, matches] = await Promise.all([
    readPlaygroundReview(projectId),
    matchTempListings(listings, { preserveLinks: true }),
  ]);
  if (!isCurrent()) return null;
  const selection = selectPlaygroundListingsForImport(
    listings.map((listing, i) =>
      toTempPreviewRow(listing, matches[i]?.exactMatch ?? null),
    ),
  );
  if (selection.skipped)
    throw new Error(
      "Check your cultivar links in Playground before publishing.",
    );
  const next = createPlaygroundImportDraft(selection, projectId);
  const draft = saved ? restoreReview(saved, next) : next;
  // A grower can rename a list in review. Compare the original Playground names.
  const sourceTitle = next.importListTitle ?? "";
  const previousTitle =
    saved?.playgroundListTitle ??
    (publication.selectedIds ? saved?.importListTitle : undefined);
  const changedList =
    previousTitle !== undefined &&
    previousTitle.toLowerCase() !== sourceTitle.toLowerCase();
  if (changedList) draft.importListTitle = next.importListTitle;
  // The server can save the list before this tab receives its ID.
  const needsNewReview =
    changedList &&
    !!saved?.importListTitle &&
    (!!saved.importListId || !!saved.importPendingRows?.length) &&
    saved.importListTitle.toLowerCase() !== sourceTitle.toLowerCase();
  // Keep earlier decisions for plants outside this sale out of the active review.
  const included = new Set(listings.map(({ id }) => id));
  const excluded = new Set(
    source.filter(({ id }) => !included.has(id)).map(({ id }) => id),
  );
  const otherRows = saved?.matchedRows?.filter(({ id }) => excluded.has(id));
  const otherPending = saved?.importPendingRows?.filter(({ rowId }) =>
    excluded.has(rowId),
  );
  if (otherPending?.length) {
    draft.importPendingRows = saved?.importPendingRows?.filter(({ rowId }) =>
      included.has(rowId),
    );
  }
  function forStorage(active: CatalogImporterDraft) {
    const review = { ...active, playgroundListTitle: sourceTitle };
    if (!otherRows?.length && !otherPending?.length) return review;
    return {
      ...review,
      matchedRows: [...(active.matchedRows ?? []), ...(otherRows ?? [])],
      importPendingRows: [
        ...(active.importPendingRows ?? []),
        ...(otherPending ?? []),
      ],
    };
  }
  return { draft, saved, isCurrent, forStorage, needsNewReview };
}

export const PLAYGROUND_VIEWER_QUERY_KEY = ["playground-viewer-state"] as const;
export const PLAYGROUND_VIEWER_TIMEOUT_MS = 5_000;

export async function fetchPlaygroundViewerState(
  timeoutMs?: number,
): Promise<CatalogImporterViewerState | null> {
  const viewer = await fetchPlaygroundViewer(timeoutMs);
  return viewer?.membershipConfirmed === false
    ? null
    : (viewer?.viewerState ?? null);
}

async function fetchPlaygroundViewer(timeoutMs?: number, checkOwner = false) {
  const signal =
    timeoutMs !== undefined && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  const path = "/api/catalog-importer/viewer-state";
  const response = await fetch(checkOwner ? path + "?account=1" : path, {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) return null;
  return (
    catalogImporterViewerResponseSchema.safeParse(await response.json()).data ??
    null
  );
}

export async function canOpenPlaygroundCheckout(
  projectId: string,
  clerkUserId: string,
) {
  const saved = await readPlaygroundReview(projectId);
  if (saved?.importOwnerId) {
    const viewer = await fetchPlaygroundViewer(
      PLAYGROUND_VIEWER_TIMEOUT_MS,
      true,
    ).catch(() => null);
    if (
      viewer?.account?.clerkUserId !== clerkUserId ||
      viewer.account.id !== saved.importOwnerId
    )
      return false;
  }
  return currentPlaygroundPublication() === projectId;
}

export async function preparePlaygroundHandoff(
  selection: Selection,
  intent: PlaygroundHandoffIntent,
) {
  const viewer = await fetchPlaygroundViewerState(
    PLAYGROUND_VIEWER_TIMEOUT_MS,
  ).catch(() => null);
  if (!viewer) throw new Error("Could not check your account. Try again.");
  const current = getTempListSnapshot();
  if (
    current.writeBlocked ||
    current.storageError ||
    !selection.rows.length ||
    current.listings.length !== selection.sourceRows.length ||
    selection.sourceRows.some(
      ({ listing }, i) => listing !== current.listings[i],
    )
  ) {
    throw new Error(
      "Your Playground catalog changed. Check the saved listings and try again.",
    );
  }
  if (selection.skipped)
    throw new Error(
      "Check your cultivar links in Playground before publishing.",
    );
  const projectId = startPlaygroundPublication({
    selectedIds: selection.selectedIds ? [...selection.selectedIds] : null,
  });
  const draft = createPlaygroundImportDraft(selection, projectId);
  const reviewPath = getCatalogImporterMembershipPath(projectId);
  const destination =
    intent === "review" ||
    viewer === "pro" ||
    readImportCheckout(projectId)?.confirming
      ? viewer === "anonymous"
        ? `/sign-in?returnTo=${encodeURIComponent(reviewPath)}`
        : withSubscribeSuccessSyncedParam(reviewPath)
      : getCatalogImporterCheckoutPath(projectId, PLAYGROUND_RETURN_PATH);
  if (!destination) throw new Error("Could not prepare checkout. Try again.");
  return { status: "ready", destination, draft } as const;
}
