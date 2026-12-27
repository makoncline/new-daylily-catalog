import {
  normalizeCultivarName,
  toCultivarRouteSegment,
} from "@/lib/utils/cultivar-utils";

export type SpreadsheetCell = string | number | boolean | Date | null;

export interface SpreadsheetSheet {
  name: string;
  rows: SpreadsheetCell[][];
}

export interface ParsedSpreadsheet {
  fileName: string;
  source?: "manual" | "playground" | "sample" | "upload";
  sheets: SpreadsheetSheet[];
}

export interface SourceColumn {
  index: number;
  label: string;
  preview: string;
}

export interface CatalogColumnMapping {
  cultivarReferenceId: number | null;
  description: number | null;
  price: number | null;
  privateNote: number | null;
  title: number | null;
}

export interface CultivarMatchCandidate {
  awardNames?: string | null;
  bloomHabit?: string | null;
  bloomSizeIn: number | null;
  bloomSeason: string | null;
  branches?: number | null;
  budCount?: number | null;
  color: string | null;
  confidence: number;
  cultivarReferenceId: string;
  displayName: string;
  foliageType?: string | null;
  flowerShow?: string | null;
  form: string | null;
  fragrance?: string | null;
  hybridizer: string | null;
  imageAsset: {
    blurUrl: string | null;
    displayUrl: string | null;
    id: string;
    originalUrl: string | null;
    status: string | null;
    thumbUrl: string | null;
  } | null;
  imageUrl: string | null;
  listingCount: number;
  normalizedName: string;
  parentage?: string | null;
  ploidy: string | null;
  rebloom: boolean | null;
  scapeHeightIn: number | null;
  sculptedTypes?: string | null;
  year: number | null;
}

export interface CultivarNameMatchResult {
  candidates: CultivarMatchCandidate[];
  exactMatch: CultivarMatchCandidate | null;
  inputCultivarReferenceId?: string | null;
  inputName: string;
  invalidCultivarReferenceId?: string | null;
  normalizedInput: string | null;
}

export function getAutomaticCultivarMatch(
  result: CultivarNameMatchResult,
): CultivarMatchCandidate | null {
  const confidentCandidates = result.candidates.filter(
    (candidate) => candidate.confidence > 90,
  );

  return confidentCandidates.length === 1 ? confidentCandidates[0]! : null;
}

export function applyAutomaticCultivarMatches({
  automaticMatches,
  cultivarReferenceMatches = new Map(),
  invalidCultivarReferenceIds = new Set(),
  rows,
  suggestedMatches,
}: {
  automaticMatches: ReadonlyMap<string, CultivarMatchCandidate>;
  cultivarReferenceMatches?: ReadonlyMap<string, CultivarMatchCandidate>;
  invalidCultivarReferenceIds?: ReadonlySet<string>;
  rows: CatalogImportRow[];
  suggestedMatches?: ReadonlyMap<string, CultivarMatchCandidate>;
}) {
  const nextRows: CatalogImportRow[] = [];

  for (const row of rows) {
    if (
      row.rowKind === "ignored" ||
      row.outputState === "removed" ||
      row.linkState === "intentionally-unmatched"
    ) {
      nextRows.push(row);
      continue;
    }

    const cultivarReferenceMatch = row.sourceCultivarReferenceId
      ? cultivarReferenceMatches.get(row.sourceCultivarReferenceId)
      : null;
    if (cultivarReferenceMatch) {
      nextRows.push({
        ...row,
        cultivarReferenceIdWarning: null,
        linkProvenance: "saved-id",
        linkState: "linked",
        match: cultivarReferenceMatch,
        suggestedMatch: cultivarReferenceMatch,
      });
      continue;
    }
    if (
      row.sourceCultivarReferenceId &&
      invalidCultivarReferenceIds.has(row.sourceCultivarReferenceId)
    ) {
      nextRows.push({
        ...row,
        cultivarReferenceIdWarning: row.sourceCultivarReferenceId,
        linkProvenance: null,
        linkState: "pending",
        match: null,
        suggestedMatch: null,
      });
      continue;
    }

    const normalizedTitle = normalizeCultivarName(row.title) ?? "";
    const automaticMatch = automaticMatches.get(normalizedTitle);
    const suggestedMatch =
      suggestedMatches?.get(normalizedTitle) ?? automaticMatch ?? null;
    if (automaticMatch) {
      nextRows.push({
        ...row,
        linkProvenance:
          automaticMatch.confidence === 100 ? "exact-name" : "automatic-name",
        linkState: "linked",
        match: automaticMatch,
        suggestedMatch,
      });
    } else {
      nextRows.push({
        ...row,
        linkProvenance: null,
        linkState: "pending",
        suggestedMatch,
      });
    }
  }

  return assignCatalogImportDuplicateGroups(nextRows);
}

export type CatalogImportRowKind = "ignored" | "listing";
export type CatalogImportOutputState = "included" | "removed";
export type CatalogImportLinkState =
  | "intentionally-unmatched"
  | "linked"
  | "pending";
export type CatalogImportLinkProvenance =
  | "automatic-name"
  | "exact-name"
  | "saved-id"
  | "user-confirmed";

export interface CatalogImportRow {
  cultivarReferenceIdWarning: string | null;
  description: string;
  duplicateAccepted: boolean;
  duplicateOfSourceRow: number | null;
  id: string;
  identityReviewed?: boolean;
  preserveTitle?: boolean;
  linkProvenance: CatalogImportLinkProvenance | null;
  linkState: CatalogImportLinkState;
  match: CultivarMatchCandidate | null;
  outputState: CatalogImportOutputState;
  price: number | null;
  priceWarning: string | null;
  privateNote: string;
  rowKind: CatalogImportRowKind;
  sourceCultivarReferenceId: string;
  sourcePrice: string;
  sourceRow: number;
  sourceTitle: string;
  suggestedMatch: CultivarMatchCandidate | null;
  title: string;
}

export type CatalogImportRowDisposition =
  | "excluded"
  | "review"
  | "issue"
  | "ready";

export interface CatalogImportPreparedListing {
  cultivarReferenceId: string | null;
  description: string | null;
  price: number | null;
  privateNote: string | null;
  title: string;
}

