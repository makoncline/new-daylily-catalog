import { DASHBOARD_LISTINGS_EXPORT_HEADERS } from "@/app/dashboard/listings/_lib/dashboard-listings-export";
import {
  cellToText,
  parseCatalogPriceValue,
  suggestColumnMapping,
  type CatalogColumnMapping,
  type SpreadsheetSheet,
  type ParsedSpreadsheet,
} from "@/lib/catalog-importer";
import {
  createTempListing,
  validateTempListingDraft,
  TEMP_LIST_CULTIVAR_HEADERS,
  type TempListing,
  type TempImportIssue,
  type TempInputBatch,
} from "./temp-list";

import {
  detectTempHeader,
  isCatalogListingSpreadsheet,
  parseCatalogListNames,
} from "./temp-list-values";

export type TempColumnMapping = CatalogColumnMapping & {
  lists: number | null;
  fanSize?: number | null;
};

export function findFanSizeColumn(
  sheet: SpreadsheetSheet,
  header: number | null,
  mapping: TempColumnMapping,
) {
  if (header === null) return null;
  const matches = sheet.rows[header]?.flatMap((cell, index) =>
    /^fan size$/i.test(cellToText(cell)) ? [index] : [],
  );
  if (matches?.length !== 1) return null;
  const index = matches[0]!;
  if (
    Object.entries(mapping).some(
      ([key, value]) => key !== "fanSize" && value === index,
    )
  )
    return null;

  let found = false;
  for (const row of sheet.rows.slice(header + 1)) {
    const value = cellToText(row[index]);
    if (!value) continue;
    if (!/^(single|double) fan$/i.test(value)) return null;
    found = true;
  }
  return found ? index : null;
}

export function selectTempSheet(workbook: ParsedSpreadsheet, index: number) {
  const sheet = workbook.sheets[index]!;
  const header = detectTempHeader(sheet.rows);
  return {
    workbook,
    index,
    header,
    mapping: suggestTempColumnMapping(sheet, header),
  };
}

export function suggestTempColumnMapping(
  sheet: SpreadsheetSheet,
  header: number | null,
): TempColumnMapping {
  const mapping = suggestColumnMapping(sheet.rows, header);
  const columns = getTempSheetColumns(sheet, header);
  const { price } = getTempPriceColumns(sheet, header);
  const lists = columns.find(({ label }) => /^lists?$/i.test(label));
  const notes = columns.filter(({ label }) => /^notes?$/i.test(label));
  if (mapping.privateNote === null && notes.length === 1)
    mapping.privateNote = notes[0]!.index;
  return { ...mapping, price, lists: lists?.index ?? null };
}

export function possiblePriceColumns(row: SpreadsheetSheet["rows"][number]) {
  return row.flatMap((cell, index) => {
    const { source, warning } = parseCatalogPriceValue(cell);
    return source && !warning ? [index] : [];
  });
}

export function getTempPriceColumns(
  sheet: SpreadsheetSheet,
  header: number | null,
): { price: number | null; choices: number[] } {
  if (header === null) {
    const choices = new Set<number>();
    for (const row of sheet.rows.slice(0, 12)) {
      if (row.length > 1)
        for (const index of possiblePriceColumns(row)) choices.add(index);
    }
    return { price: null, choices: [...choices] };
  }
  const cells = sheet.rows[header] ?? [];
  const choices = cells.flatMap((cell, index) =>
    /^(?:\$|retail|wholesale|(?:(?:regular|sale|wholesale|retail|unit|list) )?price)$/i.test(
      cellToText(cell),
    )
      ? [index]
      : [],
  );
  const single = choices.length === 1 ? choices[0] : undefined;
  if (
    single !== undefined &&
    /^(?:sale )?price$/i.test(cellToText(cells[single]))
  )
    return { price: single, choices: [] };
  return { price: null, choices };
}

export function getTempSheetColumns(
  sheet: SpreadsheetSheet,
  header: number | null,
) {
  const width = Math.max(0, ...sheet.rows.map((row) => row.length));
  const labels = Array.from({ length: width }, (_, index) =>
    header === null
      ? `Column ${index + 1}`
      : cellToText(sheet.rows[header]?.[index]) || `Column ${index + 1}`,
  );
  return labels.map((label, index) => ({
    index,
    label:
      labels.filter((value) => value === label).length > 1
        ? `${label} (column ${index + 1})`
        : label,
  }));
}

export function isTempListExport(columns: { label: string }[]) {
  return isCatalogListingSpreadsheet(columns.map(({ label }) => label));
}

