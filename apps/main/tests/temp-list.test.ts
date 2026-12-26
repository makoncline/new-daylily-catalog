import { File as NodeFile } from "node:buffer";
import {
  countTempSheetRows,
  detectTempHeader,
  parsePriceValue,
} from "@/app/(public)/playground/_lib/temp-list-values";
import {
  createCatalogImportRows,
  createSpreadsheetCsv,
  detectHeaderRow,
  suggestColumnMapping,
} from "@/lib/catalog-importer";
import { parseCatalogImportFile } from "@/lib/catalog-importer-file";
import { afterEach, describe, expect, it, vi } from "vitest";
import writeExcelFile from "write-excel-file/node";
import readExcelFile from "read-excel-file/node";
import {
  createTempListSpreadsheet,
  createTempListing,
  matchTempListings,
  tempListSchema,
  toTempPreviewRow,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  readTempListSheet,
  suggestTempColumnMapping,
} from "@/app/(public)/playground/_lib/temp-list-spreadsheet";

afterEach(() => vi.unstubAllGlobals());

describe("temp list matching", () => {
  it("checks 350 rows in ordered API chunks and retries a later failure without changing the source", async () => {
    const listings = Array.from({ length: 350 }, (_, index) => ({
      ...createTempListing(`Flower ${index}`),
      cultivarReferenceId: `reference-${index}`,
    }));
    let fail = true;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_url, options) => {
        const body = JSON.parse(String(options?.body)) as {
          names: string[];
          cultivarReferenceIds: string[];
        };
        expect(body.names.length).toBeLessThanOrEqual(250);
        expect(
          body.names.reduce((total, name) => total + name.length, 0),
        ).toBeLessThanOrEqual(30_000);
        if (body.cultivarReferenceIds[0] === "reference-250" && fail) {
          fail = false;
          return Response.json(
            { error: "Later chunk failed" },
            { status: 503 },
          );
        }
        return Response.json({
          results: body.names.map((name, index) => ({
            inputName: name,
            inputCultivarReferenceId: body.cultivarReferenceIds[index],
            exactMatch: null,
            candidates: [],
          })),
        });
      });
    vi.stubGlobal("fetch", fetchMock);
    const before = JSON.stringify(listings);
    await expect(matchTempListings(listings)).rejects.toThrow(
      "Later chunk failed",
    );
    expect(JSON.stringify(listings)).toBe(before);
    const results = await matchTempListings(listings);
    expect(results.map((row) => row.inputName)).toEqual(
      listings.map((row) => row.name),
    );
    expect(results.map((row) => row.inputCultivarReferenceId)).toEqual(
      listings.map((row) => row.cultivarReferenceId),
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(tempListSchema.parse(listings)).toHaveLength(350);
    const longNames = Array.from({ length: 350 }, (_, index) =>
      createTempListing(`Flower ${index}`.padEnd(160, "x")),
    );
    expect(await matchTempListings(longNames)).toHaveLength(350);
  });
});