export function appendCatalogImportOriginalPriceNote(
  privateNote: string,
  sourcePrice: string,
) {
  if (!sourcePrice) {
    return privateNote;
  }

  const note = `Original price: ${sourcePrice}`;
  return privateNote.split("\n").includes(note)
    ? privateNote
    : [privateNote, note].filter(Boolean).join("\n");
}

export function hasCatalogImportBlockingIssue(row: CatalogImportRow) {
  return (
    row.cultivarReferenceIdWarning !== null ||
    (row.duplicateOfSourceRow !== null && !row.duplicateAccepted) ||
    row.priceWarning !== null
  );
}

export function getCatalogImportRowDisposition(
  row: CatalogImportRow,
): CatalogImportRowDisposition {
  if (row.rowKind !== "listing" || row.outputState === "removed") {
    return "excluded";
  }
  if (row.linkState === "pending" && row.cultivarReferenceIdWarning === null) {
    return "review";
  }
  if (hasCatalogImportBlockingIssue(row)) {
    return "issue";
  }

  return "ready";
}

type CatalogImportIdentity = Pick<
  CatalogImportPreparedListing,
  "cultivarReferenceId" | "title"
>;

function getCatalogImportIdentity(
  row: CatalogImportRow,
): CatalogImportIdentity {
  return {
    cultivarReferenceId:
      row.cultivarReferenceIdWarning === null
        ? (row.match?.cultivarReferenceId ?? null)
        : null,
    title: row.preserveTitle
      ? row.title
      : (row.match?.displayName ?? row.title),
  };
}

export function prepareCatalogImportListing(
  row: CatalogImportRow,
): CatalogImportPreparedListing {
  return {
    ...getCatalogImportIdentity(row),
    description: row.description.trim() || null,
    price: row.priceWarning === null ? row.price : null,
    privateNote:
      (row.priceWarning
        ? appendCatalogImportOriginalPriceNote(row.privateNote, row.sourcePrice)
        : row.privateNote
      ).trim() || null,
  };
}

export interface CatalogImportDownloadSummary {
  appliedCorrectionCount: number;
  fileType: "csv" | "xlsx";
  intentionallyUnmatchedCount: number;
  linkedIdentityCount: number;
  removedRowCount: number;
  retainedSourceRowCount: number;
  retainedWorksheetCount: number;
  unresolvedCultivarCount: number;
  unresolvedValueCount: number;
  unresolvedWarningCount: number;
}

export function getCatalogImportGroupStarts(
  listings: (CatalogImportIdentity | null)[],
) {
  const starts = listings.map((_, index) => index);
  const byCultivar = new Map<string, number>();
  const unlinkedByName = new Map<string, number>();
  const names = listings.map((listing, index) => {
    const name = normalizeCultivarName(listing?.title);
    if (name && !listing?.cultivarReferenceId) unlinkedByName.set(name, index);
    return name;
  });

  function first(index: number) {
    while (starts[index] !== index) {
      const parent = starts[index]!;
      starts[index] = starts[parent]!;
      index = parent;
    }
    return index;
  }

  function join(index: number, other: number | undefined) {
    if (other === undefined) return;
    const a = first(index);
    const b = first(other);
    starts[Math.max(a, b)] = Math.min(a, b);
  }

  // An unlinked title can match multiple cultivars, each with its own sale names.
  listings.forEach((listing, index) => {
    const id = listing?.cultivarReferenceId;
    if (id) {
      join(index, byCultivar.get(id));
      byCultivar.set(id, index);
    }
    const name = names[index];
    if (name) join(index, unlinkedByName.get(name));
  });
  return starts.map(first);
}

export function assignCatalogImportDuplicateGroups(rows: CatalogImportRow[]) {
  const starts = getCatalogImportGroupStarts(
    rows.map((row) =>
      row.rowKind === "ignored" || row.outputState === "removed"
        ? null
        : getCatalogImportIdentity(row),
    ),
  );
  return starts.map((first, index) => {
    const row = rows[index]!;
    const firstRow = rows[first]!;
    const duplicateOfSourceRow =
      first !== index && !(firstRow.duplicateAccepted && row.duplicateAccepted)
        ? firstRow.sourceRow
        : null;

    return row.duplicateOfSourceRow === duplicateOfSourceRow
      ? row
      : { ...row, duplicateOfSourceRow };
  });
}

export function getCatalogImportTelemetryCounts(rows: CatalogImportRow[]) {
  const state = getCatalogImportState(rows);

  return {
    issue_count: state.counts.issueCount,
    matched_count: state.counts.linkedListingCount,
    ready_count: rows.filter(
      (row) => getCatalogImportRowDisposition(row) === "ready",
    ).length,
    review_count: state.counts.pendingCultivarDecisionCount,
    row_count: state.counts.includedListingCount,
    warning_count: state.counts.warningCount,
  };
}

