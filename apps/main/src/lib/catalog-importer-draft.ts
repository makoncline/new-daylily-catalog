import { del, get, set, update } from "idb-keyval";
import {
  CATALOG_IMPORT_DRAFT_STORAGE_KEY,
  CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
} from "@/config/catalog-importer";
import {
  parseCatalogPriceAmount,
  type CatalogColumnMapping,
  type CatalogImportRow,
  type ParsedSpreadsheet,
} from "@/lib/catalog-importer";
import type { PendingImportRow } from "@/lib/catalog-import-existing-listings";

interface ImportSource {
  sheetIndex: number;
  titleColumn: number | null;
  rowIds?: string[];
}

export interface CatalogImporterDraft {
  source?: "playground";
  playgroundListTitle?: string;
  activeReviewRowId: string | null;
  headerRowIndex: number | null;
  initialIssueCount?: number;
  initialReviewCount?: number;
  mapping: CatalogColumnMapping;
  matchedRows: CatalogImportRow[] | null;
  matchedRowsKey: string | null;
  parsedSpreadsheet: ParsedSpreadsheet | null;
  priceGroupingChecked?: true;
  projectId?: string;
  reviewedIssueActions?: CatalogImporterReviewedIssueAction[];
  selectedSheetIndex: number;
  importListTitle?: string;
  importListId?: string;
  importOwnerId?: string;
  importPendingRows?: PendingImportRow[];
  importReviewRowIds?: string[];
  importUncheckedRowIds?: string[];
  importSource?: ImportSource;
  version: 3;
}

export interface CatalogImporterSession {
  source?: "playground";
  activeReviewRowId: string | null;
  headerRowIndex: number | null;
  initialIssueCount: number;
  initialReviewCount: number;
  mapping: CatalogColumnMapping;
  matchedRows: CatalogImportRow[] | null;
  matchedRowsKey: string | null;
  parsedSpreadsheet: ParsedSpreadsheet | null;
  projectId: string;
  reviewedIssueActions: CatalogImporterReviewedIssueAction[];
  selectedSheetIndex: number;
  importListTitle?: string;
  importListId?: string;
  importOwnerId?: string;
  importPendingRows?: PendingImportRow[];
  importReviewRowIds?: string[];
  importUncheckedRowIds?: string[];
  importSource?: ImportSource;
}

export interface CatalogImporterReviewedIssueAction {
  id: number;
  message: string;
  previousRows: CatalogImportRow[];
}

export function serializeCatalogImporterSession(
  session: CatalogImporterSession,
): CatalogImporterDraft {
  return { ...session, priceGroupingChecked: true, version: 3 };
}

