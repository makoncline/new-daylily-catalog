import type { ParsedSpreadsheet } from "@/lib/catalog-importer";
import type { TempColumnMapping } from "./temp-list-spreadsheet";

export interface CatalogSpreadsheetInput {
  workbook: ParsedSpreadsheet;
  index: number;
  header: number | null;
  listSeparator?: "comma" | "newline";
  omitPrices?: boolean;
  includeSoldOut?: boolean;
  mapping: TempColumnMapping;
}

export interface CatalogInputDraft {
  input: "single" | "paste" | "spreadsheet";
  names: string;
  sheet: CatalogSpreadsheetInput | null;
}
