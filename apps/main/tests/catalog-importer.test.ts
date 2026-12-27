import { describe, expect, it } from "vitest";
import {
  createPlaygroundImportDraft,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  createTempListing,
  toTempPreviewRow,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  applyAutomaticCultivarMatches,
  assignCatalogImportDuplicateGroups,
  createCatalogCleanSpreadsheet,
  createCatalogEnrichedSpreadsheet,
  createCatalogImportRows,
  createCatalogImportSampleSpreadsheet,
  createCatalogImportTemplateCsv,
  detectHeaderRow,
  getAutomaticCultivarMatch,
  getCatalogImportMappedColumnLabel,
  getCatalogImportOrderedColumnIndexes,
  getCatalogImportRowDisposition,
  getCatalogImportState,
  getSourceColumns,
  suggestColumnMapping,
  usesPrivateNoteAsTitle,
  prepareCatalogImportListing,
  type CatalogImportRow,
  type CultivarMatchCandidate,
  type SpreadsheetCell,
} from "@/lib/catalog-importer";
import { getCultivarMatchConfidence } from "@/lib/cultivar-match-score";
import { getCatalogImporterSubmissionSample } from "@/lib/catalog-importer-submission-sample";

describe("catalog importer normalization", () => {
  it.each([
    ["Inventory", "Daylily"],
    ["Spring Inventory", "Daylily"],
    ["Spring sale", "Name"],
    ["Spring sale", "Cultivar name"],
  ])(
    "requires a name choice when %s, %s conflicts with a private header",
    (banner, title) => {
      const rows = [
        [banner, title],
        ["Selection", "Private note"],
        ["Happy Returns", "Hold two for our customer"],
      ];
      const header = detectHeaderRow(rows);
      const mapping = suggestColumnMapping(rows, header);
      expect(mapping.title).toBeNull();
      for (const savedHeader of [null, 0, 1]) {
        expect(
          usesPrivateNoteAsTitle(
            { ...mapping, title: 1, privateNote: null },
            { name: "Sale", rows },
            savedHeader,
          ),
        ).toBe(true);
      }
      expect(suggestColumnMapping(rows, 1)).toMatchObject({
        title: 0,
        privateNote: 1,
      });
    },
  );

  it.each([
    [
      ["Daylily", "Price"],
      ["Notes", 8],
    ],
    [
      ["Daylily", "Private note"],
      ["Happy Returns", "Happy Returns"],
    ],
    [
      ["Daylily", "Public Notes"],
      ["Happy Returns", "Private note"],
    ],
    [
      ["Daylily", "Notes"],
      ["Happy Returns", "Hold two for our customer"],
    ],
  ])("does not flag a clean title under %j", (header, listing) => {
    const sheet = { name: "Sale", rows: [header, listing] };
    const mapping = suggestColumnMapping(sheet.rows, 0);
    expect(mapping.title).toBe(0);
    expect(usesPrivateNoteAsTitle(mapping, sheet, 0)).toBe(false);
  });

  it("maps unique canonical seller columns without dropping their data", () => {
    const rows: SpreadsheetCell[][] = [
      ["Cultivar", "Price", "Description", "Private Note"],
      ["A.W. Shucks", 25, "Purple bloom", "Back garden"],
    ];

    expect(suggestColumnMapping(rows, 0)).toEqual({
      cultivarReferenceId: null,
      description: 2,
      price: 1,
      privateNote: 3,
      title: 0,
    });
  });

  it("keeps Daylily names and private notes separate in the prepared file", () => {
    const rows = [
      ["Daylily", "Price", "Private note"],
      ["Amber Trial", 8, "Hold two for the display bed"],
      ["Rose Trial", 12, "Keep one plant for division in June"],
    ];
    const headerRowIndex = detectHeaderRow(rows);
    const mapping = suggestColumnMapping(rows, headerRowIndex);
    const prepared = createCatalogCleanSpreadsheet({
      matchedRows: createCatalogImportRows({ headerRowIndex, mapping, rows }),
      parsedSpreadsheet: {
        fileName: "sale.csv",
        sheets: [{ name: "CSV", rows }],
      },
    });

    expect(
      prepared.sheets[0]?.rows.slice(1).map((row) => row.slice(0, 4)),
    ).toEqual([
      ["Amber Trial", 8, "", "Hold two for the display bed"],
      ["Rose Trial", 12, "", "Keep one plant for division in June"],
    ]);
  });

  it.each([
    "Notes",
    "Private notes",
    "Private note",
    "private_note",
    "PrivateNote",
    "private-note",
  ])("excludes %s when inferring a custom name column", (label) => {
    const rows = [
      ["Spring offerings"],
      [label, "Selection"],
      ["Keep this in the north bed", "Amber Trial"],
      ["Divide after the spring sale", "Rose Trial"],
    ];
    const headerRowIndex = detectHeaderRow(rows);
    expect(headerRowIndex).toBe(1);
    expect(suggestColumnMapping(rows, headerRowIndex)).toMatchObject({
      title: 1,
      description: null,
    });
  });

  it("recognizes a reordered Daylily name column without other known headers", () => {
    const rows = [
      ["Donor", "Daylily name"],
      ["Long Valley Gardens", "Amber Trial"],
    ];
    const header = detectHeaderRow(rows);
    expect(header).toBe(0);
    expect(suggestColumnMapping(rows, header).title).toBe(1);
  });

  it("excludes a possible note column when the other header is unknown", () => {
    const rows = [
      ["Spring offerings"],
      ["Notes", "Our flower label"],
      ["Reserve two for the display bed", "Rose"],
      ["Keep a division for the west bed", "Lily"],
    ];
    expect(suggestColumnMapping(rows, detectHeaderRow(rows)).title).toBe(1);
  });

  it("leaves the name unset for a single private column", () => {
    const rows = [["Private note"], ["Reserve two divisions"]];
    expect(suggestColumnMapping(rows, detectHeaderRow(rows))).toMatchObject({
      privateNote: 0,
      title: null,
    });
  });

  it("keeps private columns out of name suggestions across blank cells", () => {
    const rows = [
      ["Handling", "$8"],
      ["", "", "Private note"],
      ["", "", "Keep two for the display bed"],
      ["", "", "Hold one for the donor"],
    ];
    expect(suggestColumnMapping(rows, null).title).toBeNull();
  });

  it("does not suggest a private comments column for missing names", () => {
    const rows = [
      ["Price", "Private comments"],
      [8, "Keep two for the display bed"],
      [12, "Divide in June"],
    ];
    expect(suggestColumnMapping(rows, detectHeaderRow(rows)).title).toBeNull();
  });

  it("prefers established name and private note headers over aliases", () => {
    const rows = [
      [
        "Daylily",
        "Daylily name",
        "Name",
        "Notes",
        "PrivateNote",
        "Private note",
      ],
      ["Extra", "Alternate", "Amber Trial", "Bed 3", "North", "Keep two"],
    ];
    expect(suggestColumnMapping(rows, detectHeaderRow(rows))).toMatchObject({
      title: 2,
      privateNote: 5,
    });
  });

  it.each([
    ["Daylily", 8, "Notes"],
    ["Amber Trial", "$1,250.50", "Notes"],
    ["Name", "12,50", "West bed"],
  ])("keeps a first data row that starts with %s", (name, price, note) => {
    const rows = [
      [name, price, note],
      ["Rose Trial", 12, "East bed"],
    ];
    expect(detectHeaderRow(rows)).toBeNull();
  });

  it("requires a name choice when only other fields are present", () => {
    const rows = [
      ["Description", "Notes", "Cultivar reference ID", "Private note"],
      ["Red", "West bed", "id-1", "Keep one plant for division"],
    ];
    const mapping = suggestColumnMapping(rows, detectHeaderRow(rows));
    expect(mapping).toMatchObject({
      title: null,
      description: 0,
      privateNote: 3,
    });
  });

  it("uses catalog field names for mapped spreadsheet columns", () => {
    const mapping = {
      cultivarReferenceId: 5,
      description: 2,
      price: 1,
      privateNote: 3,
      title: 0,
    };

    expect(
      Array.from({ length: 6 }, (_, columnIndex) =>
        getCatalogImportMappedColumnLabel(mapping, columnIndex),
      ),
    ).toEqual([
      "Name",
      "Price",
      "Description",
      "Private Note",
      null,
      "Daylily Catalog ID",
    ]);
    expect(getCatalogImportMappedColumnLabel(mapping, 6)).toBeNull();
  });

  it("orders the name and other mapped columns before unmapped columns", () => {
    expect(
      getCatalogImportOrderedColumnIndexes(
        {
          cultivarReferenceId: 5,
          description: 0,
          price: 1,
          privateNote: null,
          title: 3,
        },
        [0, 1, 2, 3, 4, 5],
      ),
    ).toEqual([3, 1, 0, 5, 2, 4]);
  });

  it("limits quiet-launch logging to the first six nonempty rows", () => {
    const sample = getCatalogImporterSubmissionSample({
      headerRowIndex: 0,
      importId: "123e4567-e89b-42d3-a456-426614174000",
      mapping: {
        cultivarReferenceId: null,
        description: 2,
        price: 1,
        privateNote: null,
        title: 0,
      },
      parsedSpreadsheet: {
        fileName: "seller-list.xlsx",
        sheets: [
          {
            name: "Inventory",
            rows: [
              ["name", "price", "description"],
              ...Array.from({ length: 7 }, (_, index) => [
                `Daylily ${index + 1}`,
                index + 10,
                `Description ${index + 1}`,
              ]),
            ],
          },
        ],
      },
      resultCounts: {
        issueCount: 1,
        matchedCount: 4,
        readyCount: 3,
        reviewCount: 2,
        rowCount: 7,
        warningCount: 1,
      },
      selectedSheetIndex: 0,
    });

    expect(sample).toMatchObject({
      rows: [
        {
          cells: ["name", "price", "description"],
          rowNumber: 1,
        },
        {
          cells: ["Daylily 1", "10", "Description 1"],
          rowNumber: 2,
        },
        {
          cells: ["Daylily 2", "11", "Description 2"],
          rowNumber: 3,
        },
        {
          cells: ["Daylily 3", "12", "Description 3"],
          rowNumber: 4,
        },
        {
          cells: ["Daylily 4", "13", "Description 4"],
          rowNumber: 5,
        },
        {
          cells: ["Daylily 5", "14", "Description 5"],
          rowNumber: 6,
        },
      ],
      source: "upload",
    });
  });

  it("infers a headerless name-location-price sheet and removes inventory suffixes", () => {
    const rows: SpreadsheetCell[][] = [
      [" ", " ", " "],
      ["50,000 WATTS - 2", "H R18", 35],
      ["A MEMORY OF ERNEST YEARWOOD - 8", "A R9", 25],
      ["50,000 WATTS - 4", "H R19", "0/$10"],
    ];
    const headerRowIndex = detectHeaderRow(rows);
    const columns = getSourceColumns(rows, headerRowIndex);
    const mapping = suggestColumnMapping(rows, headerRowIndex, columns);
    const importedRows = createCatalogImportRows({
      headerRowIndex,
      mapping: { ...mapping, price: 2, privateNote: 1 },
      rows,
    });

    expect(headerRowIndex).toBeNull();
    expect(mapping).toMatchObject({
      price: null,
      privateNote: null,
      title: 0,
    });
    expect(importedRows[0]).toMatchObject({
      price: 35,
      privateNote: "H R18",
      sourceRow: 2,
      sourceTitle: "50,000 WATTS - 2",
      title: "50,000 WATTS",
    });
    expect(importedRows[2]).toMatchObject({
      duplicateOfSourceRow: 2,
      price: null,
      priceWarning: "0/$10",
      privateNote: "H R19",
    });
  });

  it("keeps zero and decimal prices while treating not-for-sale markers as blank", () => {
    const importedRows = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: 1,
        privateNote: null,
        title: 0,
      },
      rows: [
        ["name", "price"],
        ["A.W. Shucks", "NFS"],
        ["Abilene Sunrise", "not for sale"],
        ["Aerial Art", 0],
        ["All American Chief", "0.00"],
        ["Always Afternoon", "12.00"],
        ["American Revolution", "12.50"],
        ["Native price", 12.5],
        ["Grouped price", "$1,250.50"],
        ["Bad grouping", "1,23,456"],
        ["Mixed separators", "1.250,50"],
        ["Currency suffix", "14,50 USD"],
      ],
    });

    expect(
      importedRows.map((row) => ({
        price: row.price,
        priceWarning: row.priceWarning,
      })),
    ).toEqual([
      { price: null, priceWarning: null },
      { price: null, priceWarning: null },
      { price: 0, priceWarning: null },
      { price: 0, priceWarning: null },
      { price: 12, priceWarning: null },
      { price: 12.5, priceWarning: null },
      { price: 12.5, priceWarning: null },
      { price: 1250.5, priceWarning: null },
      { price: null, priceWarning: "1,23,456" },
      { price: null, priceWarning: "1.250,50" },
      { price: null, priceWarning: "14,50 USD" },
    ]);
  });

  it("uses one row policy for review, issues, exclusions, and import data", () => {
    const [pendingRow] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: 1,
        privateNote: 2,
        title: 0,
      },
      rows: [
        ["name", "price", "private note"],
        ["Vanguard 2", "trade", "Bed"],
      ],
    });
    expect(pendingRow).toBeDefined();
    expect(getCatalogImportRowDisposition(pendingRow!)).toBe("review");

    const issueRow = {
      ...pendingRow!,
      linkState: "intentionally-unmatched" as const,
    };
    expect(getCatalogImportRowDisposition(issueRow)).toBe("issue");
    expect(prepareCatalogImportListing(issueRow)).toEqual({
      cultivarReferenceId: null,
      description: null,
      price: null,
      privateNote: "Bed\nOriginal price: trade",
      title: "Vanguard 2",
    });

    expect(
      getCatalogImportRowDisposition({
        ...issueRow,
        priceWarning: null,
      }),
    ).toBe("ready");
    expect(
      getCatalogImportRowDisposition({
        ...issueRow,
        outputState: "removed",
      }),
    ).toBe("excluded");
  });

  it("creates a cleaned copy while preserving seller-owned workbook data", () => {
    const header = Array.from<SpreadsheetCell>({ length: 17 }).fill(null);
    header[3] = "Cultivar";
    header[12] = "Description";
    header[13] = "Private note";
    header[14] = "Image URL";
    header[16] = "Price";
    const data = Array.from<SpreadsheetCell>({ length: 17 }).fill(null);
    data[2] = "Seller-owned value";
    data[3] = "  AW SHUCKS  ";
    data[12] = "  Spider,   dark red  ";
    data[13] = "  Back   garden  ";
    data[14] = "https://example.com/daylily image.jpg";
    data[16] = "$25.00";
    const rows = [header, data];
    const headerRowIndex = detectHeaderRow(rows);
    const mapping = suggestColumnMapping(rows, headerRowIndex);
    const importedRows = createCatalogImportRows({
      headerRowIndex,
      mapping: {
        ...mapping,
        description: 12,
        price: 16,
        privateNote: 13,
      },
      rows,
    });
    const matchedRows = importedRows.map((row) => ({
      ...row,
      match: {
        bloomSizeIn: 5,
        bloomSeason: "Midseason",
        color: "Red",
        confidence: 98,
        cultivarReferenceId: "cultivar-1",
        displayName: "A. W. Shucks",
        form: "Spider",
        hybridizer: "Herrington",
        imageAsset: null,
        imageUrl: "https://media.daylilycatalog.com/cultivar-1.jpg",
        listingCount: 2,
        normalizedName: "a. w. shucks",
        ploidy: "Diploid",
        rebloom: true,
        scapeHeightIn: 34,
        year: 2014,
      },
      linkProvenance: "user-confirmed" as const,
      linkState: "linked" as const,
    }));
    const enriched = createCatalogEnrichedSpreadsheet({
      headerRowIndex,
      mapping: {
        ...mapping,
        description: 12,
        price: 16,
        privateNote: 13,
      },
      matchedRows,
      parsedSpreadsheet: {
        fileName: "seller-list.xlsx",
        sheets: [
          { name: "Inventory", rows },
          { name: "Notes", rows: [["Keep this sheet"], ["Seller notes"]] },
        ],
      },
      selectedSheetIndex: 0,
    });

    expect(headerRowIndex).toBe(0);
    expect(mapping).toMatchObject({
      description: 12,
      price: 16,
      title: 3,
    });
    const standardizedHeader = [...header];
    standardizedHeader[3] = "Name";
    standardizedHeader[12] = "Description";
    standardizedHeader[13] = "Private Note";
    standardizedHeader[14] = "Image URL";
    standardizedHeader[16] = "Price";
    expect(enriched.sheets[0]?.rows).toEqual([
      [
        ...standardizedHeader,
        "Daylily Catalog ID",
        "Daylily Catalog Cultivar Name",
        "Daylily Catalog Cultivar URL",
      ],
      [
        null,
        null,
        "Seller-owned value",
        "A. W. Shucks",
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        "Spider,   dark red",
        "Back   garden",
        "https://example.com/daylily image.jpg",
        null,
        25,
        "cultivar-1",
        "A. W. Shucks",
        "https://daylilycatalog.com/cultivar/a~2e-w~2e-shucks",
      ],
    ]);
    expect(enriched.sheets[1]).toEqual({
      name: "Notes",
      rows: [["Keep this sheet"], ["Seller notes"]],
    });
    expect(
      suggestColumnMapping(enriched.sheets[0]!.rows, headerRowIndex),
    ).toMatchObject({
      cultivarReferenceId: header.length,
      title: 3,
    });
    expect(rows[1]).toEqual(data);
  });

  it("clears an invalid source price when the user leaves the repaired price blank", () => {
    const rows: SpreadsheetCell[][] = [
      ["name", "price"],
      ["Aerial Art", "two for $30"],
    ];
    const mapping = {
      cultivarReferenceId: null,
      description: null,
      price: 1,
      privateNote: null,
      title: 0,
    };
    const [importedRow] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping,
      rows,
    });
    const enriched = createCatalogEnrichedSpreadsheet({
      headerRowIndex: 0,
      mapping,
      matchedRows: [
        {
          ...importedRow!,
          price: null,
          priceWarning: null,
        },
      ],
      parsedSpreadsheet: {
        fileName: "seller-list.csv",
        sheets: [{ name: "CSV", rows }],
      },
      selectedSheetIndex: 0,
    });

    expect(enriched.sheets[0]?.rows[1]?.[1]).toBe("");
  });

  it("keeps unresolved seller values and omits only explicitly removed rows", () => {
    const rows: SpreadsheetCell[][] = [
      ["name", "price", "image URL", "seller field"],
      [
        "  Mystery Bloom  ",
        "two for $30",
        "example.com/daylily.jpg",
        "Keep this value",
      ],
      ["Remove Me", 10, "https://example.com/remove.jpg", "Remove this row"],
    ];
    const mapping = {
      cultivarReferenceId: null,
      description: null,
      price: 1,
      privateNote: null,
      title: 0,
    };
    const importedRows = createCatalogImportRows({
      headerRowIndex: 0,
      mapping,
      rows,
    });
    const enriched = createCatalogEnrichedSpreadsheet({
      headerRowIndex: 0,
      mapping,
      matchedRows: importedRows.map((row) =>
        row.sourceRow === 3 ? { ...row, outputState: "removed" as const } : row,
      ),
      parsedSpreadsheet: {
        fileName: "seller-list.csv",
        sheets: [{ name: "CSV", rows }],
      },
      selectedSheetIndex: 0,
    });

    expect(enriched.sheets[0]?.rows).toEqual([
      [
        "Name",
        "Price",
        "image URL",
        "seller field",
        "Daylily Catalog ID",
        "Daylily Catalog Cultivar Name",
        "Daylily Catalog Cultivar URL",
      ],
      [
        "  Mystery Bloom  ",
        "two for $30",
        "example.com/daylily.jpg",
        "Keep this value",
        "",
        "",
        "",
      ],
    ]);
  });

  it("maps every field in the downloadable template", () => {
    const rows: SpreadsheetCell[][] = createCatalogImportTemplateCsv()
      .split(/\r?\n/)
      .map((row) => row.split(","));
    const headerRowIndex = detectHeaderRow(rows);
    const mapping = suggestColumnMapping(rows, headerRowIndex);

    expect(headerRowIndex).toBe(0);
    expect(mapping).toEqual({
      cultivarReferenceId: null,
      description: 2,
      price: 1,
      privateNote: 3,
      title: 0,
    });
  });

  it("provides a ready-to-map sample catalog with review and issue examples", () => {
    const spreadsheet = createCatalogImportSampleSpreadsheet();
    const rows = spreadsheet.sheets[0]?.rows ?? [];
    const headerRowIndex = detectHeaderRow(rows);
    const mapping = suggestColumnMapping(rows, headerRowIndex);
    const importedRows = createCatalogImportRows({
      headerRowIndex,
      mapping,
      rows,
    });

    expect(spreadsheet.fileName).toBe("Sample daylily catalog.csv");
    expect(mapping).toEqual({
      cultivarReferenceId: null,
      description: 2,
      price: 1,
      privateNote: 3,
      title: 0,
    });
    expect(importedRows).toHaveLength(10);
    expect(importedRows.some((row) => row.title === "Vanguard 2")).toBe(true);
    expect(importedRows.some((row) => row.priceWarning !== null)).toBe(true);
    expect(importedRows.some((row) => row.duplicateOfSourceRow !== null)).toBe(
      true,
    );
  });

  it.each(["Daylily Catalog ID", "cultivarReferenceId"])(
    "restores mappings from the %s column when an enriched template is uploaded again",
    (idHeader) => {
      const rows: SpreadsheetCell[][] = [
        [
          "name",
          "price",
          "description",
          "private note",
          "image url",
          idHeader,
          "Daylily Catalog Cultivar Name",
          "Daylily Catalog Cultivar URL",
        ],
        [
          "Stella de Oro",
          12,
          "Golden yellow",
          "Front garden",
          "",
          "cultivar-1",
          "Stella de Oro",
          "https://daylilycatalog.com/cultivar/stella-de-oro",
        ],
      ];

      expect(suggestColumnMapping(rows, 0)).toEqual({
        cultivarReferenceId: 5,
        description: 2,
        price: 1,
        privateNote: 3,
        title: 0,
      });
    },
  );

  it("renames legacy enrichment columns instead of appending duplicates", () => {
    const rows: SpreadsheetCell[][] = [
      ["name", "cultivarReferenceId", "registeredCultivarName", "cultivarUrl"],
      [
        "A.W. Shucks",
        "cultivar-1",
        "Old display name",
        "https://example.com/old",
      ],
    ];
    const mapping = suggestColumnMapping(rows, 0);
    const [row] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping,
      rows,
    });
    const match = {
      bloomSizeIn: null,
      bloomSeason: null,
      color: null,
      confidence: 100,
      cultivarReferenceId: "cultivar-1",
      displayName: "A.W. Shucks",
      form: null,
      hybridizer: null,
      imageAsset: null,
      imageUrl: null,
      listingCount: 0,
      normalizedName: "a. w. shucks",
      ploidy: null,
      rebloom: null,
      scapeHeightIn: null,
      year: null,
    };

    const enriched = createCatalogEnrichedSpreadsheet({
      headerRowIndex: 0,
      mapping,
      matchedRows: [
        {
          ...row!,
          linkProvenance: "saved-id",
          linkState: "linked",
          match,
        },
      ],
      parsedSpreadsheet: {
        fileName: "catalog.xlsx",
        sheets: [{ name: "Catalog", rows }],
      },
      selectedSheetIndex: 0,
    });

    expect(enriched.sheets[0]?.rows).toEqual([
      [
        "Name",
        "Daylily Catalog ID",
        "Daylily Catalog Cultivar Name",
        "Daylily Catalog Cultivar URL",
      ],
      [
        "A.W. Shucks",
        "cultivar-1",
        "A.W. Shucks",
        "https://daylilycatalog.com/cultivar/a~2e-w~2e-shucks",
      ],
    ]);
  });

  it("does not mistake a labeled registration year for a listing price", () => {
    const rows: SpreadsheetCell[][] = [
      ["CULTIVAR", "ABBR", "BREEDER", "YEAR", "PEDIGREE"],
      ["Aaron's Giggles", "AG", "Herr", 2013, "Roger Herr x Bella Sera"],
      [
        "Absolute Treasure",
        "AT",
        "Stamile",
        1997,
        "Chance Encounter x Seedling",
      ],
    ];
    const headerRowIndex = detectHeaderRow(rows);
    const mapping = suggestColumnMapping(rows, headerRowIndex);

    expect(headerRowIndex).toBe(0);
    expect(mapping).toMatchObject({
      price: null,
      privateNote: null,
      title: 0,
    });
  });

  it("gives useful confidence to punctuation differences and common typos", () => {
    expect(getCultivarMatchConfidence("AW Shucks", "A.W. Shucks")).toBe(98);
    expect(
      getCultivarMatchConfidence("Adentures in Oz", "Adventures in Oz"),
    ).toBeGreaterThanOrEqual(90);
    expect(
      getCultivarMatchConfidence("Alexa Kathyrn", "Alexa Kathryn"),
    ).toBeGreaterThanOrEqual(90);
  });

  it("automatically links only one candidate over 90 percent", () => {
    const candidate = {
      bloomSizeIn: null,
      bloomSeason: null,
      color: null,
      confidence: 96,
      cultivarReferenceId: "cultivar-1",
      displayName: "A Memory of Earnest Yearwood",
      form: null,
      hybridizer: null,
      imageAsset: null,
      imageUrl: null,
      listingCount: 0,
      normalizedName: "a memory of earnest yearwood",
      ploidy: null,
      rebloom: null,
      scapeHeightIn: null,
      year: null,
    };

    expect(
      getAutomaticCultivarMatch({
        candidates: [candidate],
        exactMatch: null,
        inputName: "A Memory of Ernest Yearwood",
        normalizedInput: "a memory of ernest yearwood",
      }),
    ).toBe(candidate);
    expect(
      getAutomaticCultivarMatch({
        candidates: [
          candidate,
          {
            ...candidate,
            confidence: 93,
            cultivarReferenceId: "cultivar-2",
          },
        ],
        exactMatch: null,
        inputName: "Ambiguous",
        normalizedInput: "ambiguous",
      }),
    ).toBeNull();
    expect(
      getAutomaticCultivarMatch({
        candidates: [{ ...candidate, confidence: 90 }],
        exactMatch: null,
        inputName: "Borderline",
        normalizedInput: "borderline",
      }),
    ).toBeNull();
  });

  const awShucks = {
    bloomSizeIn: null,
    bloomSeason: null,
    color: null,
    confidence: 100,
    cultivarReferenceId: "cultivar-aw-shucks",
    displayName: "A.W. Shucks",
    form: null,
    hybridizer: null,
    imageAsset: null,
    imageUrl: null,
    listingCount: 0,
    normalizedName: "a.w. shucks",
    ploidy: null,
    rebloom: null,
    scapeHeightIn: null,
    year: null,
  };

  function playgroundRow(
    name: string,
    match: CultivarMatchCandidate | null = null,
  ) {
    const listing = createTempListing(name);
    listing.cultivarReferenceId = match?.cultivarReferenceId ?? null;
    return toTempPreviewRow(listing, match);
  }

  function duplicateSources(rows: CatalogImportRow[]) {
    return rows.map((row) => row.duplicateOfSourceRow);
  }

  it.each([true, false])(
    "flags mixed links across Playground batches before saving (linked first %s)",
    (linkedFirst) => {
      const linked = playgroundRow("Spring Sale", awShucks);
      const unlinked = playgroundRow("spring  sale");
      const selection = selectPlaygroundListingsForImport([
        ...Array.from({ length: 99 }, (_, i) => playgroundRow(`Flower ${i}`)),
        ...(linkedFirst ? [linked, unlinked] : [unlinked, linked]),
      ]);
      expect(selection.duplicates).toBe(1);
      const pair =
        createPlaygroundImportDraft(selection).matchedRows!.slice(-2);
      expect(duplicateSources(pair)).toEqual([null, 101]);
      expect(pair.map(getCatalogImportRowDisposition)).toEqual([
        "ready",
        "issue",
      ]);
      const kept = assignCatalogImportDuplicateGroups(
        pair.map((row) => ({ ...row, duplicateAccepted: true })),
      );
      expect(duplicateSources(kept)).toEqual([null, null]);
      expect(kept.map(getCatalogImportRowDisposition)).toEqual([
        "ready",
        "ready",
      ]);
    },
  );

  it("keeps aliases grouped by cultivar ID after removing a shared unlinked sale name", () => {
    const other = { ...awShucks, cultivarReferenceId: "other" };
    const selection = selectPlaygroundListingsForImport([
      playgroundRow("Alias", awShucks),
      playgroundRow("Sale", awShucks),
      playgroundRow("Sale", other),
      playgroundRow("Sale"),
    ]);
    const rows = createPlaygroundImportDraft(selection).matchedRows!;
    expect(duplicateSources(rows)).toEqual([null, 2, 2, 2]);
    const removed = assignCatalogImportDuplicateGroups(
      rows.map((row) => (row.match ? row : { ...row, outputState: "removed" })),
    );
    expect(duplicateSources(removed)).toEqual([null, 2, null, null]);
  });

  it("checks the prepared name of a linked spreadsheet row", () => {
    const sheet = [["Name"], ["Alias"], [awShucks.displayName], ["Alias"]];
    const rows = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: suggestColumnMapping(sheet, 0),
      rows: sheet,
    });
    const grouped = assignCatalogImportDuplicateGroups([
      { ...rows[0]!, match: awShucks },
      ...rows.slice(1),
    ]);
    expect(duplicateSources(grouped)).toEqual([null, 2, null]);
  });

  it("derives listing, link, review, issue, and unique-cultivar counts once", () => {
    const rows = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: 1,
        privateNote: null,
        title: 0,
      },
      rows: [
        ["name", "price"],
        ["Linked one", 10],
        ["Linked duplicate", 12],
        ["Needs review", 14],
        ["Intentionally unmatched", 16],
        ["Price issue", "two for $30"],
        ["Removed listing", 20],
        ["2023", ""],
      ],
    });
    const match = {
      awardNames: "Award of Merit",
      bloomSizeIn: null,
      bloomSeason: null,
      color: "Red",
      confidence: 100,
      cultivarReferenceId: "cultivar-1",
      displayName: "Linked cultivar",
      form: null,
      hybridizer: "Example",
      imageAsset: null,
      imageUrl: "https://example.com/reference.jpg",
      listingCount: 0,
      normalizedName: "linked cultivar",
      ploidy: null,
      rebloom: null,
      scapeHeightIn: null,
      year: 2017,
    };
    const state = getCatalogImportState(
      assignCatalogImportDuplicateGroups(
        rows.map((row, index) => {
          if (index < 2) {
            return {
              ...row,
              linkProvenance:
                index === 0
                  ? ("exact-name" as const)
                  : ("user-confirmed" as const),
              linkState: "linked" as const,
              match,
            };
          }
          if (index === 3) {
            return {
              ...row,
              linkState: "intentionally-unmatched" as const,
            };
          }
          if (index === 5) {
            return { ...row, outputState: "removed" as const };
          }
          return row;
        }),
      ),
      8,
    );

    expect(state.counts).toMatchObject({
      detectedListingCount: 6,
      duplicateGroupCount: 1,
      includedListingCount: 5,
      intentionallyUnmatchedCount: 1,
      issueCount: 1,
      linkedListingCount: 2,
      pendingCultivarDecisionCount: 2,
      priceIssueCount: 1,
      requiredDataDecisionCount: 1,
      reviewQueueCount: 2,
      sourceRowCount: 8,
      uniqueCultivarCount: 1,
      warningCount: 1,
    });
    expect(state.enrichment).toEqual({
      awardWinningCultivarCount: 1,
      hybridizerCount: 1,
      referencePhotoListingCount: 2,
      registrationYearMax: 2017,
      registrationYearMin: 2017,
      searchableAttributeCount: 4,
    });
    expect(state.sourceRows).toHaveLength(7);
    expect(state.detectedRows).toHaveLength(6);
    expect(state.includedRows).toHaveLength(5);
    expect(state.requiredDataDecisionRows).toHaveLength(1);
    expect(state.warningRows).toHaveLength(1);
    expect(state.reviewRows.map((row) => row.title)).toEqual([
      "Needs review",
      "Price issue",
    ]);
  });

  it("keeps the best candidate for rows that still need review", () => {
    const [row] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: null,
        privateNote: null,
        title: 0,
      },
      rows: [["name"], ["Vanguard 2"]],
    });
    const suggestion = {
      bloomSizeIn: null,
      bloomSeason: null,
      color: null,
      confidence: 82,
      cultivarReferenceId: "cultivar-vanguard",
      displayName: "Vanguard",
      form: null,
      hybridizer: null,
      imageAsset: null,
      imageUrl: null,
      listingCount: 0,
      normalizedName: "vanguard",
      ploidy: null,
      rebloom: null,
      scapeHeightIn: null,
      year: null,
    };

    expect(
      applyAutomaticCultivarMatches({
        automaticMatches: new Map(),
        rows: [row!],
        suggestedMatches: new Map([["vanguard 2", suggestion]]),
      }),
    ).toMatchObject([
      {
        linkState: "pending",
        match: null,
        suggestedMatch: {
          confidence: 82,
          cultivarReferenceId: "cultivar-vanguard",
        },
      },
    ]);
  });

  it("reviews the strongest potential matches before rows without candidates", () => {
    const rows = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: null,
        privateNote: null,
        title: 0,
      },
      rows: [
        ["name"],
        ["Custom seedling"],
        ["Possible match"],
        ["Strong match"],
      ],
    });
    const candidate = {
      bloomSizeIn: null,
      bloomSeason: null,
      color: null,
      cultivarReferenceId: "cultivar-example",
      displayName: "Example",
      form: null,
      hybridizer: null,
      imageAsset: null,
      imageUrl: null,
      listingCount: 0,
      normalizedName: "example",
      ploidy: null,
      rebloom: null,
      scapeHeightIn: null,
      year: null,
    };
    const state = getCatalogImportState(
      rows.map((row, index) => ({
        ...row,
        suggestedMatch:
          index === 1
            ? { ...candidate, confidence: 61 }
            : index === 2
              ? { ...candidate, confidence: 88 }
              : null,
      })),
    );

    expect(
      state.reviewRows.map((row) => [
        row.title,
        row.suggestedMatch?.confidence ?? null,
      ]),
    ).toEqual([
      ["Strong match", 88],
      ["Possible match", 61],
      ["Custom seedling", null],
    ]);
  });

  it("restores a saved cultivar reference ID before matching by name", () => {
    const rows: SpreadsheetCell[][] = [
      ["name", "Daylily Catalog ID"],
      ["A seller spelling", "cultivar-saved"],
    ];
    const mapping = suggestColumnMapping(rows, 0);
    const [row] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping,
      rows,
    });
    const savedMatch = {
      bloomSizeIn: null,
      bloomSeason: null,
      color: null,
      confidence: 100,
      cultivarReferenceId: "cultivar-saved",
      displayName: "Registered Name",
      form: null,
      hybridizer: null,
      imageAsset: null,
      imageUrl: null,
      listingCount: 0,
      normalizedName: "registered name",
      ploidy: null,
      rebloom: null,
      scapeHeightIn: null,
      year: null,
    };

    expect(mapping.cultivarReferenceId).toBe(1);
    const [restoredRow] = applyAutomaticCultivarMatches({
      automaticMatches: new Map(),
      cultivarReferenceMatches: new Map([["cultivar-saved", savedMatch]]),
      rows: [row!],
    });

    expect([restoredRow]).toMatchObject([
      {
        cultivarReferenceIdWarning: null,
        linkProvenance: "saved-id",
        linkState: "linked",
        match: {
          cultivarReferenceId: "cultivar-saved",
          displayName: "Registered Name",
        },
        sourceCultivarReferenceId: "cultivar-saved",
      },
    ]);
    expect(getCatalogImportState([restoredRow!]).counts).toMatchObject({
      linkedListingCount: 1,
      pendingCultivarDecisionCount: 0,
      uniqueCultivarCount: 1,
    });
  });

  it("does not queue excluded rows for cultivar or data review", () => {
    const rows = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: 1,
        privateNote: null,
        title: 0,
      },
      rows: [
        ["name", "price"],
        ["Pending name", 10],
        ["Invalid price", "trade"],
      ],
    }).map((row) => ({ ...row, outputState: "removed" as const }));

    const state = getCatalogImportState(rows, 3);

    expect(state.reviewRows).toHaveLength(0);
    expect(state.requiredDataDecisionRows).toHaveLength(0);
    expect(state.warningRows).toHaveLength(0);
    expect(state.counts).toMatchObject({
      includedListingCount: 0,
      issueCount: 0,
      reviewQueueCount: 0,
      warningCount: 0,
    });
  });

  it("flags an unknown saved cultivar ID instead of replacing it by name", () => {
    const [row] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: 1,
        description: null,
        price: null,
        privateNote: null,
        title: 0,
      },
      rows: [
        ["name", "cultivarReferenceId"],
        ["A.W. Shucks", "missing-id"],
      ],
    });

    const [invalidIdRow] = applyAutomaticCultivarMatches({
      automaticMatches: new Map([
        [
          "a w shucks",
          {
            bloomSizeIn: null,
            bloomSeason: null,
            color: null,
            confidence: 100,
            cultivarReferenceId: "different-id",
            displayName: "A.W. Shucks",
            form: null,
            hybridizer: null,
            imageAsset: null,
            imageUrl: null,
            listingCount: 0,
            normalizedName: "a w shucks",
            ploidy: null,
            rebloom: null,
            scapeHeightIn: null,
            year: null,
          },
        ],
      ]),
      invalidCultivarReferenceIds: new Set(["missing-id"]),
      rows: [row!],
    });

    expect([invalidIdRow]).toMatchObject([
      {
        cultivarReferenceIdWarning: "missing-id",
        linkState: "pending",
        match: null,
      },
    ]);
    expect(getCatalogImportState([invalidIdRow!]).counts).toMatchObject({
      pendingCultivarDecisionCount: 1,
      reviewQueueCount: 0,
      savedIdIssueCount: 1,
    });
  });

  it("clears an unknown saved cultivar ID from prepared identity fields", () => {
    const rows: SpreadsheetCell[][] = [
      ["name", "Daylily Catalog ID"],
      ["A.W. Shucks", "missing-id"],
    ];
    const mapping = suggestColumnMapping(rows, 0);
    const [row] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping,
      rows,
    });
    const [unresolvedRow] = applyAutomaticCultivarMatches({
      automaticMatches: new Map(),
      invalidCultivarReferenceIds: new Set(["missing-id"]),
      rows: [row!],
    });

    const enriched = createCatalogEnrichedSpreadsheet({
      headerRowIndex: 0,
      mapping,
      matchedRows: [unresolvedRow!],
      parsedSpreadsheet: {
        fileName: "catalog.xlsx",
        sheets: [{ name: "Catalog", rows }],
      },
      selectedSheetIndex: 0,
    });

    expect(enriched.sheets[0]?.rows[1]?.[1]).toBe("");
  });

  it("offers a clean catalog and a full enriched original from the same decisions", () => {
    const sourceRows: SpreadsheetCell[][] = [
      ["plant", "cost", "seller notes", "unrelated", null, "", null],
      ["VANGUARD", "two for $30", "Front table", "keep me", null, "", null],
      [
        "VANGUARD backup",
        "12",
        "Duplicate tray",
        "also keep me",
        null,
        "",
        null,
      ],
    ];
    const mapping = {
      cultivarReferenceId: null,
      description: null,
      price: 1,
      privateNote: 2,
      title: 0,
    };
    const [linked, excluded] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping,
      rows: sourceRows,
    });
    const match = {
      awardNames: null,
      bloomSizeIn: null,
      bloomSeason: null,
      color: null,
      confidence: 100,
      cultivarReferenceId: "cultivar-vanguard",
      displayName: "Vanguard",
      form: null,
      hybridizer: "Stamile",
      imageAsset: null,
      imageUrl: null,
      listingCount: 1,
      normalizedName: "vanguard",
      ploidy: null,
      rebloom: null,
      scapeHeightIn: null,
      year: 2017,
    };
    const matchedRows = [
      {
        ...linked!,
        match,
        price: 15,
        priceWarning: null,
        linkProvenance: "user-confirmed" as const,
        linkState: "linked" as const,
      },
      { ...excluded!, outputState: "removed" as const },
    ];
    const parsedSpreadsheet = {
      fileName: "seller-list.xlsx",
      sheets: [
        { name: "Inventory", rows: sourceRows },
        { name: "Notes", rows: [["Keep this sheet exactly"]] },
      ],
    };

    const clean = createCatalogCleanSpreadsheet({
      matchedRows,
      parsedSpreadsheet,
    });
    const enriched = createCatalogEnrichedSpreadsheet({
      headerRowIndex: 0,
      mapping,
      matchedRows,
      parsedSpreadsheet,
      retainExcludedRows: true,
      selectedSheetIndex: 0,
    });

    expect(clean.sheets).toEqual([
      {
        name: "Catalog",
        rows: [
          [
            "Name",
            "Price",
            "Description",
            "Private Note",
            "Daylily Catalog ID",
            "Daylily Catalog Cultivar Name",
            "Daylily Catalog Cultivar URL",
          ],
          [
            "Vanguard",
            15,
            "",
            "Front table",
            "cultivar-vanguard",
            "Vanguard",
            "https://daylilycatalog.com/cultivar/vanguard",
          ],
        ],
      },
    ]);
    expect(enriched.sheets[0]?.rows[0]).toEqual([
      "Name",
      "Price",
      "Private Note",
      "unrelated",
      "Daylily Catalog ID",
      "Daylily Catalog Cultivar Name",
      "Daylily Catalog Cultivar URL",
    ]);
    expect(enriched.sheets[0]?.rows[1]).toEqual([
      "Vanguard",
      15,
      "Front table",
      "keep me",
      "cultivar-vanguard",
      "Vanguard",
      "https://daylilycatalog.com/cultivar/vanguard",
    ]);
    expect(enriched.sheets[0]?.rows[2]?.slice(0, 4)).toEqual([
      "VANGUARD backup",
      "12",
      "Duplicate tray",
      "also keep me",
    ]);
    expect(enriched.sheets[1]?.rows).toEqual([["Keep this sheet exactly"]]);
  });
});