export function getCatalogImportState(
  rows: CatalogImportRow[],
  sourceRowCount = rows.length,
) {
  const detectedRows = rows.filter((row) => row.rowKind === "listing");
  const includedRows = detectedRows.filter(
    (row) => getCatalogImportRowDisposition(row) !== "excluded",
  );
  const linkedRows = includedRows.filter(
    (row) => row.linkState === "linked" && row.match !== null,
  );
  const reviewRows = includedRows
    .filter((row) => getCatalogImportRowDisposition(row) === "review")
    .sort(
      (left, right) =>
        (right.suggestedMatch?.confidence ?? -1) -
          (left.suggestedMatch?.confidence ?? -1) ||
        left.sourceRow - right.sourceRow,
    );
  const intentionallyUnmatchedRows = includedRows.filter(
    (row) => row.linkState === "intentionally-unmatched",
  );
  const savedIdIssueRows = includedRows.filter(
    (row) => row.cultivarReferenceIdWarning !== null,
  );
  const requiredDataDecisionRows = includedRows.filter(
    (row) => row.priceWarning !== null,
  );
  const warningRows = includedRows.filter(
    (row) => row.duplicateOfSourceRow !== null,
  );
  const duplicateGroupCount = new Set(
    includedRows
      .filter((row) => row.duplicateOfSourceRow !== null)
      .map((row) => row.duplicateOfSourceRow),
  ).size;
  const priceIssueCount = includedRows.filter(
    (row) => row.priceWarning !== null,
  ).length;
  const savedIdIssueCount = savedIdIssueRows.length;
  const uniqueMatches = [
    ...new Map(
      linkedRows.map((row) => [row.match!.cultivarReferenceId, row.match!]),
    ).values(),
  ];
  const registrationYears = uniqueMatches.flatMap((match) =>
    match.year === null ? [] : [match.year],
  );
  const searchableAttributeGetters = [
    (match: CultivarMatchCandidate) => match.awardNames,
    (match: CultivarMatchCandidate) => match.bloomHabit,
    (match: CultivarMatchCandidate) => match.bloomSizeIn,
    (match: CultivarMatchCandidate) => match.bloomSeason,
    (match: CultivarMatchCandidate) => match.branches,
    (match: CultivarMatchCandidate) => match.budCount,
    (match: CultivarMatchCandidate) => match.color,
    (match: CultivarMatchCandidate) => match.foliageType,
    (match: CultivarMatchCandidate) => match.flowerShow,
    (match: CultivarMatchCandidate) => match.form,
    (match: CultivarMatchCandidate) => match.fragrance,
    (match: CultivarMatchCandidate) => match.hybridizer,
    (match: CultivarMatchCandidate) => match.parentage,
    (match: CultivarMatchCandidate) => match.ploidy,
    (match: CultivarMatchCandidate) => match.rebloom,
    (match: CultivarMatchCandidate) => match.scapeHeightIn,
    (match: CultivarMatchCandidate) => match.sculptedTypes,
    (match: CultivarMatchCandidate) => match.year,
  ];
  const hasValue = (value: unknown) =>
    value !== null && value !== undefined && value !== "";
  const searchableAttributeCount = searchableAttributeGetters.filter(
    (getValue) => uniqueMatches.some((match) => hasValue(getValue(match))),
  ).length;
  const referencePhotoListingCount = linkedRows.filter((row) =>
    [
      row.match?.imageAsset?.thumbUrl,
      row.match?.imageAsset?.displayUrl,
      row.match?.imageAsset?.originalUrl,
      row.match?.imageUrl,
    ].some(hasValue),
  ).length;

  return {
    counts: {
      detectedListingCount: detectedRows.length,
      duplicateGroupCount,
      includedListingCount: includedRows.length,
      intentionallyUnmatchedCount: intentionallyUnmatchedRows.length,
      issueCount: requiredDataDecisionRows.length + savedIdIssueCount,
      linkedListingCount: linkedRows.length,
      pendingCultivarDecisionCount: reviewRows.length + savedIdIssueCount,
      priceIssueCount,
      requiredDataDecisionCount: requiredDataDecisionRows.length,
      reviewQueueCount: reviewRows.length,
      savedIdIssueCount,
      sourceRowCount,
      uniqueCultivarCount: uniqueMatches.length,
      warningCount: duplicateGroupCount,
    },
    detectedRows,
    enrichment: {
      awardWinningCultivarCount: uniqueMatches.filter((match) =>
        hasValue(match.awardNames),
      ).length,
      hybridizerCount: new Set(
        uniqueMatches.flatMap((match) =>
          match.hybridizer ? [match.hybridizer] : [],
        ),
      ).size,
      referencePhotoListingCount,
      registrationYearMax:
        registrationYears.length > 0 ? Math.max(...registrationYears) : null,
      registrationYearMin:
        registrationYears.length > 0 ? Math.min(...registrationYears) : null,
      searchableAttributeCount,
    },
    includedRows,
    intentionallyUnmatchedRows,
    linkedRows,
    requiredDataDecisionRows,
    reviewRows,
    savedIdIssueRows,
    sourceRows: rows,
    warningRows,
  };
}

const NOTE_HEADERS = [
  /^private notes?$/i,
  /^private[_-]?notes?$/i,
  /^notes?$/i,
  /^private[ _-]?comments?$/i,
] as const;
const PRICE_LIKE =
  /^(?:\p{Sc}\s*|[a-z]{3}\s+)?[+-]?\d[\d.,]*(?:\s*\p{Sc}|\s+[a-z]{3})?$/iu;
const HEADER_SCAN_LIMIT = 12;
const HEADER_PATTERNS = {
  cultivarReferenceId: [
    /^daylily catalog id$/,
    /^cultivar reference id$/,
    /^cultivarreferenceid$/,
    /^daylily catalog cultivar id$/,
  ],
  description: [
    /^description$/,
    /^desc$/,
    /^details?$/,
    /^color(?: description)?$/,
  ],
  lists: [/^lists?$/],
  price: [/^price$/, /^cost$/, /^amount$/, /^\$$/],
  privateNote: [
    ...NOTE_HEADERS,
    /^location$/,
    /^garden$/,
    /^from$/,
    /^source$/,
    /^inventory$/,
    /^pedigree$/,
  ],
  title: [
    /^cultivar name$/,
    /^cultivar$/,
    /^variety$/,
    /^name$/,
    /^title$/,
    /^daylily name$/,
    /^daylily$/,
  ],
} as const;

const TRAILING_QUANTITY_PATTERN =
  /^(.*\S)\s+-\s+(\d+(?:\s*(?:[+&,/]|-|to)\s*\d+)*\s*\+?)$/i;
const SECTION_HEADING_PATTERN = /^(?:19|20)\d{2}$/;
const URL_PATTERN = /^https?:\/\//i;
const CATALOG_IMPORT_TEMPLATE_HEADERS = [
  "name",
  "price",
  "description",
  "private note",
] as const;
const CATALOG_MAPPED_OUTPUT_HEADERS = {
  description: "Description",
  price: "Price",
  privateNote: "Private Note",
  title: "Name",
} as const;
const CATALOG_ENRICHMENT_HEADERS = {
  cultivarReferenceId: "Daylily Catalog ID",
  registeredCultivarName: "Daylily Catalog Cultivar Name",
  cultivarUrl: "Daylily Catalog Cultivar URL",
} as const;
const CATALOG_IMPORT_DISPLAY_HEADERS: Record<
  keyof CatalogColumnMapping,
  string
