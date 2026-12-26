import {
  cellToText,
  detectHeaderRow,
  parseCatalogPriceValue,
  type SpreadsheetCell,
  type SpreadsheetSheet,
} from "@/lib/catalog-importer";

export function normalizeCatalogImportName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export const CATALOG_LISTING_HEADERS = [
  "Cultivar name",
  "Price",
  "Description",
  "Private note",
  "Cultivar reference ID",
] as const;

export function normalizeCatalogListNames(names: readonly string[]) {
  const namesByKey = new Map<string, string>();
  for (const value of names) {
    const name = value.trim().replace(/\s+/g, " ");
    if (name && !namesByKey.has(name.toLowerCase())) {
      namesByKey.set(name.toLowerCase(), name);
    }
  }
  return [...namesByKey.values()];
}

export function parseCatalogListNames(
  value: SpreadsheetCell | undefined,
  splitCommas: boolean,
) {
  return normalizeCatalogListNames(
    String(value ?? "").split(splitCommas ? /, |[\r\n]/ : /[\r\n]/),
  );
}

export function isCatalogListingSpreadsheet(
  headers: readonly SpreadsheetCell[],
) {
  const labels = headers.map((cell) => cellToText(cell).toLowerCase());
  return [...CATALOG_LISTING_HEADERS, "Registered name"].every(
    (header) =>
      labels.filter((label) => label === header.toLowerCase()).length === 1,
  );
}

export function parsePriceValue(value: SpreadsheetCell | undefined) {
  const { price, warning } = parseCatalogPriceValue(value);
  if (warning === null) return { price, warning: null };
  return {
    price: null,
    warning: warning.includes(",")
      ? "Price is unclear. Use commas only as thousands separators."
      : "Use zero or a positive price.",
  };
}

export { detectHeaderRow as detectTempHeader };

export function countTempSheetRows(sheet: SpreadsheetSheet) {
  const header = detectHeaderRow(sheet.rows);
  return sheet.rows.length - (header === null ? 0 : header + 1);
}
