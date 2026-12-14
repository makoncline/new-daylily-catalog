import {
  cellToText,
  type SpreadsheetCell,
  type SpreadsheetSheet,
  detectHeaderRow,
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
  const source = cellToText(value);
  if (!source) {
    return { price: null, warning: null };
  }

  const invalidPrice = {
    price: null,
    warning: "Use zero or a positive price.",
  };
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0
      ? { price: value, warning: null }
      : invalidPrice;
  }

  if (
    ["-", "—", "n/a", "na", "nfs", "not for sale", "sold"].includes(
      source.toLowerCase(),
    )
  ) {
    return { price: null, warning: null };
  }

  const amount = source.replace(/^\$/, "").trim();
  if (amount.includes(",")) {
    if (!/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(amount)) {
      return {
        price: null,
        warning: "Price is unclear. Use commas only as thousands separators.",
      };
    }
  } else if (!/^\d+(?:\.\d+)?$/.test(amount)) {
    return invalidPrice;
  }

  const price = Number(amount.replaceAll(",", ""));
  return Number.isFinite(price) ? { price, warning: null } : invalidPrice;
}

export function detectTempHeader(rows: SpreadsheetCell[][]) {
  const header = detectHeaderRow(rows);
  if (header !== null) return header;
  const title = rows
    .slice(0, 12)
    .findIndex((row) =>
      row.some((cell) =>
        /^(cultivar name|cultivar|variety|name|title)$/i.test(cellToText(cell)),
      ),
    );
  return title < 0 ? null : title;
}

export function countTempSheetRows(sheet: SpreadsheetSheet) {
  const header = detectTempHeader(sheet.rows);
  return sheet.rows.length - (header === null ? 0 : header + 1);
}
