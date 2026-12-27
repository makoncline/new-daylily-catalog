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
  getCatalogImportRowDisposition,
  suggestColumnMapping,
} from "@/lib/catalog-importer";
import { getDistinctOffers } from "@/lib/catalog-import-duplicates";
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
  addReviewedFlowers,
  matchReviewListings,
} from "@/app/(public)/playground/_lib/temp-list-review";
import {
  createPlaygroundImportDraft,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  readTempListSheet,
  suggestTempColumnMapping,
} from "@/app/(public)/playground/_lib/temp-list-spreadsheet";

afterEach(() => vi.unstubAllGlobals());

describe("adding prices after trying an example", () => {
  const flower = {
    ...createTempListing("Happy Returns"),
    cultivarReferenceId: "happy-returns",
  };
  const example = { ...flower, fromExample: true as const };
  const offer = {
    ...flower,
    id: "offer",
    price: 19.5,
    description: "Double fan",
    privateNote: "East bed",
    lists: ["Spring sale"],
    extraFields: [{ label: "Code", value: "HR-2" }],
  };
  const other = createTempListing("Seedling A");

  it("uses the grower's details and keeps the example's ID after a reload", () => {
    const saved = tempListSchema.parse([example]);
    expect(addReviewedFlowers(saved, [other, offer])).toEqual([
      { ...offer, id: example.id },
      other,
    ]);
    expect(saved).toEqual([example]);
    expect(addReviewedFlowers(saved, [{ ...offer, price: 0 }])).toEqual([
      { ...offer, id: example.id, price: 0 },
    ]);
  });

  it("offers Keep both for two fan sizes after an example", async () => {
    const sheet = {
      name: "Sale",
      rows: [
        ["Name", "Price", "Description"],
        ["Happy Returns", 8, "Single fan"],
        ["Happy Returns", 12, "Double fan"],
      ],
    };
    const { listings } = readTempListSheet(
      sheet,
      0,
      suggestTempColumnMapping(sheet, 0),
    );
    vi.stubGlobal("fetch", async () =>
      Response.json({
        results: listings.map(({ name }) => ({
          exactMatch: {
            displayName: name,
            cultivarReferenceId: example.cultivarReferenceId,
          },
        })),
      }),
    );
    const { rows } = await matchReviewListings(listings);
    const saved = addReviewedFlowers(
      [example],
      rows.map(({ listing }) => listing),
    );
    expect(saved).toEqual([
      { ...rows[0]!.listing, id: example.id },
      rows[1]!.listing,
    ]);
    const selection = selectPlaygroundListingsForImport(
      saved.map((listing) => toTempPreviewRow(listing, rows[0]!.match)),
    );
    const imported = createPlaygroundImportDraft(selection).matchedRows!;
    const ready = new Set(
      imported
        .filter((row) => getCatalogImportRowDisposition(row) === "ready")
        .map((row) => row.id),
    );
    expect(getDistinctOffers(imported, ready, new Map())).toEqual([
      {
        firstId: example.id,
        secondId: listings[1]!.id,
        title: "Happy Returns",
        offers: [
          { price: 8, description: "Single fan" },
          { price: 12, description: "Double fan" },
        ],
      },
    ]);
  });

  it("keeps the grower's data, existing duplicates and unpriced rows", () => {
    for (const existing of [
      flower,
      { ...example, description: "Hold" },
      { ...example, privateNote: "East bed" },
      { ...example, lists: ["Sold"] },
      { ...example, extraFields: offer.extraFields },
      { ...example, price: 0 },
    ]) {
      expect(addReviewedFlowers([existing], [offer])).toEqual([
        existing,
        offer,
      ]);
    }
    const single = {
      ...offer,
      id: "single",
      description: "Single fan",
      price: 10,
    };
    const unpriced = { ...single, price: null };
    for (const incoming of [[offer, unpriced], [unpriced, offer], [unpriced]]) {
      expect(addReviewedFlowers([example], incoming)).toEqual([
        example,
        ...incoming,
      ]);
    }
    expect(addReviewedFlowers([example, single], [offer])).toEqual([
      example,
      single,
      offer,
    ]);
    const unlinked = { ...offer, cultivarReferenceId: null };
    expect(addReviewedFlowers([example], [unlinked])).toEqual([
      example,
      unlinked,
    ]);
  });
});

