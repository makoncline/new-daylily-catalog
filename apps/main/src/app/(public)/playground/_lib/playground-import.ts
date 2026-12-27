import {
  applyAutomaticCultivarMatches,
  assignCatalogImportDuplicateGroups,
  createCatalogImportRows,
  getCatalogImportGroupStarts,
  getCatalogImportState,
  type CatalogColumnMapping,
  type CultivarMatchCandidate,
} from "@/lib/catalog-importer";
import {
  createCatalogImporterProjectId,
  readCatalogImporterDraft,
  replaceCatalogImporterDraft,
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
  createTempListSpreadsheet,
  TEMP_LIST_CULTIVAR_HEADERS,
  tempListingInputSchema,
  type TempPreviewRow,
} from "./temp-list";
import { getTempListSnapshot } from "./temp-list-store";
import {
  CATALOG_LISTING_HEADERS,
  normalizeCatalogListNames,
} from "./temp-list-values";

const mapping: CatalogColumnMapping = {
  title: 0,
  price: 1,
  description: 2,
  privateNote: 3,
  cultivarReferenceId: 4,
};

export type PlaygroundHandoffIntent = "continue" | "review" | "sign-in";

export function selectPlaygroundListingsForImport(rows: TempPreviewRow[]) {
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

export function createPlaygroundImportDraft({
  valid,
  sharedListTitle,
}: Selection) {
  if (!valid.length) throw new Error("No listings are ready to import.");
  const parsedSpreadsheet = {
    ...createTempListSpreadsheet(valid),
    source: "playground" as const,
  };
  const matches = new Map<string, CultivarMatchCandidate>();
  for (const { match } of valid) {
    if (match) matches.set(match.cultivarReferenceId, match);
  }
  const rows = createCatalogImportRows({
    headerRowIndex: 0,
    mapping,
    rows: parsedSpreadsheet.sheets[0]!.rows,
  });
  if (rows.length !== valid.length) {
    throw new Error("Check the flower names in Playground and try again.");
  }
  const matchedRows = applyAutomaticCultivarMatches({
    rows: rows.map((row, index) => ({
      ...row,
      id: valid[index]!.listing.id.trim(),
    })),
    automaticMatches: new Map(),
    cultivarReferenceMatches: matches,
  });
  const { counts } = getCatalogImportState(matchedRows);

  return serializeCatalogImporterSession({
    activeReviewRowId: null,
    headerRowIndex: 0,
    importListTitle: sharedListTitle,
    initialIssueCount: counts.issueCount + counts.warningCount,
    initialReviewCount: counts.reviewQueueCount,
    mapping,
    matchedRows,
    matchedRowsKey: null,
    parsedSpreadsheet,
    projectId: `playground-${createCatalogImporterProjectId()}`,
    reviewedIssueActions: [],
    selectedSheetIndex: 0,
  });
}

function canResumePlaygroundImport(
  previous: CatalogImporterDraft,
  next: CatalogImporterDraft,
) {
  const savedRows = previous.parsedSpreadsheet?.sheets[0]?.rows;
  const nextRows = next.parsedSpreadsheet?.sheets[0]?.rows;
  if (!savedRows || savedRows.length !== nextRows?.length) {
    return false;
  }
  const firstAttribute = CATALOG_LISTING_HEADERS.length;
  const firstList = firstAttribute + TEMP_LIST_CULTIVAR_HEADERS.length;
  return (
    previous.parsedSpreadsheet?.source === "playground" &&
    previous.projectId?.startsWith("playground-") &&
    previous.matchedRows?.length === next.matchedRows?.length &&
    previous.matchedRows?.every(
      (row, i) => row.id === next.matchedRows?.[i]?.id,
    ) &&
    savedRows.every((row, index) => {
      const current = nextRows[index];
      // Search and reload can supply different registration details for the same cultivar.
      return (
        current?.length === row.length &&
        row.every(
          (cell, col) =>
            (col >= firstAttribute && col < firstList) || cell === current[col],
        )
      );
    })
  );
}

function refreshBoundImport(
  previous: CatalogImporterDraft,
  next: CatalogImporterDraft,
): CatalogImporterDraft | null {
  if (
    previous.parsedSpreadsheet?.source !== "playground" ||
    !previous.projectId?.startsWith("playground-") ||
    !(
      previous.importOwnerId ||
      previous.importListId ||
      readImportCheckout(previous.projectId)
    ) ||
    !next.matchedRows
  )
    return null;
  const byId = new Map(previous.matchedRows?.map((row) => [row.id, row]));
  const originalIds = new Set(previous.importSource?.rowIds);
  if (!next.matchedRows.some(({ id }) => byId.has(id) || originalIds.has(id)))
    return null;

  const before = previous.parsedSpreadsheet.sheets[0]?.rows;
  const after = next.parsedSpreadsheet?.sheets[0]?.rows;
  const reviewIds = new Set(previous.importReviewRowIds);
  const rows = next.matchedRows.map((row) => {
    const old = byId.get(row.id);
    if (!old) {
      if (originalIds.has(row.id)) reviewIds.add(row.id);
      return row;
    }
    const saved = before?.[old.sourceRow - 1];
    const current = after?.[row.sourceRow - 1];
    if (
      saved &&
      current &&
      CATALOG_LISTING_HEADERS.every((_, i) => saved[i] === current[i])
    )
      return { ...old, sourceRow: row.sourceRow };
    if (previous.importOwnerId || old.duplicateAccepted) reviewIds.add(row.id);
    if (
      old.duplicateAccepted &&
      saved &&
      current &&
      CATALOG_LISTING_HEADERS.every(
        (_, i) => i === mapping.price || saved[i] === current[i],
      )
    ) {
      return {
        ...old,
        sourceRow: row.sourceRow,
        price: row.price,
        sourcePrice: row.sourcePrice,
        priceWarning: row.priceWarning,
      };
    }
    return row;
  });
  // A listing's import key combines the project and stable row IDs. The dashboard checks both against this member's catalog.
  return {
    ...next,
    projectId: previous.projectId,
    importOwnerId: previous.importOwnerId,
    importListId: previous.importListId,
    importPendingRows: previous.importPendingRows,
    importListTitle: previous.importListTitle ?? next.importListTitle,
    importUncheckedRowIds: previous.importUncheckedRowIds,
    importReviewRowIds: reviewIds.size ? [...reviewIds] : undefined,
    matchedRows: assignCatalogImportDuplicateGroups(rows),
  };
}

export const PLAYGROUND_VIEWER_QUERY_KEY = ["playground-viewer-state"] as const;
export const PLAYGROUND_VIEWER_TIMEOUT_MS = 5_000;

export async function fetchPlaygroundViewerState(
  timeoutMs?: number,
): Promise<CatalogImporterViewerState | null> {
  return (await fetchPlaygroundViewer(timeoutMs))?.viewerState ?? null;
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

async function resolvePlaygroundDestination(
  intent: PlaygroundHandoffIntent,
  { projectId, importOwnerId }: CatalogImporterDraft,
  updating: boolean,
) {
  if (!projectId) throw new Error("Could not prepare this import. Try again.");
  const reviewPath = getCatalogImporterMembershipPath(projectId);
  const signInDestination = `/sign-in?returnTo=${encodeURIComponent(reviewPath)}`;
  if (intent === "sign-in" && !updating) return signInDestination;

  const viewer = await fetchPlaygroundViewer(
    PLAYGROUND_VIEWER_TIMEOUT_MS,
    updating,
  ).catch(() => null);
  if (!viewer) throw new Error("Could not check your account. Try again.");
  const { viewerState, account } = viewer;
  if (updating) {
    if (viewerState === "anonymous")
      return {
        recover:
          "/sign-in?returnTo=" + encodeURIComponent(PLAYGROUND_RETURN_PATH),
      };
    if (!account) throw new Error("Could not check your account. Try again.");
    const differentOwner = importOwnerId
      ? account.id !== importOwnerId
      : readImportCheckout(projectId)?.clerkUserId !== account.clerkUserId;
    if (differentOwner) return { recover: reviewPath };
  }
  if (intent === "review" || importOwnerId || viewerState === "pro") {
    return viewerState === "anonymous"
      ? signInDestination
      : withSubscribeSuccessSyncedParam(reviewPath);
  }

  const checkout = getCatalogImporterCheckoutPath(
    projectId,
    PLAYGROUND_RETURN_PATH,
  );
  if (!checkout) throw new Error("Could not prepare checkout. Try again.");
  return checkout;
}

export async function preparePlaygroundHandoff(
  selection: Selection,
  intent: PlaygroundHandoffIntent,
  approvedDraft?: CatalogImporterDraft,
) {
  const existing = approvedDraft ?? (await readCatalogImporterDraft());
  const fresh = createPlaygroundImportDraft(selection);
  const resume = existing && canResumePlaygroundImport(existing, fresh);
  const update =
    existing && !resume ? refreshBoundImport(existing, fresh) : null;
  if (existing && !approvedDraft && !resume) {
    return {
      status: update ? "confirm-update" : "confirm-overwrite",
      draft: existing,
    } as const;
  }
  const draft =
    resume && existing.matchedRows
      ? {
          ...existing,
          matchedRows: assignCatalogImportDuplicateGroups(existing.matchedRows),
        }
      : (update ?? fresh);
  const destination = await resolvePlaygroundDestination(
    intent,
    draft,
    !!update,
  );
  if (typeof destination !== "string") {
    return {
      status: "recover-account",
      destination: destination.recover,
      draft: existing ?? draft,
    } as const;
  }
  const current = getTempListSnapshot();
  if (
    current.writeBlocked ||
    current.storageError ||
    current.listings.length !== selection.rows.length ||
    selection.rows.some(({ listing }, i) => listing !== current.listings[i])
  ) {
    throw new Error(
      "Your Playground catalog changed. Check the saved listings and try again.",
    );
  }

  const saved = await replaceCatalogImporterDraft(draft, existing);
  if (saved === "changed") {
    throw new Error(
      "Your saved import changed. Open the importer to check it, then try again.",
    );
  }
  if (saved !== "saved") {
    throw new Error(
      "This browser could not save your import. Free some space or download a spreadsheet.",
    );
  }
  return { status: "ready", destination, draft } as const;
}
