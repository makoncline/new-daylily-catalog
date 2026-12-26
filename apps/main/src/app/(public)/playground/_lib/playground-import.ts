import {
  applyAutomaticCultivarMatches,
  createCatalogImportRows,
  getCatalogImportDuplicateGroupKey,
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
  CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH,
  catalogImporterViewerResponseSchema,
  getCatalogImporterCheckoutPath,
  PLAYGROUND_RETURN_PATH,
  type CatalogImporterViewerState,
} from "@/lib/catalog-importer-membership";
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
  const identities = new Set<string>();
  const lists: string[][] = [];
  let duplicates = 0;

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
    const identity = getCatalogImportDuplicateGroupKey({
      title: listing.name,
      match,
    });
    if (identity) {
      if (identities.has(identity)) duplicates++;
      identities.add(identity);
    }
    lists.push(normalizeCatalogListNames(listing.lists ?? []));
    valid.push(row);
  }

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
    duplicates,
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

export const PLAYGROUND_VIEWER_QUERY_KEY = ["playground-viewer-state"] as const;
export const PLAYGROUND_VIEWER_TIMEOUT_MS = 5_000;

export async function fetchPlaygroundViewerState(
  timeoutMs?: number,
): Promise<CatalogImporterViewerState | null> {
  const signal =
    timeoutMs !== undefined && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  const response = await fetch("/api/catalog-importer/viewer-state", {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) return null;
  return (
    catalogImporterViewerResponseSchema.safeParse(await response.json()).data
      ?.viewerState ?? null
  );
}

async function resolvePlaygroundDestination(
  intent: PlaygroundHandoffIntent,
  projectId?: string,
) {
  const signInDestination = `/sign-in?returnTo=${encodeURIComponent(CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH)}`;
  if (intent === "sign-in") {
    return signInDestination;
  }

  let viewerState: CatalogImporterViewerState | null;
  try {
    viewerState = await fetchPlaygroundViewerState(
      PLAYGROUND_VIEWER_TIMEOUT_MS,
    );
  } catch {
    viewerState = null;
  }
  if (!viewerState) throw new Error("Could not check your account. Try again.");

  if (intent === "review") {
    return viewerState === "anonymous"
      ? signInDestination
      : withSubscribeSuccessSyncedParam(
          CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH,
        );
  }

  if (viewerState === "pro") {
    return withSubscribeSuccessSyncedParam(
      CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH,
    );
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
  if (existing && !approvedDraft && !resume) {
    return { status: "confirm-overwrite", draft: existing } as const;
  }
  const draft = resume ? existing : fresh;
  const destination = await resolvePlaygroundDestination(
    intent,
    draft.projectId,
  );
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