> = {
  cultivarReferenceId: CATALOG_ENRICHMENT_HEADERS.cultivarReferenceId,
  description: CATALOG_MAPPED_OUTPUT_HEADERS.description,
  price: CATALOG_MAPPED_OUTPUT_HEADERS.price,
  privateNote: CATALOG_MAPPED_OUTPUT_HEADERS.privateNote,
  title: CATALOG_MAPPED_OUTPUT_HEADERS.title,
};

export function getCatalogImportMappedColumnLabel(
  mapping: CatalogColumnMapping,
  columnIndex: number,
) {
  const mappedField = (
    Object.keys(CATALOG_IMPORT_DISPLAY_HEADERS) as Array<
      keyof CatalogColumnMapping
    >
  ).find((field) => mapping[field] === columnIndex);

  return mappedField === undefined
    ? null
    : CATALOG_IMPORT_DISPLAY_HEADERS[mappedField];
}

export function getCatalogImportOrderedColumnIndexes(
  mapping: CatalogColumnMapping,
  columnIndexes: number[],
) {
  const availableColumnIndexes = new Set(columnIndexes);
  const mappedColumnIndexes = [
    mapping.title,
    mapping.price,
    mapping.description,
    mapping.privateNote,
    mapping.cultivarReferenceId,
  ].filter(
    (columnIndex): columnIndex is number =>
      columnIndex !== null && availableColumnIndexes.has(columnIndex),
  );
  const uniqueMappedColumnIndexes = [...new Set(mappedColumnIndexes)];
  const mappedColumnIndexSet = new Set(uniqueMappedColumnIndexes);

  return [
    ...uniqueMappedColumnIndexes,
    ...columnIndexes.filter(
      (columnIndex) => !mappedColumnIndexSet.has(columnIndex),
    ),
  ];
}
const LEGACY_CATALOG_ENRICHMENT_HEADERS = {
  cultivarReferenceId: [
    "cultivar reference id",
    "cultivarreferenceid",
    "daylily catalog cultivar id",
  ],
  registeredCultivarName: [
    "registered cultivar name",
    "registeredcultivarname",
  ],
  cultivarUrl: ["cultivar url", "cultivarurl"],
} as const;
const DAYLILY_CATALOG_BASE_URL = "https://daylilycatalog.com";
function isBlankCell(cell: SpreadsheetCell | undefined) {
  return cell === null || cell === undefined || cellToText(cell).length === 0;
}

export function cellToText(cell: SpreadsheetCell | undefined): string {
  if (cell === null || cell === undefined) {
    return "";
  }

  if (cell instanceof Date) {
    return cell.toISOString().slice(0, 10);
  }

  return String(cell).trim().replace(/\s+/g, " ");
}

function getHeaderLabel(
  rows: SpreadsheetCell[][],
  headerRowIndex: number | null,
  columnIndex: number,
) {
  if (headerRowIndex === null) {
    return `Column ${columnIndexToLabel(columnIndex)}`;
  }

  return (
    cellToText(rows[headerRowIndex]?.[columnIndex]) ||
    `Column ${columnIndexToLabel(columnIndex)}`
  );
}