export function createCatalogImporterProjectId() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `catalog-import-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

function normalizeManualCatalogSpreadsheet(
  spreadsheet: ParsedSpreadsheet | null,
) {
  if (spreadsheet?.source !== "manual") {
    return spreadsheet;
  }

  let changed = false;
  const sheets = spreadsheet.sheets.map((sheet) => {
    if (sheet.rows[0]?.[4] !== "Daylily Catalog ID") {
      return sheet;
    }

    const rows = sheet.rows.map((row, rowIndex) => {
      if (
        rowIndex === 0 ||
        String(row[4] ?? "").trim() ||
        !String(row[5] ?? "").trim()
      ) {
        return row;
      }

      const nextRow = [...row];
      nextRow[4] = nextRow[5]!;
      nextRow.splice(5, 1);
      changed = true;
      return nextRow;
    });

    return rows === sheet.rows ? sheet : { ...sheet, rows };
  });

  return changed ? { ...spreadsheet, sheets } : spreadsheet;
}

function reviewLegacyPrice(row: CatalogImportRow): CatalogImportRow {
  const { price, sourcePrice } = row;
  if (
    price == null ||
    row.priceWarning != null ||
    typeof sourcePrice !== "string" ||
    !sourcePrice.includes(",") ||
    parseCatalogPriceAmount(sourcePrice) !== null ||
    parseCatalogPriceAmount(sourcePrice.replaceAll(",", "")) !== price
  ) {
    return row;
  }

  return {
    ...row,
    price: null,
    priceWarning: `The draft showed ${price}. Check the amount.`,
  };
}

function reviewLegacyPrices(draft: CatalogImporterDraft) {
  if (draft.priceGroupingChecked || !draft.matchedRows) return draft;

  const actions = draft.reviewedIssueActions ?? [];
  const reviewedSources = new Map(
    actions
      .flatMap((action) => action.previousRows)
      .filter((row) => row.priceWarning)
      .map((row) => [row.id, row.sourcePrice]),
  );
  let initialIssueCount = draft.initialIssueCount;
  const matchedRows = draft.matchedRows.map((row) => {
    if (reviewedSources.get(row.id) === row.sourcePrice) return row;
    const restored = reviewLegacyPrice(row);
    if (
      restored !== row &&
      initialIssueCount !== undefined &&
      row.rowKind === "listing" &&
      row.outputState === "included"
    ) {
      initialIssueCount++;
    }
    return restored;
  });

  return {
    ...draft,
    initialIssueCount,
    matchedRows,
    reviewedIssueActions: actions.map((action) => ({
      ...action,
      previousRows: action.previousRows.map(reviewLegacyPrice),
    })),
  };
}

function normalizeCatalogImporterDraft(saved: CatalogImporterDraft) {
  const draft = reviewLegacyPrices(saved);
  const projectId =
    typeof draft.projectId === "string" && draft.projectId.length > 0
      ? draft.projectId
      : createCatalogImporterProjectId();
  const matchedRows =
    draft.matchedRows?.map((row) => {
      const current = { ...row } as Record<string, unknown>;
      delete current.existingListingDecision;
      delete current.imagePreviewAccepted;
      delete current.imageUrl;
      delete current.imageUrlWarning;
      delete current.sourceImageUrl;
      return current as unknown as CatalogImportRow;
    }) ?? null;

  return {
    ...draft,
    mapping: {
      cultivarReferenceId: draft.mapping.cultivarReferenceId,
      description: draft.mapping.description,
      price: draft.mapping.price,
      privateNote: draft.mapping.privateNote,
      title: draft.mapping.title,
    },
    matchedRows,
    parsedSpreadsheet: normalizeManualCatalogSpreadsheet(
      draft.parsedSpreadsheet,
    ),
    projectId,
    reviewedIssueActions: draft.reviewedIssueActions ?? [],
  };
}

export interface DraftStorage {
  delete: (key: string) => Promise<void>;
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void>;
}

function getStorage(storage?: DraftStorage | null): DraftStorage | null {
  if (storage) {
    return storage;
  }

  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return null;
  }

  return { delete: del, get, set };
}

function isCatalogImporterDraft(value: unknown): value is CatalogImporterDraft {
  if (!value || typeof value !== "object") {
    return false;
  }

  const draft = value as Partial<CatalogImporterDraft>;
  return (
    draft.version === 3 &&
    (draft.playgroundListTitle === undefined ||
      typeof draft.playgroundListTitle === "string") &&
    Number.isInteger(draft.selectedSheetIndex) &&
    (draft.parsedSpreadsheet === null ||
      (typeof draft.parsedSpreadsheet?.fileName === "string" &&
        Array.isArray(draft.parsedSpreadsheet.sheets))) &&
    typeof draft.mapping === "object" &&
    draft.mapping !== null
  );
}

function migrateCatalogImportRow(value: unknown): CatalogImportRow | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const legacy = value as Record<string, unknown>;
  const match = legacy.match as CatalogImportRow["match"];
  const suggestedMatch =
    legacy.suggestedMatch as CatalogImportRow["suggestedMatch"];
  const legacyMatchStatus =
    typeof legacy.matchStatus === "string" ? legacy.matchStatus : null;
  const rowKind =
    legacy.rowKind === "ignored" || legacy.rowKind === "listing"
      ? legacy.rowKind
      : legacy.skipped === true &&
          legacy.removed !== true &&
          legacyMatchStatus !== "unmatched"
        ? "ignored"
        : "listing";
  const outputState =
    legacy.outputState === "removed" || legacy.outputState === "included"
      ? legacy.outputState
      : legacy.removed === true
        ? "removed"
        : "included";
  const linkState =
    legacy.linkState === "linked" ||
    legacy.linkState === "pending" ||
    legacy.linkState === "intentionally-unmatched"
      ? legacy.linkState
      : match
        ? "linked"
        : legacyMatchStatus === "unmatched"
          ? "intentionally-unmatched"
          : "pending";
  const savedProvenance = legacy.linkProvenance;
  const linkProvenance =
    savedProvenance === "automatic-name" ||
    savedProvenance === "exact-name" ||
    savedProvenance === "saved-id" ||
    savedProvenance === "user-confirmed"
      ? savedProvenance
      : linkState !== "linked"
        ? null
        : typeof legacy.sourceCultivarReferenceId === "string" &&
            legacy.sourceCultivarReferenceId.length > 0 &&
            match?.cultivarReferenceId === legacy.sourceCultivarReferenceId
          ? "saved-id"
          : legacyMatchStatus === "exact"
            ? "exact-name"
            : match?.cultivarReferenceId ===
                  suggestedMatch?.cultivarReferenceId &&
                (match?.confidence ?? 0) > 90
              ? "automatic-name"
              : "user-confirmed";
  const current = { ...legacy };
  delete current.matchStatus;
  delete current.removed;
  delete current.skipped;
  delete current.existingListingDecision;
  delete current.imagePreviewAccepted;
  delete current.imageUrl;
  delete current.imageUrlWarning;
  delete current.sourceImageUrl;

  return {
    ...current,
    linkProvenance,
    linkState,
    match,
    outputState,
    rowKind,
    suggestedMatch,
  } as CatalogImportRow;
}

function migrateDraft(value: unknown): CatalogImporterDraft | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const draft = value as Record<string, unknown>;
  const mapping = draft.mapping as Partial<CatalogColumnMapping> | undefined;
  const parsedSpreadsheet = draft.parsedSpreadsheet as
    | ParsedSpreadsheet
    | null
    | undefined;

  if (
    (draft.version !== 1 && draft.version !== 2) ||
    !Number.isInteger(draft.selectedSheetIndex) ||
    !mapping ||
    (parsedSpreadsheet !== null &&
      (typeof parsedSpreadsheet?.fileName !== "string" ||
        !Array.isArray(parsedSpreadsheet.sheets)))
  ) {
    return null;
  }

  const matchedRows = Array.isArray(draft.matchedRows)
    ? draft.matchedRows
        .map(migrateCatalogImportRow)
        .filter((row): row is CatalogImportRow => row !== null)
    : null;

  return {
    activeReviewRowId:
      typeof draft.activeReviewRowId === "string"
        ? draft.activeReviewRowId
        : null,
    headerRowIndex:
      typeof draft.headerRowIndex === "number" ? draft.headerRowIndex : null,
    mapping: {
      cultivarReferenceId:
        draft.version === 2 && typeof mapping.cultivarReferenceId === "number"
          ? mapping.cultivarReferenceId
          : null,
      description:
        typeof mapping.description === "number" ? mapping.description : null,
      price: typeof mapping.price === "number" ? mapping.price : null,
      privateNote:
        typeof mapping.privateNote === "number" ? mapping.privateNote : null,
      title: typeof mapping.title === "number" ? mapping.title : null,
    },
    matchedRows,
    matchedRowsKey:
      typeof draft.matchedRowsKey === "string" ? draft.matchedRowsKey : null,
    parsedSpreadsheet: parsedSpreadsheet ?? null,
    selectedSheetIndex: draft.selectedSheetIndex as number,
    version: 3,
  };
}

export async function migrateLegacyCatalogImporterDraft(storage: DraftStorage) {
  try {
    const rawValue = window.localStorage.getItem(
      CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
    );
    if (!rawValue) {
      return null;
    }

    const draft = migrateDraft(JSON.parse(rawValue) as unknown);
    if (!draft) {
      window.localStorage.removeItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY);
      return null;
    }

    const normalized = normalizeCatalogImporterDraft(draft);
    await storage.set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, normalized);
    window.localStorage.removeItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY);
    return normalized;
  } catch {
    return null;
  }
}

export function getVerifiedImportProgress(
  pending: PendingImportRow[] | undefined,
  saved: ReadonlySet<string>,
  listId?: string,
) {
  if (!pending?.length || !saved.size) return null;
  const remaining = pending.filter(({ rowId }) => !saved.has(rowId));
  if (remaining.length === pending.length) return null;
  return { importPendingRows: remaining, importListId: listId };
}

export async function readCatalogImporterDraft(
  storage?: DraftStorage | null,
): Promise<CatalogImporterDraft | null> {
  const selectedStorage = getStorage(storage);
  if (!selectedStorage) {
    return null;
  }

  try {
    const saved = await selectedStorage.get(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
    const draft = isCatalogImporterDraft(saved) ? saved : migrateDraft(saved);
    if (!draft) {
      return storage
        ? null
        : await migrateLegacyCatalogImporterDraft(selectedStorage);
    }

    const normalized = normalizeCatalogImporterDraft(draft);
    if (draft !== saved || draft.projectId !== normalized.projectId) {
      await writeCatalogImporterDraft(normalized, selectedStorage);
    }
    return normalized;
  } catch {
    return null;
  }
}

export async function writeCatalogImporterDraft(
  draft: CatalogImporterDraft,
  storage?: DraftStorage | null,
): Promise<"saved" | "unavailable"> {
  const selectedStorage = getStorage(storage);
  if (!selectedStorage) {
    return "unavailable";
  }

  try {
    await selectedStorage.set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, draft);
    return "saved";
  } catch {
    return "unavailable";
  }
}

function playgroundReviewKey(projectId: string) {
  return `playground-review:${projectId}`;
}

export async function deletePlaygroundReview(projectId: string) {
  return del(playgroundReviewKey(projectId));
}

export async function readPlaygroundReview(projectId: string) {
  const saved = await get<unknown>(playgroundReviewKey(projectId));
  if (saved === undefined) return null;
  if (
    !isCatalogImporterDraft(saved) ||
    saved.source !== "playground" ||
    saved.projectId !== projectId
  ) {
    throw new Error("Could not read your saved review.");
  }
  return normalizeCatalogImporterDraft(saved);
}

export async function replaceCatalogImporterDraft(
  draft: CatalogImporterDraft | undefined,
  expectedDraft: CatalogImporterDraft | null,
): Promise<"saved" | "changed" | "unavailable"> {
  if (!getStorage()) return "unavailable";
  const active = draft ?? expectedDraft;
  const spreadsheet = active?.source !== "playground";
  const key = spreadsheet
    ? CATALOG_IMPORT_DRAFT_STORAGE_KEY
    : playgroundReviewKey(active.projectId!);
  const changed = new Error("The saved import changed.");
  try {
    await update<unknown>(key, (current) => {
      if (current === undefined) {
        if (
          expectedDraft !== null ||
          (spreadsheet &&
            window.localStorage.getItem(
              CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
            ))
        ) {
          throw changed;
        }
      } else if (
        !expectedDraft ||
        !isCatalogImporterDraft(current) ||
        current.projectId !== expectedDraft.projectId ||
        JSON.stringify(normalizeCatalogImporterDraft(current)) !==
          JSON.stringify(normalizeCatalogImporterDraft(expectedDraft))
      ) {
        throw changed;
      }
      return draft;
    });
    if (spreadsheet && !draft) {
      window.localStorage.removeItem(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
      window.localStorage.removeItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY);
    }
    return "saved";
  } catch (error) {
    return error === changed ? "changed" : "unavailable";
  }
}

export async function clearCatalogImporterDraft(
  storage?: DraftStorage | null,
): Promise<boolean> {
  const selectedStorage = getStorage(storage);
  if (!selectedStorage) {
    return false;
  }

  try {
    await selectedStorage.delete(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
    if (!storage && typeof window !== "undefined") {
      window.localStorage.removeItem(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
      window.localStorage.removeItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY);
    }
    return true;
  } catch {
    return false;
  }
}