describe("temp list spreadsheet", () => {
  describe.each(["csv", "xlsx"])("%s name detection", (extension) => {
    it.each([
      {
        example: "a priced cultivar whose name is Notes",
        rows: [
          ["Daylily", "Price"],
          ["Notes", 8],
          ["Happy Returns", 12.5],
        ],
        header: 0,
        names: ["Notes", "Happy Returns"],
      },
      {
        example:
          "an ID and Daylily sheet with a note label after data has started",
        rows: [
          ["ID", "Daylily"],
          ["row-a", "Happy Returns"],
          ["row-b", "Private Note"],
        ],
        header: 0,
        names: ["Happy Returns", "Private Note"],
      },
      {
        example: "public notes and an ordinary sentence about private notes",
        rows: [
          ["Public Notes", "Daylily"],
          ["See my private notes before dividing.", "Happy Returns"],
        ],
        header: 0,
        names: ["Happy Returns"],
      },
      {
        example: "a preamble with lower-priority aliases",
        rows: [
          ["Inventory", "Daylily"],
          ["Name", "Private note"],
          ["Amber Trial", "Keep two plants"],
        ],
        header: 1,
        names: ["Amber Trial"],
      },
      ...["2026", 1].map((extra) => ({
        example: `an extra column ${extra} beside Name and Private note`,
        rows: [
          ["Inventory", "Daylily"],
          ["Name", "Private note", extra],
          ["Rose", "Keep two for display", 1],
          ["Lily", "Store in garden", 2],
        ],
        header: 1,
        names: ["Rose", "Lily"],
      })),
      ...["Hybridizer", "Private comments"].map((label) => ({
        example: `a Name column beside ${label}`,
        rows: [
          ["Name", label],
          ["Rose", "John Smith"],
          ["Lily", "Anne Jones"],
        ],
        header: 0,
        names: ["Rose", "Lily"],
      })),
      {
        example: "name labels after an alias preamble",
        rows: [
          ["Inventory", "Daylily"],
          ["Name", "Hybridizer"],
          ["Rose", "John Smith"],
          ["Lily", "Anne Jones"],
        ],
        header: 1,
        names: ["Rose", "Lily"],
      },
      ...["Notes", "Other"].map((label) => ({
        example: `a cell that says Name under ${label}`,
        rows: [
          ["Daylily", label],
          ["Rose", "Name"],
          ["Lily", "Keep two"],
        ],
        header: 0,
        names: ["Rose", "Lily"],
      })),
      {
        example: "an inventory heading before a single name column",
        rows: [["Inventory"], ["Name"], ["Rose"], ["Lily"]],
        header: 1,
        names: ["Rose", "Lily"],
      },
      {
        example: "a sale heading before the names",
        rows: [
          ["Spring sale", 2026],
          ["Name", "Hybridizer"],
          ["Rose", "John Smith"],
        ],
        header: 1,
        names: ["Rose"],
      },
      {
        example: "a shipping fee above a wider table",
        rows: [
          ["Shipping", "$15"],
          ["Name", "Price", "Private note"],
          ["Ruby", 8, "Keep two for the display bed"],
          ["Gold", 12.5, "Return one division to the donor"],
        ],
        header: 1,
        names: ["Ruby", "Gold"],
      },
      {
        example: "a numeric minimum before a reordered table",
        rows: [
          ["Minimum order", 30],
          ["Price", "Daylily", "Description", "Private note"],
          [8, "Ruby", "Red", "Hold two"],
          [12.5, "Gold", "Yellow", "Keep one"],
        ],
        header: 1,
        names: ["Ruby", "Gold"],
      },
      {
        example: "a cultivar named Name in the first priced row",
        rows: [
          ["Name", 8],
          ["Ruby", 12.5],
        ],
        header: null,
        names: ["Name", "Ruby"],
      },
      {
        example: "a sparse name header",
        rows: [
          ["Name", ""],
          ["Rose", "Keep two for the display bed"],
        ],
        header: 0,
        names: ["Rose"],
      },
      {
        example: "a sparse private note column after a sale heading",
        rows: [
          ["Spring sale", 2026],
          ["", "Private note"],
          ["", "Keep two for the display bed"],
        ],
        header: 1,
        names: null,
      },
      {
        example: "private notes alone after a heading with aliases",
        rows: [
          ["Inventory", "Daylily"],
          ["", "Private note"],
          ["", "Keep two for the display bed"],
        ],
        header: 1,
        names: null,
      },
      {
        example: "the word Name in a later data row",
        rows: [
          ["Rose", 8, "West bed"],
          ["Lily", 12, "Name"],
        ],
        header: null,
        names: ["Rose", "Lily"],
        manual: true,
      },
      {
        example: "a cultivar named Name beside an unlabeled note",
        rows: [
          ["Name", "12,50", "Keep two plants for the north bed"],
          ["Ruby", 8, "Keep one for the donor"],
        ],
        header: null,
        names: ["Name", "Ruby"],
        manual: true,
      },
      {
        example: "an ambiguous price without a header",
        rows: [
          ["Rose", "12.50"],
          ["Lily", "14,50"],
        ],
        header: null,
        names: ["Rose", "Lily"],
      },
      ...["14,50 USD", "€14,50"].map((amount) => ({
        example: `a currency amount ${amount} without a header`,
        rows: [
          ["Rose", "12.50"],
          ["Lily", amount],
        ],
        header: null,
        names: ["Rose", "Lily"],
      })),
      {
        example: "a note label inside a data row",
        rows: [
          ["Amber Trial", "Notes"],
          ["Rose Trial", "Reserve two for the west bed"],
        ],
        header: null,
        names: ["Amber Trial", "Rose Trial"],
      },
      {
        example: "note and name labels in separate data rows",
        rows: [
          ["Amber Trial", "Notes"],
          ["Rose Trial", "Name"],
        ],
        header: null,
        names: ["Amber Trial", "Rose Trial"],
      },
      {
        example: "a single column of names",
        rows: [["Rose"], ["Lily"]],
        header: null,
        names: ["Rose", "Lily"],
      },
      {
        example: "a single Daylily column",
        rows: [["Daylily"], ["Rose"], ["Lily"]],
        header: 0,
        names: ["Rose", "Lily"],
      },
    ])("keeps names in both tools for $example", async (example) => {
      const { rows, header, names } = example;
      vi.stubGlobal("File", NodeFile);
      const data =
        extension === "csv"
          ? createSpreadsheetCsv(rows)
          : new Uint8Array(
              await writeExcelFile([{ sheet: "Sale", data: rows }]).toBuffer(),
            );
      const file = new File([data], `sale.${extension}`);
      const { sheets } = await parseCatalogImportFile(file);
      const sheet = sheets[0]!;
      const headerRowIndex = detectHeaderRow(sheet.rows);
      expect(headerRowIndex).toBe(header);
      const mapping = suggestColumnMapping(sheet.rows, headerRowIndex);
      const tempHeader = detectTempHeader(sheet.rows);
      const tempMapping = suggestTempColumnMapping(sheet, tempHeader);
      if (names === null) {
        for (const columns of [mapping, tempMapping]) {
          expect(columns).toMatchObject({ title: null, privateNote: 1 });
        }
        return;
      }
      if ("manual" in example && example.manual) {
        for (const columns of [mapping, tempMapping]) {
          expect(columns.title).toBeNull();
          columns.title = 0;
        }
      }
      const imported = createCatalogImportRows({
        rows: sheet.rows,
        headerRowIndex,
        mapping,
      });
      expect(imported.map((row) => row.title)).toEqual(names);

      const { listings } = readTempListSheet(sheet, tempHeader, tempMapping);
      expect(listings.map((row) => row.name)).toEqual(names);
    });
  });

  it("keeps data when a later cell contains a name header", () => {
    const sheet = {
      name: "Sale",
      rows: [
        ["Amber Trial", 8, "West bed"],
        ["Rose Trial", 12, "Name"],
      ],
    };
    expect(countTempSheetRows(sheet)).toBe(2);
  });

  it("keeps notes and list names out of the Playground card title", () => {
    const sheet = {
      name: "Sale",
      rows: [
        ["Notes", "Lists", "Daylily", "Description", "Donor"],
        [
          "Keep one plant for division",
          "Spring sale",
          "Amber Trial",
          "Red",
          "Long Valley Gardens",
        ],
      ],
    };
    const header = detectTempHeader(sheet.rows);
    const mapping = suggestTempColumnMapping(sheet, header);
    const { listings } = readTempListSheet(sheet, header, mapping);

    expect(listings).toMatchObject([
      {
        name: "Amber Trial",
        description: "Red",
        privateNote: "Keep one plant for division",
        lists: ["Spring sale"],
      },
    ]);
  });

  it("leaves the Playground name unset for a sheet of notes and lists", () => {
    const sheet = {
      name: "Sale",
      rows: [
        ["Notes", "Lists"],
        ["Bed 3", "Spring sale"],
        ["Bed 4", "Summer sale"],
      ],
    };
    expect(
      suggestTempColumnMapping(sheet, detectTempHeader(sheet.rows)),
    ).toMatchObject({
      title: null,
      privateNote: 0,
      lists: 1,
    });
  });

  it("keeps literal sale names and cultivar links when opened in the original importer", () => {
    const listings = [
      { ...createTempListing("Seedling - 2"), lists: ["Sale", "Row 2"] },
      { ...createTempListing("2026"), cultivarReferenceId: "reference-2" },
    ];
    const { rows } = createTempListSpreadsheet(
      listings.map((listing) => toTempPreviewRow(listing, null)),
    ).sheets[0]!;
    const imported = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: suggestColumnMapping(rows, 0),
      rows,
    });
    expect(imported).toMatchObject([
      { title: "Seedling - 2", sourceCultivarReferenceId: "" },
      { title: "2026", sourceCultivarReferenceId: "reference-2" },
    ]);
    expect(rows[1]![rows[0]!.indexOf("Lists")]).toBe("Sale\nRow 2");
  });

  it("exports restored browser fields without losing decimals, notes, or unlinked entries", async () => {
    const saved = JSON.stringify([
      {
        id: "one",
        name: "Millions of Peaches",
        price: 15.5,
        description: "Peach blooms\nReady to divide",
        privateNote: "East garden — row 2",
        cultivarReferenceId: null,
      },
      {
        id: "two",
        name: "Garden seedling",
        price: 0,
        description: "",
        privateNote: "Keep",
        cultivarReferenceId: null,
      },
    ]);
    const listings = tempListSchema.parse(JSON.parse(saved));
    const spreadsheet = createTempListSpreadsheet(
      listings.map((listing) => toTempPreviewRow(listing, null)),
    );
    const buffer = await writeExcelFile(
      spreadsheet.sheets.map((sheet) => ({
        sheet: sheet.name,
        data: sheet.rows,
      })),
    ).toBuffer();
    const output = await readExcelFile(buffer);
    expect(output[0]?.data).toHaveLength(3);
    expect(output[0]?.data[1]?.slice(0, 5)).toEqual([
      "Millions of Peaches",
      15.5,
      "Peach blooms\nReady to divide",
      "East garden — row 2",
      null,
    ]);
    expect(output[0]?.data[2]?.slice(0, 5)).toEqual([
      "Garden seedling",
      0,
      null,
      "Keep",
      null,
    ]);
  });
});

describe("Playground prices", () => {
  it("accepts commas only as thousands separators in prices", () => {
    expect(parsePriceValue("1,250")).toEqual({ price: 1250, warning: null });
    expect(parsePriceValue("$1,250.50")).toEqual({
      price: 1250.5,
      warning: null,
    });
    for (const value of ["12,50", "12,345,67", "12.50,000", "1,,250"]) {
      expect(parsePriceValue(value)).toEqual({
        price: null,
        warning: "Price is unclear. Use commas only as thousands separators.",
      });
    }
  });

  it("keeps zero and decimal prices and treats not-for-sale prices as blank", () => {
    expect(parsePriceValue("0")).toMatchObject({ price: 0, warning: null });
    expect(parsePriceValue("$12.50")).toMatchObject({
      price: 12.5,
      warning: null,
    });
    expect(parsePriceValue("NFS")).toMatchObject({
      price: null,
      warning: null,
    });
  });
});