export function columnIndexToLabel(index: number) {
  let label = "";
  let remaining = index + 1;

  while (remaining > 0) {
    const remainder = (remaining - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    remaining = Math.floor((remaining - 1) / 26);
  }

  return label;
}

export function getHeaderField(label: string) {
  const normalized = label.trim().toLowerCase();

  for (const [field, patterns] of Object.entries(HEADER_PATTERNS)) {
    if (patterns.some((pattern) => pattern.test(normalized))) {
      return field as keyof typeof HEADER_PATTERNS;
    }
  }

  return null;
}

function isNoteHeader(label: string) {
  return NOTE_HEADERS.some((pattern) => pattern.test(label));
}

function getFirstTableRow(rows: SpreadsheetCell[][]) {
  const start = rows.slice(0, HEADER_SCAN_LIMIT);
  return (
    start.find((row) => row.filter((cell) => !isBlankCell(cell)).length > 1) ??
    start.find((row) => row.some((cell) => !isBlankCell(cell)))
  );
}

export function detectHeaderRow(rows: SpreadsheetCell[][]): number | null {
  const first = getFirstTableRow(rows);
  const candidates = [];
  let titleFallback: "any" | "leading" | "none" = "any";

  for (const [index, row] of rows.slice(0, HEADER_SCAN_LIMIT).entries()) {
    const labels = row.map(cellToText).filter(Boolean);
    if (!labels.length) continue;
    const fields = new Map<keyof typeof HEADER_PATTERNS, number>();
    const canonical = new Set<string>();
    for (const label of labels) {
      const field = getHeaderField(label);
      if (!field) continue;
      fields.set(
        field,
        Math.max(fields.get(field) ?? 0, getHeaderMatchScore(field, label)),
      );
      const normalized = label.toLowerCase();
      if (HEADER_PATTERNS[field][0].test(normalized) || normalized === "name") {
        canonical.add(field);
      }
    }

    const hasAmount = labels.some(
      (label) => PRICE_LIKE.test(label) && !SECTION_HEADING_PATTERN.test(label),
    );
    if (hasAmount && (fields.size < 2 || (row === first && !canonical.size))) {
      titleFallback = "none";
      continue;
    }
    const leadingTitle = getHeaderField(labels[0] ?? "") === "title";
    const hasNote = labels.some(isNoteHeader);
    if (fields.size < 2) {
      const explicitTitle =
        (titleFallback === "any" && fields.has("title")) ||
        (titleFallback === "leading" && leadingTitle);
      const leadingNote =
        titleFallback !== "none" && isNoteHeader(labels[0] ?? "");
      if (!explicitTitle && !leadingNote) {
        if (hasNote) titleFallback = "none";
        else if (
          titleFallback === "any" &&
          labels.length > 1 &&
          !labels.some((label) => SECTION_HEADING_PATTERN.test(label))
        ) {
          titleFallback = "leading";
        }
        continue;
      }
    }
    if (hasNote) canonical.add("privateNote");
    if (fields.size === 1 || leadingTitle || hasNote) titleFallback = "none";

    candidates.push({
      index,
      canonicalCount: canonical.size,
      fieldCount: fields.size,
      score: [...fields.values()].reduce((sum, value) => sum + value, 0),
      labeledCellCount: labels.length,
    });
  }

  return (
    candidates.sort(
      (left, right) =>
        right.canonicalCount - left.canonicalCount ||
        right.fieldCount - left.fieldCount ||
        right.score - left.score ||
        right.labeledCellCount - left.labeledCellCount,
    )[0]?.index ?? null
  );
}

function hasNoteHeading(
  rows: SpreadsheetCell[][],
  headerRowIndex: number | null,
  column: number,
) {
  if (headerRowIndex === null) {
    return isNoteHeader(cellToText(getFirstTableRow(rows)?.[column]));
  }

  // A banner can label the same column as the actual header below it.
  // Stop at the first data value instead of scanning listings for note text.
  const header = rows[headerRowIndex];
  const label = cellToText(header?.[column]);
  if (isNoteHeader(label)) return true;
  if (getHeaderField(label) !== "title") return false;
  for (const row of rows.slice(headerRowIndex + 1, HEADER_SCAN_LIMIT)) {
    if (row.every(isBlankCell)) continue;
    const next = cellToText(row[column]);
    const note = isNoteHeader(next);
    if (!note && getHeaderField(next) !== "title") break;
    if (
      row.some(
        (cell, index) =>
          PRICE_LIKE.test(cellToText(cell)) &&
          getHeaderField(cellToText(header?.[index])) === "price",
      )
    )
      break;
    if (note) return true;
  }
  return false;
}

export function usesPrivateNoteAsTitle(
  mapping: CatalogColumnMapping,
  sheet: SpreadsheetSheet | null | undefined,
  headerRowIndex: number | null | undefined,
) {
  const { title, privateNote } = mapping;
  if (title === null) return false;
  if (title === privateNote) return true;
  if (!sheet) return false;

  const { rows } = sheet;
  if (headerRowIndex != null && hasNoteHeading(rows, headerRowIndex, title))
    return true;
  // Older drafts can have neither a saved header row nor a private note mapping.
  return hasNoteHeading(rows, detectHeaderRow(rows), title);
}

export function getSourceColumns(
  rows: SpreadsheetCell[][],
  headerRowIndex: number | null,
): SourceColumn[] {
  const maxColumns = rows.reduce(
    (largest, row) => Math.max(largest, row.length),
    0,
  );
  const dataStart = headerRowIndex === null ? 0 : headerRowIndex + 1;
  const dataRows = rows.slice(dataStart, dataStart + 500);
  const columns: SourceColumn[] = [];

  for (let columnIndex = 0; columnIndex < maxColumns; columnIndex += 1) {
    const headerValue =
      headerRowIndex === null
        ? ""
        : cellToText(rows[headerRowIndex]?.[columnIndex]);
    const values = dataRows
      .map((row) => cellToText(row[columnIndex]))
      .filter(Boolean);

    if (!headerValue && values.length < 2) {
      continue;
    }

    columns.push({
      index: columnIndex,
      label: getHeaderLabel(rows, headerRowIndex, columnIndex),
      preview: values.slice(0, 3).join(" · "),
    });
  }

  return columns;
}

function getColumnValues(
  rows: SpreadsheetCell[][],
  headerRowIndex: number | null,
  columnIndex: number,
) {
  const dataStart = headerRowIndex === null ? 0 : headerRowIndex + 1;
  return rows
    .slice(dataStart, dataStart + 300)
    .map((row) => row[columnIndex])
    .filter((value) => !isBlankCell(value));
}

export function parseCatalogPriceAmount(value: string) {
  const amount = value.trim().replace(/^\$/, "").trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(amount)) {
    return null;
  }

  const price = Number(amount.replaceAll(",", ""));
  return Number.isFinite(price) ? price : null;
}

export function parseCatalogPriceValue(value: SpreadsheetCell | undefined) {
  const source = cellToText(value);
  if (!source) {
    return { price: null, source, warning: null };
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      return { price: null, source, warning: source };
    }

    return { price: value, source, warning: null };
  }

  if (
    ["-", "—", "n/a", "na", "nfs", "not for sale", "sold"].includes(
      source.toLowerCase(),
    )
  ) {
    return { price: null, source, warning: null };
  }

  const price = parseCatalogPriceAmount(source);
  return { price, source, warning: price === null ? source : null };
}

function getHeaderMatchScore(
  field: keyof typeof HEADER_PATTERNS,
  label: string,
) {
  const normalized = label.trim().toLowerCase();
  const matchIndex = HEADER_PATTERNS[field].findIndex((pattern) =>
    pattern.test(normalized),
  );

  return matchIndex === -1 ? -1 : 100 - matchIndex * 10;
}

function findHeaderMappedColumn(
  field: keyof typeof HEADER_PATTERNS,
  columns: SourceColumn[],
) {
  return (
    columns
      .map((column) => ({
        column,
        score: getHeaderMatchScore(field, column.label),
      }))
      .filter(({ score }) => score >= 0)
      .sort(
        (left, right) =>
          right.score - left.score || left.column.index - right.column.index,
      )[0]?.column.index ?? null
  );
}

function findUniqueCanonicalHeaderColumn(
  field: "description" | "price" | "privateNote",
  columns: SourceColumn[],
) {
  const canonicalPattern = HEADER_PATTERNS[field][0];
  const matches = columns.filter((column) =>
    canonicalPattern.test(column.label.trim().toLowerCase()),
  );

  return matches.length === 1 ? (matches[0]?.index ?? null) : null;
}