export function dashboardListExample(
  sheet: SpreadsheetSheet,
  header: number | null,
  lists: number | null,
) {
  if (
    header === null ||
    lists !== DASHBOARD_LISTINGS_EXPORT_HEADERS.indexOf("Lists")
  )
    return;
  const headers = sheet.rows[header];
  if (
    !DASHBOARD_LISTINGS_EXPORT_HEADERS.every(
      (label, i) => headers?.[i] === label,
    )
  )
    return;
  for (let i = header + 1; i < sheet.rows.length; i++) {
    const value = cellToText(sheet.rows[i]?.[lists]);
    if (value.includes(", ")) return value;
  }
}

export function findSoldOutRows(
  sheet: SpreadsheetSheet,
  header: number | null,
  mapping: TempColumnMapping,
) {
  const rows = new Set<number>();
  if (header === null) return rows;
  const labels = sheet.rows[header] ?? [];
  if (isCatalogListingSpreadsheet(labels)) return rows;
  const matches = labels.flatMap((cell, index) =>
    /^(availability|status)$/i.test(cellToText(cell)) ? [index] : [],
  );
  if (matches.length !== 1) return rows;
  const column = matches[0]!;
  if (Object.values(mapping).includes(column)) return rows;
  sheet.rows.forEach((row, index) => {
    if (index > header && /^sold out$/i.test(cellToText(row[column])))
      rows.add(index);
  });
  return rows;
}

export function readTempListSheet(
  sheet: SpreadsheetSheet,
  header: number | null,
  mapping: TempColumnMapping,
  {
    splitCommas = false,
    skipRows,
  }: {
    splitCommas?: boolean;
    skipRows?: ReadonlySet<number>;
  } = {},
): TempInputBatch {
  if (mapping.title === null)
    throw new Error("Choose the column with cultivar names.");
  const columns = getTempSheetColumns(sheet, header);
  const listsColumn = mapping.lists;
  // An unfinished review can restore an old mapping. Check the source again.
  const fanSize =
    mapping.fanSize != null &&
    mapping.fanSize === findFanSizeColumn(sheet, header, mapping)
      ? mapping.fanSize
      : null;
  const exported = isTempListExport(columns);
  const derivedHeaders = new Set<string>([
    ...TEMP_LIST_CULTIVAR_HEADERS,
    "Cultivar URL",
  ]);
  const mapped = new Set([
    mapping.title,
    mapping.cultivarReferenceId,
    listsColumn,
    mapping.price,
    mapping.description,
    mapping.privateNote,
  ]);
  const listings: TempListing[] = [];
  const issues: TempImportIssue[] = [];
  sheet.rows.forEach((row, index) => {
    if (
      index <= (header ?? -1) ||
      skipRows?.has(index) ||
      row.every((cell) => !cellToText(cell))
    )
      return;
    const name = String(row[mapping.title!] ?? "").trim();
    const description =
      mapping.description === null
        ? ""
        : String(row[mapping.description] ?? "");
    const unit = fanSize === null ? "" : cellToText(row[fanSize]);
    const parsed = validateTempListingDraft(
      {
        ...createTempListing(name),
        price: mapping.price === null ? "" : cellToText(row[mapping.price]),
        cultivarReferenceId:
          mapping.cultivarReferenceId === null
            ? null
            : cellToText(row[mapping.cultivarReferenceId]) || null,
        lists:
          listsColumn === null
            ? []
            : parseCatalogListNames(row[listsColumn], splitCommas),
        description:
          unit && description !== unit && !description.startsWith(`${unit} · `)
            ? [unit, description].filter(Boolean).join(" · ")
            : description,
        privateNote:
          mapping.privateNote === null
            ? ""
            : String(row[mapping.privateNote] ?? ""),
        extraFields: columns
          .filter(
            ({ index, label }) =>
              !mapped.has(index) && !(exported && derivedHeaders.has(label)),
          )
          .map(({ index, label }) => ({
            label:
              exported && label.startsWith("Imported: ")
                ? label.slice("Imported: ".length)
                : label,
            value:
              row[index] instanceof Date
                ? row[index].toISOString()
                : String(row[index] ?? ""),
          })),
      },
      index + 1,
      mapping.cultivarReferenceId !== null,
    );
    if (parsed.success) listings.push(parsed.listing);
    else issues.push({ ...parsed.issue, preserveNames: true });
  });
  return {
    listings,
    issues,
    preserveLinks: mapping.cultivarReferenceId !== null,
    preserveNames: true,
  };
}
