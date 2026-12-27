import {
  cellToText,
  getHeaderField,
  parseCatalogPriceValue,
} from "@/lib/catalog-importer";
import {
  MAX_CATALOG_IMPORT_ROWS_PER_SHEET,
  parseCatalogDelimitedText,
} from "@/lib/catalog-importer-file";
import {
  possiblePriceColumns,
  selectTempSheet,
  suggestTempColumnMapping,
} from "./temp-list-spreadsheet";
import { countTempSheetRows } from "./temp-list-values";

// The mapping table renders a selector for every column.
const MAX_PASTE_COLUMNS = 256;

function messagePrices(text: string) {
  if (!text.includes("$") || text.includes("\t")) return null;
  const rows = [];
  for (const line of text.split(/[\r\n]/)) {
    const entry = line.trim();
    if (!entry) continue;
    const match = /^([^$]*[^$\s])\s+(\$[+-]?[\d.,]+)(.*)$/.exec(entry);
    const suffix = match?.[3]?.trim() ?? "";
    const unit = suffix.replace(/^\((.*)\)$/, "$1");
    if (suffix && !/^(?:[sd]f|(?:single|double)\s+fan)$/i.test(unit)) {
      rows.push({ name: entry, price: null, description: "", warning: suffix });
      continue;
    }
    const { price, warning } = parseCatalogPriceValue(match?.[2]);
    rows.push({
      name: match?.[1] ?? entry,
      price,
      description: suffix,
      warning,
    });
  }
  return rows.some((row) => row.price !== null || row.warning) ? rows : null;
}

export function pastedColumns(text: string) {
  const prices = messagePrices(text);
  if (prices && !prices.some(({ name }) => /[",]/.test(name))) return prices;
  for (const line of text.split(/[\r\n]/, 12)) {
    if (line.includes("\t")) return "\t";
    if (!line.includes(",")) continue;
    let cells;
    try {
      [cells] = parseCatalogDelimitedText(line, ",");
    } catch {
      cells = line.replaceAll('"', "").split(",");
    }
    if (!cells || cells.length < 2) continue;
    const fields = cells.map(cellToText).map(getHeaderField).filter(Boolean);
    if (
      possiblePriceColumns(cells).length ||
      fields.length > 1 ||
      (fields.length === 1 && /[\r\n][^\r\n]*,/.test(text))
    )
      return ",";
  }
  return text.includes("\t") ? "\t" : prices;
}

export function readPastedColumns(text: string, separator: "," | "\t") {
  const rows = parseCatalogDelimitedText(
    text.replace(/^\uFEFF/, ""),
    separator,
  );
  let width: number | undefined;
  for (const row of rows) {
    if (row.length > MAX_PASTE_COLUMNS)
      throw new Error(`Copy up to ${MAX_PASTE_COLUMNS} columns at a time.`);
    if (!row.some(cellToText)) continue;
    width ??= row.length;
    if (width < 2 || row.length !== width)
      throw new Error(
        "Copy the same columns for every row, including empty cells.",
      );
  }
  if (!width) throw new Error("Copy cells with flower names.");
  const sheet = { name: "Pasted columns", rows };
  if (countTempSheetRows(sheet) > MAX_CATALOG_IMPORT_ROWS_PER_SHEET)
    throw new Error("Paste up to 5,000 flowers at a time.");
  const draft = selectTempSheet(
    {
      source: "manual",
      fileName: sheet.name,
      sheets: [sheet],
    },
    0,
  );
  if (separator === "," && draft.header === null) {
    const first = rows.findIndex((row) => row.some(cellToText));
    const cells = rows[first] ?? [];
    if (
      !possiblePriceColumns(cells).length &&
      cells.some((cell) => getHeaderField(cellToText(cell)))
    ) {
      draft.header = first;
      draft.mapping = suggestTempColumnMapping(sheet, first);
    }
  }
  const title = draft.mapping.title;
  if (title !== null && draft.header !== null) {
    const heading = cellToText(rows[draft.header]?.[title]);
    if (getHeaderField(heading) !== "title") draft.mapping.title = null;
  } else if (title !== null) {
    const otherText = rows.some((row) =>
      row.some(
        (value, column) =>
          column !== title && parseCatalogPriceValue(value).warning,
      ),
    );
    if (otherText) draft.mapping.title = null;
  }
  return draft;
}