function getColumnStats(
  rows: SpreadsheetCell[][],
  headerRowIndex: number | null,
  columnIndex: number,
) {
  const values = getColumnValues(rows, headerRowIndex, columnIndex);
  const textValues = values.map(cellToText);
  const numericValues = values.filter((value) => {
    const { source, warning } = parseCatalogPriceValue(value);
    return warning === null || PRICE_LIKE.test(source);
  });
  const urlValues = textValues.filter((value) => URL_PATTERN.test(value));
  const uniqueValues = new Set(textValues.map((value) => value.toLowerCase()))
    .size;

  return {
    averageLength:
      textValues.reduce((sum, value) => sum + value.length, 0) /
      Math.max(textValues.length, 1),
    nonEmptyCount: values.length,
    numericRatio: numericValues.length / Math.max(values.length, 1),
    uniqueRatio: uniqueValues / Math.max(values.length, 1),
    urlRatio: urlValues.length / Math.max(values.length, 1),
  };
}

export function suggestColumnMapping(
  rows: SpreadsheetCell[][],
  headerRowIndex: number | null,
  columns = getSourceColumns(rows, headerRowIndex),
): CatalogColumnMapping {
  const templateHeaders =
    headerRowIndex === null
      ? []
      : columns.map((column) => column.label.trim().toLowerCase());
  const isCatalogImportTemplate =
    templateHeaders.length >= CATALOG_IMPORT_TEMPLATE_HEADERS.length &&
    CATALOG_IMPORT_TEMPLATE_HEADERS.every(
      (header, index) => templateHeaders[index] === header,
    );
  const mapping: CatalogColumnMapping = {
    cultivarReferenceId: findHeaderMappedColumn("cultivarReferenceId", columns),
    description: isCatalogImportTemplate
      ? findHeaderMappedColumn("description", columns)
      : findUniqueCanonicalHeaderColumn("description", columns),
    price: isCatalogImportTemplate
      ? findHeaderMappedColumn("price", columns)
      : findUniqueCanonicalHeaderColumn("price", columns),
    privateNote: isCatalogImportTemplate
      ? findHeaderMappedColumn("privateNote", columns)
      : findUniqueCanonicalHeaderColumn("privateNote", columns),
    title: findHeaderMappedColumn("title", columns),
  };
  if (mapping.title !== null) {
    if (hasNoteHeading(rows, headerRowIndex, mapping.title))
      mapping.title = null;
    return mapping;
  }

  const first = headerRowIndex === null ? getFirstTableRow(rows) : undefined;
  const possibleHeaders = first ? rows.slice(0, HEADER_SCAN_LIMIT) : [];
  const stats = new Map(
    columns.map((column) => [
      column.index,
      getColumnStats(rows, headerRowIndex, column.index),
    ]),
  );

  const candidates = columns.filter((column) => {
    const columnStats = stats.get(column.index);
    if (!columnStats?.nonEmptyCount) return false;
    const label = first ? cellToText(first[column.index]) : column.label;
    const field = getHeaderField(label);
    if (field && field !== "title") return false;
    if (
      possibleHeaders.some(
        (row) =>
          getHeaderField(cellToText(row[column.index])) === "privateNote",
      )
    )
      return false;
    return columnStats.numericRatio < 0.65 && columnStats.urlRatio < 0.6;
  });
  if (
    candidates.length > 1 &&
    possibleHeaders.some((row) =>
      row.some((cell) => getHeaderField(cellToText(cell)) === "title"),
    )
  )
    return mapping;

  mapping.title =
    candidates
      .map((column) => {
        const columnStats = stats.get(column.index);
        return {
          index: column.index,
          score:
            Math.min(columnStats?.averageLength ?? 0, 40) / 20 +
            (columnStats?.uniqueRatio ?? 0) * 2 +
            Math.min(columnStats?.nonEmptyCount ?? 0, 50) / 100,
        };
      })
      .sort(
        (left, right) => right.score - left.score || left.index - right.index,
      )[0]?.index ?? null;

  return mapping;
}

export function cleanCultivarTitle(sourceTitle: string) {
  const title = sourceTitle.trim().replace(/\s+/g, " ");
  const match = TRAILING_QUANTITY_PATTERN.exec(title);
  return match?.[1]?.trim() ?? title;
}

export function createCatalogImportRows({
  headerRowIndex,
  mapping,
  rows,
}: {
  headerRowIndex: number | null;
  mapping: CatalogColumnMapping;
  rows: SpreadsheetCell[][];
}): CatalogImportRow[] {
  if (mapping.title === null) {
    return [];
  }

  const dataStart = headerRowIndex === null ? 0 : headerRowIndex + 1;
  const result: CatalogImportRow[] = [];
  // Native exports contain explicit listing names and cultivar links.
  const preserveTitle =
    headerRowIndex !== null &&
    [
      "Cultivar name",
      "Price",
      "Description",
      "Private note",
      "Cultivar reference ID",
      "Registered name",
    ].every((header, index) => rows[headerRowIndex]?.[index] === header) &&
    mapping.title === 0 &&
    mapping.cultivarReferenceId === 4;

  for (let rowIndex = dataStart; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex] ?? [];
    const sourceTitle = cellToText(row[mapping.title]);
    if (!sourceTitle) {
      continue;
    }

    const title = preserveTitle
      ? String(row[mapping.title] ?? "").trim()
      : cleanCultivarTitle(sourceTitle);
    if (!title) {
      continue;
    }

    const price = parseCatalogPriceValue(
      mapping.price === null ? undefined : row[mapping.price],
    );
    const description =
      mapping.description === null
        ? ""
        : String(row[mapping.description] ?? "").trim();
    const sourcePrivateNote =
      mapping.privateNote === null
        ? ""
        : String(row[mapping.privateNote] ?? "").trim();
    const sourceCultivarReferenceId =
      mapping.cultivarReferenceId === null
        ? ""
        : cellToText(row[mapping.cultivarReferenceId]);
    const sourceRow = rowIndex + 1;

    const hasMappedDetails = Boolean(
      price.source || description || sourcePrivateNote,
    );
    const rowKind =
      !preserveTitle && SECTION_HEADING_PATTERN.test(title) && !hasMappedDetails
        ? "ignored"
        : "listing";

    result.push({
      cultivarReferenceIdWarning: null,
      description,
      duplicateAccepted: false,
      duplicateOfSourceRow: null,
      id: `source-row-${sourceRow}`,
      ...(preserveTitle ? { preserveTitle: true } : {}),
      linkProvenance: null,
      linkState:
        preserveTitle && !sourceCultivarReferenceId
          ? "intentionally-unmatched"
          : "pending",
      match: null,
      outputState: "included",
      price: price.price,
      priceWarning: price.warning,
      privateNote: sourcePrivateNote,
      rowKind,
      sourceCultivarReferenceId,
      sourcePrice: price.source,
      sourceRow,
      sourceTitle,
      suggestedMatch: null,
      title,
    });
  }

  return assignCatalogImportDuplicateGroups(result);
}