describe("temp list matching", () => {
  function readMatchBody(options?: RequestInit) {
    if (typeof options?.body !== "string") throw new Error("Expected JSON");
    return JSON.parse(options.body) as {
      names: string[];
      cultivarReferenceIds: Array<string | null>;
    };
  }

  it("retries only the failed third review batch and keeps private notes local", async () => {
    const listings = Array.from({ length: 600 }, (_, index) => ({
      ...createTempListing(`Flower ${index}`),
      privateNote: "Hold for division",
    }));
    const batches: string[][] = [];
    vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
      const body = readMatchBody(options);
      expect(body).toEqual({
        names: body.names,
        cultivarReferenceIds: body.names.map(() => null),
        includeCandidates: true,
      });
      batches.push(body.names);
      if (batches.length === 3) throw new TypeError("Failed to fetch");
      return Response.json({
        results: body.names.map((name) => ({
          exactMatch: { displayName: name, cultivarReferenceId: `id-${name}` },
          candidates: [],
        })),
      });
    });

    const { rows } = await matchReviewListings(listings);
    const names = listings.map((row) => row.name);
    expect(batches).toEqual([
      names.slice(0, 250),
      names.slice(250, 500),
      names.slice(500),
      names.slice(500),
    ]);
    expect(rows.map(({ listing }) => listing)).toEqual(
      listings.map((row) => ({
        ...row,
        cultivarReferenceId: `id-${row.name}`,
      })),
    );
  });

  it.each([502, 503, 504])(
    "stops after one retry on HTTP %i",
    async (status) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response("Gateway error", { status }))
        .mockResolvedValue(
          Response.json({ error: "Still unavailable" }, { status }),
        );
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        matchReviewListings([createTempListing("Ruby")]),
      ).rejects.toThrow("Still unavailable");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    [
      "invalid input",
      Response.json({ error: "Invalid name" }, { status: 400 }),
    ],
    ["rate limit", Response.json({ error: "Limit reached" }, { status: 429 })],
    ["server error", Response.json({ error: "Failed" }, { status: 500 })],
    ["malformed JSON", new Response("invalid JSON")],
    ["missing result", Response.json({ results: [] })],
  ] as const)("does not retry on %s", async (_, response) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      matchReviewListings([createTempListing("Ruby")]),
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns the server's retry guidance without an early retry", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(
          { message: "Try again shortly." },
          { status: 503, headers: { "Retry-After": "30" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      matchReviewListings([createTempListing("Ruby")]),
    ).rejects.toThrow("Try again shortly.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops if the user cancels before the retry", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn<typeof fetch>(async () => {
      controller.abort();
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      matchTempListings([createTempListing("Ruby")], {
        signal: controller.signal,
        includeCandidates: true,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves the retry to the caller when checking linked cultivars", async () => {
    const listings = Array.from({ length: 350 }, (_, index) => ({
      ...createTempListing(`Flower ${index}`),
      cultivarReferenceId: `reference-${index}`,
    }));
    let fail = true;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_url, options) => {
        const body = readMatchBody(options);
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

  it.each([
    { columns: ["Sale price"], price: 1 },
    { columns: ["Cost", "SALE PRICE"], price: 2 },
    { columns: ["Cost"], price: null },
    { columns: ["Price", "Sale price"], price: null },
    { columns: ["SALE PRICE", "Sale price"], price: null },
    { columns: ["Price", "Wholesale price"], price: null },
    { columns: ["Price", "Price paid"], price: 1 },
    { columns: ["Description", "Lists"], price: null },
  ])(
    "suggests a price only for an unambiguous sale heading in $columns",
    ({ columns, price }) => {
      const sheet = {
        name: "Spring",
        rows: [
          ["Name", ...columns],
          ["Happy Returns", ...columns.map(() => 10)],
        ],
      };
      const mapping = suggestTempColumnMapping(
        sheet,
        detectTempHeader(sheet.rows),
      );
      expect(mapping).toMatchObject({ title: 0, price });
    },
  );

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
