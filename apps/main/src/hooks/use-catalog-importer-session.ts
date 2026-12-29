"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import {
  assignCatalogImportDuplicateGroups,
  cellToText,
  columnIndexToLabel,
  getCatalogImportMappedColumnLabel,
  getCatalogImportOrderedColumnIndexes,
  getCatalogImportState,
} from "@/lib/catalog-importer";
import type {
  CatalogColumnMapping,
  CatalogImportRow,
} from "@/lib/catalog-importer";
import {
  createCatalogImporterProjectId,
  serializeCatalogImporterSession,
  replaceCatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import type {
  CatalogImporterDraft,
  CatalogImporterSession,
} from "@/lib/catalog-importer-draft";

const changedMessage =
  "Another tab changed the saved import. Copy any unsaved edits before you reload.";

export const EMPTY_CATALOG_IMPORT_MAPPING: CatalogColumnMapping = {
  cultivarReferenceId: null,
  description: null,
  price: null,
  privateNote: null,
  title: null,
};

function getImportSource(draft: CatalogImporterDraft | null) {
  if (draft?.importSource) return draft.importSource;
  if (!draft?.matchedRows || draft.source === "playground") return undefined;

  const source = draft.parsedSpreadsheet?.source;
  const rowIds: string[] | undefined =
    source === "manual" || source === "playground" ? [] : undefined;
  if (rowIds) {
    for (const row of draft.matchedRows) rowIds[row.sourceRow - 1] = row.id;
  }
  return {
    sheetIndex: draft.selectedSheetIndex,
    titleColumn: draft.mapping.title,
    rowIds,
  };
}

export interface PlaygroundReviewState {
  saved: CatalogImporterDraft | null;
  isCurrent: () => boolean;
  forStorage?: (active: CatalogImporterDraft) => CatalogImporterDraft;
}

export function useCatalogImporterSession(
  initialDraft: CatalogImporterDraft | null = null,
  review?: PlaygroundReviewState,
) {
  const initialReviewedIssueActions = initialDraft?.reviewedIssueActions ?? [];
  const [session, setSession] = useState<CatalogImporterSession>(() => {
    const matchedRows = initialDraft?.matchedRows
      ? assignCatalogImportDuplicateGroups(initialDraft.matchedRows)
      : null;
    const restoredImportState = getCatalogImportState(matchedRows ?? []);
    return {
      source: initialDraft?.source,
      activeReviewRowId: initialDraft?.activeReviewRowId ?? null,
      headerRowIndex: initialDraft?.headerRowIndex ?? null,
      initialIssueCount:
        initialDraft?.initialIssueCount ??
        restoredImportState.counts.issueCount +
          restoredImportState.counts.warningCount,
      initialReviewCount:
        initialDraft?.initialReviewCount ??
        restoredImportState.counts.reviewQueueCount,
      mapping: initialDraft?.mapping ?? EMPTY_CATALOG_IMPORT_MAPPING,
      matchedRows,
      matchedRowsKey: initialDraft?.matchedRowsKey ?? null,
      parsedSpreadsheet: initialDraft?.parsedSpreadsheet ?? null,
      projectId: initialDraft?.projectId ?? createCatalogImporterProjectId(),
      reviewedIssueActions: initialReviewedIssueActions,
      selectedSheetIndex: initialDraft?.selectedSheetIndex ?? 0,
      importListTitle: initialDraft?.importListTitle ?? "",
      importListId: initialDraft?.importListId,
      importOwnerId: initialDraft?.importOwnerId,
      importPendingRows: initialDraft?.importPendingRows,
      importReviewRowIds: initialDraft?.importReviewRowIds,
      importUncheckedRowIds: initialDraft?.importUncheckedRowIds,
      importSource: getImportSource(initialDraft),
    };
  });
  const sessionRef = useRef(session);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const savedDraft = useRef(review ? review.saved : initialDraft);
  const draftWriteChain = useRef(Promise.resolve());
  const commitSession = useCallback(
    (updates: Partial<CatalogImporterSession> = {}) => {
      const previous = sessionRef.current;
      const nextSession = { ...previous, ...updates };
      sessionRef.current = nextSession;
      const hasContent =
        nextSession.parsedSpreadsheet ??
        (nextSession.source === "playground" && nextSession.matchedRows);
      if (hasContent) setSession(nextSession);
      const draft = hasContent
        ? serializeCatalogImporterSession(nextSession)
        : undefined;
      const write = draftWriteChain.current.then(async () => {
        if (review && !review.isCurrent()) {
          setStorageWarning(
            "Your Playground catalog changed. Open Playground to review your latest listings.",
          );
          return false;
        }
        const toSave =
          draft && review?.forStorage ? review.forStorage(draft) : draft;
        const result = await replaceCatalogImporterDraft(
          toSave,
          savedDraft.current,
        );
        if (!draft && sessionRef.current === nextSession) {
          if (result === "saved") setSession(nextSession);
          else sessionRef.current = previous;
        }
        if (result === "saved") savedDraft.current = toSave ?? null;
        setStorageWarning(
          result === "changed"
            ? changedMessage
            : result === "unavailable"
              ? "Browser progress could not be saved on this device."
              : null,
        );
        return result === "saved" && (!review || review.isCurrent());
      });
      draftWriteChain.current = write.then(() => undefined);
      return write;
    },
    [review],
  );

  const issueActionSequence = useRef(
    initialReviewedIssueActions.reduce(
      (highestId, action) => Math.max(highestId, action.id),
      0,
    ),
  );
  const createReviewedIssueActions = (
    message: string,
    previousRows: CatalogImportRow[],
    affectedRowIds: Iterable<string>,
  ) => {
    const { reviewedIssueActions } = sessionRef.current;
    const affectedIds = new Set(affectedRowIds);
    const affectedRows = previousRows.filter((row) => affectedIds.has(row.id));
    if (!affectedRows.length) return reviewedIssueActions;

    return [
      ...reviewedIssueActions.filter((action) =>
        action.previousRows.every((row) => !affectedIds.has(row.id)),
      ),
      {
        id: ++issueActionSequence.current,
        message,
        previousRows: affectedRows,
      },
    ];
  };

  const prepareKeptDuplicates = (rowIds: string[]) => {
    const { matchedRows } = sessionRef.current;
    const retainedIds = new Set(rowIds);
    if (!retainedIds.size || !matchedRows) return;

    return {
      matchedRows: matchedRows.map((row) =>
        retainedIds.has(row.id)
          ? { ...row, duplicateAccepted: true, duplicateOfSourceRow: null }
          : row,
      ),
      reviewedIssueActions: createReviewedIssueActions(
        `Kept ${retainedIds.size.toLocaleString()} listings.`,
        matchedRows,
        retainedIds,
      ),
    };
  };

  const resetSession = useCallback(() => {
    const nextProjectId = createCatalogImporterProjectId();
    return commitSession({
      activeReviewRowId: null,
      headerRowIndex: null,
      initialIssueCount: 0,
      initialReviewCount: 0,
      mapping: EMPTY_CATALOG_IMPORT_MAPPING,
      matchedRows: null,
      matchedRowsKey: null,
      parsedSpreadsheet: null,
      projectId: nextProjectId,
      reviewedIssueActions: [],
      selectedSheetIndex: 0,
      importListTitle: "",
      importListId: undefined,
      importOwnerId: undefined,
      importPendingRows: undefined,
      importReviewRowIds: undefined,
      importUncheckedRowIds: undefined,
      importSource: undefined,
    });
  }, [commitSession]);
  const flushDraft = useCallback(() => draftWriteChain.current, []);
  const { headerRowIndex, mapping, parsedSpreadsheet, selectedSheetIndex } =
    session;
  const selectedSheet = parsedSpreadsheet?.sheets[selectedSheetIndex] ?? null;
  const populatedSourceColumnIndexes = useMemo(() => {
    const indexes = new Set<number>();

    for (const row of selectedSheet?.rows ?? []) {
      for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
        if (cellToText(row[columnIndex])) {
          indexes.add(columnIndex);
        }
      }
    }

    return [...indexes].sort((left, right) => left - right);
  }, [selectedSheet]);
  const orderedSourceColumnIndexes = useMemo(
    () =>
      getCatalogImportOrderedColumnIndexes(
        mapping,
        populatedSourceColumnIndexes,
      ),
    [mapping, populatedSourceColumnIndexes],
  );
  const getSourceCellsForRow = useCallback(
    (row: CatalogImportRow) => {
      if (!selectedSheet) {
        return [];
      }

      const sourceRow = selectedSheet.rows[row.sourceRow - 1] ?? [];
      const headerRow =
        headerRowIndex === null ? null : selectedSheet.rows[headerRowIndex];

      return orderedSourceColumnIndexes.map((columnIndex) => {
        const column = columnIndexToLabel(columnIndex);
        const mappedLabel = getCatalogImportMappedColumnLabel(
          mapping,
          columnIndex,
        );

        return {
          column,
          mapped: mappedLabel !== null,
          label:
            mappedLabel ??
            ((headerRow ? cellToText(headerRow[columnIndex]) : "") ||
              `Column ${column}`),
          value: cellToText(sourceRow[columnIndex]),
        };
      });
    },
    [headerRowIndex, mapping, orderedSourceColumnIndexes, selectedSheet],
  );
  return {
    session,
    sessionRef,
    commitSession,
    createReviewedIssueActions,
    prepareKeptDuplicates,
    resetSession,
    flushDraft,
    storageWarning,
    selectedSheet,
    getSourceCellsForRow,
  };
}