export function getCatalogImportDownloadSummary({
  matchedRows,
  parsedSpreadsheet,
}: {
  matchedRows: CatalogImportRow[];
  parsedSpreadsheet: ParsedSpreadsheet;
}): CatalogImportDownloadSummary {
  const state = getCatalogImportState(matchedRows);
  const removedRowCount = new Set(
    matchedRows
      .filter((row) => row.outputState === "removed")
      .map((row) => row.sourceRow),
  ).size;
  const appliedCorrectionCount = matchedRows.reduce((count, row) => {
    if (row.rowKind !== "listing" || row.outputState === "removed") {
      return count;
    }

    const originalPriceHadIssue =
      parseCatalogPriceValue(row.sourcePrice).warning !== null;
    const priceWasCorrected =
      originalPriceHadIssue && row.priceWarning === null;

    return count + Number(priceWasCorrected);
  }, 0);

  return {
    appliedCorrectionCount,
    fileType: parsedSpreadsheet.fileName.toLowerCase().endsWith(".csv")
      ? "csv"
      : "xlsx",
    intentionallyUnmatchedCount: state.counts.intentionallyUnmatchedCount,
    linkedIdentityCount: state.counts.linkedListingCount,
    removedRowCount,
    retainedSourceRowCount:
      parsedSpreadsheet.sheets.reduce(
        (total, sheet) => total + sheet.rows.length,
        0,
      ) - removedRowCount,
    retainedWorksheetCount: parsedSpreadsheet.sheets.length,
    unresolvedCultivarCount: state.counts.pendingCultivarDecisionCount,
    unresolvedValueCount: state.counts.requiredDataDecisionCount,
    unresolvedWarningCount: state.counts.warningCount,
  };
}

export function escapeCsv(value: SpreadsheetCell | undefined) {
  const stringValue = value === null ? "" : String(value);
  return /[",\n\r]/.test(stringValue)
    ? `"${stringValue.replaceAll('"', '""')}"`
    : stringValue;
}

function cloneSheetRows(rows: SpreadsheetCell[][]) {
  return rows.map((row) => [...row]);
}

function getFilledColumnCount(rows: SpreadsheetCell[][]) {
  return rows.reduce((largest, row) => {
    for (
      let columnIndex = row.length - 1;
      columnIndex >= largest;
      columnIndex--
    ) {
      if (!isBlankCell(row[columnIndex])) {
        return columnIndex + 1;
      }
    }

    return largest;
  }, 0);
}

function ensureEnrichmentColumns(
  rows: SpreadsheetCell[][],
  headerRowIndex: number,
) {
  const headerRow = rows[headerRowIndex] ?? [];
  rows[headerRowIndex] = headerRow;
  let nextColumnIndex = getFilledColumnCount(rows);

  return Object.fromEntries(
    Object.entries(CATALOG_ENRICHMENT_HEADERS).map(([field, header]) => {
      const canonicalIndex = headerRow.findIndex(
        (cell) => cellToText(cell).toLowerCase() === header.toLowerCase(),
      );
      const legacyHeaders: readonly string[] =
        LEGACY_CATALOG_ENRICHMENT_HEADERS[
          field as keyof typeof LEGACY_CATALOG_ENRICHMENT_HEADERS
        ];
      const legacyIndex = headerRow.findIndex((cell) =>
        legacyHeaders.includes(cellToText(cell).toLowerCase()),
      );
      const existingIndex = canonicalIndex >= 0 ? canonicalIndex : legacyIndex;
      const index = existingIndex >= 0 ? existingIndex : nextColumnIndex++;
      headerRow[index] = header;
      return [field, index];
    }),
  ) as Record<keyof typeof CATALOG_ENRICHMENT_HEADERS, number>;
}

function renameMappedColumns(
  rows: SpreadsheetCell[][],
  headerRowIndex: number,
  mapping: CatalogColumnMapping,
) {
  const headerRow = rows[headerRowIndex] ?? [];
  rows[headerRowIndex] = headerRow;

  for (const [field, header] of Object.entries(CATALOG_MAPPED_OUTPUT_HEADERS)) {
    const columnIndex = mapping[field as keyof CatalogColumnMapping];
    if (columnIndex !== null) {
      headerRow[columnIndex] = header;
    }
  }
}

export function getCultivarUrl(candidate: CultivarMatchCandidate | null) {
  const segment = toCultivarRouteSegment(candidate?.normalizedName);
  return segment ? `${DAYLILY_CATALOG_BASE_URL}/cultivar/${segment}` : "";
}

export function createCatalogEnrichedSpreadsheet({
  headerRowIndex,
  mapping,
  matchedRows,
  parsedSpreadsheet,
  retainExcludedRows = false,
  selectedSheetIndex,
}: {
  headerRowIndex: number | null;
  mapping: CatalogColumnMapping;
  matchedRows: CatalogImportRow[];
  parsedSpreadsheet: ParsedSpreadsheet;
  retainExcludedRows?: boolean;
  selectedSheetIndex: number;
}): ParsedSpreadsheet {
  const sheets = parsedSpreadsheet.sheets.map((sheet) => ({
    ...sheet,
    rows: cloneSheetRows(sheet.rows),
  }));
  const selectedSheet = sheets[selectedSheetIndex];
  if (!selectedSheet) {
    return { ...parsedSpreadsheet, sheets };
  }

  const originalRows = selectedSheet.rows;
  let outputHeaderRowIndex = headerRowIndex;
  let insertedHeaderRow = false;

  if (outputHeaderRowIndex === null) {
    const firstRow = originalRows[0] ?? [];
    const firstRowIsBlank = firstRow.every((cell) => isBlankCell(cell));
    if (firstRowIsBlank) {
      outputHeaderRowIndex = 0;
      const sourceColumnCount = getFilledColumnCount(originalRows);
      originalRows[0] = Array.from(
        { length: sourceColumnCount },
        (_, index) => `Column ${columnIndexToLabel(index)}`,
      );
    } else {
      const sourceColumnCount = getFilledColumnCount(originalRows);
      originalRows.unshift(
        Array.from(
          { length: sourceColumnCount },
          (_, index) => `Column ${columnIndexToLabel(index)}`,
        ),
      );
      outputHeaderRowIndex = 0;
      insertedHeaderRow = true;
    }
  }

  renameMappedColumns(originalRows, outputHeaderRowIndex, mapping);
  const enrichmentColumns = ensureEnrichmentColumns(
    originalRows,
    outputHeaderRowIndex,
  );
  const removedSourceRows = new Set(
    matchedRows
      .filter((row) => row.outputState === "removed")
      .map((row) => row.sourceRow),
  );

  for (const row of matchedRows) {
    if (row.outputState === "removed") {
      continue;
    }

    const outputRowIndex = row.sourceRow - 1 + (insertedHeaderRow ? 1 : 0);
    const outputRow = originalRows[outputRowIndex] ?? [];
    originalRows[outputRowIndex] = outputRow;

    if (mapping.title !== null && row.match) {
      outputRow[mapping.title] = prepareCatalogImportListing(row).title;
    }
    if (mapping.price !== null && row.priceWarning === null) {
      outputRow[mapping.price] = row.price ?? "";
    }
    if (mapping.description !== null) {
      outputRow[mapping.description] = row.description;
    }
    if (mapping.privateNote !== null) {
      outputRow[mapping.privateNote] = row.privateNote;
    }
    outputRow[enrichmentColumns.cultivarReferenceId] =
      row.cultivarReferenceIdWarning === null
        ? (row.match?.cultivarReferenceId ?? row.sourceCultivarReferenceId)
        : "";
    outputRow[enrichmentColumns.registeredCultivarName] =
      row.match?.displayName ?? "";
    outputRow[enrichmentColumns.cultivarUrl] = getCultivarUrl(row.match);
  }

  selectedSheet.rows = retainExcludedRows
    ? originalRows
    : originalRows.filter((_, outputRowIndex) => {
        if (outputRowIndex === outputHeaderRowIndex) {
          return true;
        }
        const sourceRow = outputRowIndex + 1 - (insertedHeaderRow ? 1 : 0);
        return !removedSourceRows.has(sourceRow);
      });

  return {
    ...parsedSpreadsheet,
    sheets,
  };
}

export function createCatalogCleanSpreadsheet({
  matchedRows,
  parsedSpreadsheet,
}: {
  matchedRows: CatalogImportRow[];
  parsedSpreadsheet: ParsedSpreadsheet;
}): ParsedSpreadsheet {
  const headers = [
    "Name",
    "Price",
    "Description",
    "Private Note",
    CATALOG_ENRICHMENT_HEADERS.cultivarReferenceId,
    CATALOG_ENRICHMENT_HEADERS.registeredCultivarName,
    CATALOG_ENRICHMENT_HEADERS.cultivarUrl,
  ];
  const rows = matchedRows
    .filter(
      (row) => row.rowKind === "listing" && row.outputState === "included",
    )
    .map((row) => [
      prepareCatalogImportListing(row).title,
      row.priceWarning === null ? (row.price ?? "") : row.sourcePrice,
      row.description,
      row.privateNote,
      row.cultivarReferenceIdWarning === null
        ? (row.match?.cultivarReferenceId ?? row.sourceCultivarReferenceId)
        : "",
      row.match?.displayName ?? "",
      getCultivarUrl(row.match),
    ]);

  return {
    fileName: parsedSpreadsheet.fileName,
    source: parsedSpreadsheet.source,
    sheets: [{ name: "Catalog", rows: [headers, ...rows] }],
  };
}

export function createSpreadsheetCsv(rows: SpreadsheetCell[][]) {
  return rows
    .map((row) => row.map((value) => escapeCsv(value)).join(","))
    .join("\r\n");
}

export function createCatalogImportTemplateCsv() {
  return [
    CATALOG_IMPORT_TEMPLATE_HEADERS.join(","),
    [
      "Stella de Oro",
      "12.00",
      "Golden yellow reblooming daylily",
      "Front garden",
    ]
      .map(escapeCsv)
      .join(","),
  ].join("\r\n");
}

export function createCatalogImportSampleSpreadsheet(): ParsedSpreadsheet {
  return {
    fileName: "Sample daylily catalog.csv",
    source: "sample",
    sheets: [
      {
        name: "Sample catalog",
        rows: [
          ["name", "price", "description", "private note"],
          ["Stella de Oro", "12.00", "Golden yellow rebloomer", "Front border"],
          [
            "Happy Returns",
            "15.00",
            "Soft yellow fragrant flowers",
            "Display row",
          ],
          ["Ruby Spider", "18.00", "Large ruby red unusual form", "North bed"],
          [
            "Primal Scream",
            "20.00",
            "Bright tangerine unusual form",
            "Feature bed",
          ],
          ["Orange Velvet", "16.00", "Rich orange self", "South border"],
          [
            "Action Figure",
            "24.00",
            "Pleated sculpted form",
            "New introductions",
          ],
          [
            "My Favorite Martian",
            "28.00",
            "Cristate extra-large bloom",
            "Seedling garden",
          ],
          ["Vanguard 2", "22.00", "Name needs confirmation", "Holding area"],
          ["Stella de Oro", "10.00", "Second-size division", "Pot row"],
          [
            "Aerial Art",
            "two for $30",
            "Graceful unusual form",
            "Price needs cleanup",
          ],
        ],
      },
    ],
  };
}

export function getHeaderRowSummary(
  row: SpreadsheetCell[] | undefined,
  rowIndex: number,
) {
  const summary = (row ?? [])
    .map(cellToText)
    .filter(Boolean)
    .slice(0, 4)
    .join(" · ");

  return `Row ${rowIndex + 1}${summary ? `: ${summary}` : ""}`;
}
