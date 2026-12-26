import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import {
  CATALOG_IMPORT_DRAFT_STORAGE_KEY,
  CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
} from "@/config/catalog-importer";
import {
  clearCatalogImporterDraft,
  migrateLegacyCatalogImporterDraft,
  readCatalogImporterDraft,
  replaceCatalogImporterDraft,
  writeCatalogImporterDraft,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import {
  createCatalogImportRows,
  getCatalogImportDownloadSummary,
  getCatalogImportRowDisposition,
} from "@/lib/catalog-importer";

function createStorage() {
  const values = new Map<string, unknown>();
  return {
    delete: async (key: string) => {
      values.delete(key);
    },
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      values.set(key, value);
    },
    values,
  };
}

function savedCatalog(): CatalogImporterDraft {
  return {
    activeReviewRowId: null,
    headerRowIndex: 0,
    mapping: {
      cultivarReferenceId: null,
      description: 2,
      price: 1,
      privateNote: 3,
      title: 0,
    },
    matchedRows: null,
    matchedRowsKey: null,
    parsedSpreadsheet: {
      fileName: "catalog.csv",
      sheets: [{ name: "CSV", rows: [["name"], ["Stella de Oro"]] }],
    },
    selectedSheetIndex: 0,
    version: 3,
  };
}

describe("catalog importer browser draft", () => {
  afterEach(async () => {
    await clearCatalogImporterDraft();
  });

  it("round trips progress and clears it on reset", async () => {
    const storage = createStorage();
    const draft = savedCatalog();

    await expect(writeCatalogImporterDraft(draft, storage)).resolves.toBe(
      "saved",
    );
    const restored = await readCatalogImporterDraft(storage);
    expect(restored).toMatchObject(draft);
    expect(restored?.projectId).toEqual(expect.any(String));
    await expect(clearCatalogImporterDraft(storage)).resolves.toBe(true);
    expect(storage.values.has(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toBe(false);
  });

  it("keeps the saved catalog through a failed read or a full browser store", async () => {
    const storage = createStorage();
    const draft = { ...savedCatalog(), projectId: "saved-before-checkout" };
    await writeCatalogImporterDraft(draft, storage);
    await expect(
      readCatalogImporterDraft({
        ...storage,
        get: async () => {
          throw new Error("Storage unavailable");
        },
      }),
    ).resolves.toBeNull();
    expect(storage.values.get(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toEqual(draft);

    await expect(
      readCatalogImporterDraft({
        ...storage,
        set: async () => {
          throw new DOMException("Storage full", "QuotaExceededError");
        },
      }),
    ).resolves.toMatchObject(draft);
    await expect(readCatalogImporterDraft(storage)).resolves.toMatchObject(
      draft,
    );
  });

  it("reopens only prices that match the old comma conversion, including undo rows", async () => {
    const draft = savedCatalog();
    const rows = [
      ["name", "price"],
      ["Unreviewed", "12,50"],
      ["Corrected", "12,50"],
      ["Removed price", "12,50"],
      ["Confirmed", "12,50"],
      ["Grouped", "$1,250.00"],
      ["Numeric", 1250],
    ];
    draft.parsedSpreadsheet!.sheets[0]!.rows = rows;
    const original = createCatalogImportRows({
      rows,
      headerRowIndex: 0,
      mapping: draft.mapping,
    });
    const prices = [1250, 12.5, null, 1250, 1250, 1250];
    draft.matchedRows = original.map((row, index) => ({
      ...row,
      linkState: "intentionally-unmatched",
      price: prices[index] ?? null,
      priceWarning: null,
      privateNote: "Keep this edit",
    }));
    draft.reviewedIssueActions = [
      {
        id: 1,
        message: "Kept listings.",
        previousRows: [draft.matchedRows[0]!],
      },
      { id: 2, message: "Price updated.", previousRows: [original[3]!] },
    ];
    draft.initialIssueCount = 4;
    await writeCatalogImporterDraft(draft);

    const restored = (await readCatalogImporterDraft())!;
    const [suspect, ...unchanged] = restored.matchedRows!;
    expect(getCatalogImportRowDisposition(suspect!)).toBe("issue");
    expect(suspect).toMatchObject({
      price: null,
      sourcePrice: "12,50",
      privateNote: "Keep this edit",
    });
    expect(suspect?.priceWarning).toContain("1250");
    expect(unchanged).toEqual(draft.matchedRows.slice(1));
    expect(restored.reviewedIssueActions?.[0]?.previousRows).toEqual([suspect]);
    expect(restored.initialIssueCount).toBe(5);
    expect(
      getCatalogImportDownloadSummary({
        matchedRows: restored.matchedRows!,
        parsedSpreadsheet: restored.parsedSpreadsheet!,
      }),
    ).toMatchObject({ appliedCorrectionCount: 3, unresolvedValueCount: 1 });
    expect(await readCatalogImporterDraft()).toEqual(restored);
  });

  it("keeps drafts larger than the old localStorage limit", async () => {
    const largeCell = "x".repeat(4_100_000);
    const draft: CatalogImporterDraft = {
      activeReviewRowId: null,
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: null,
        privateNote: null,
        title: 0,
      },
      matchedRows: null,
      matchedRowsKey: null,
      parsedSpreadsheet: {
        fileName: "large-catalog.csv",
        sheets: [{ name: "CSV", rows: [["name"], [largeCell]] }],
      },
      selectedSheetIndex: 0,
      version: 3,
    };

    await expect(writeCatalogImporterDraft(draft)).resolves.toBe("saved");
    const restored = await readCatalogImporterDraft();
    expect(restored).toMatchObject(draft);
    expect(restored?.projectId).toEqual(expect.any(String));
  });

  it("only replaces the draft the grower agreed to replace", async () => {
    const original = { ...savedCatalog(), projectId: "spring" };
    const otherTab = { ...savedCatalog(), projectId: "fall" };
    const replacement = { ...savedCatalog(), projectId: "playground-new" };
    await expect(replaceCatalogImporterDraft(original, null)).resolves.toBe(
      "saved",
    );
    const approved = await readCatalogImporterDraft();
    const edit = { ...original, importListTitle: "Updated in another tab" };
    await writeCatalogImporterDraft(edit);
    await expect(
      replaceCatalogImporterDraft(replacement, approved),
    ).resolves.toBe("changed");
    expect(await readCatalogImporterDraft()).toMatchObject(edit);
    await writeCatalogImporterDraft(otherTab);
    await expect(replaceCatalogImporterDraft(replacement, null)).resolves.toBe(
      "changed",
    );
    await expect(
      replaceCatalogImporterDraft(replacement, approved),
    ).resolves.toBe("changed");
    const confirmed = await readCatalogImporterDraft();
    expect(confirmed?.projectId).toBe(otherTab.projectId);
    await expect(
      replaceCatalogImporterDraft(replacement, confirmed),
    ).resolves.toBe("saved");
    expect((await readCatalogImporterDraft())?.projectId).toBe(
      replacement.projectId,
    );
  });

  it("realigns cultivar IDs from existing manual catalog drafts", async () => {
    const storage = createStorage();
    const draft: CatalogImporterDraft = {
      activeReviewRowId: null,
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: 4,
        description: 2,
        price: 1,
        privateNote: 3,
        title: 0,
      },
      matchedRows: null,
      matchedRowsKey: null,
      parsedSpreadsheet: {
        fileName: "My daylily catalog.csv",
        source: "manual",
        sheets: [
          {
            name: "Listings",
            rows: [
              [
                "Name",
                "Price",
                "Description",
                "Private Note",
                "Daylily Catalog ID",
              ],
              ["Coffee Frenzy", "", "", "", "", "cr-ahs-176320"],
            ],
          },
        ],
      },
      selectedSheetIndex: 0,
      version: 3,
    };

    await writeCatalogImporterDraft(draft, storage);

    await expect(readCatalogImporterDraft(storage)).resolves.toMatchObject({
      parsedSpreadsheet: {
        sheets: [
          {
            rows: [
              expect.any(Array),
              ["Coffee Frenzy", "", "", "", "cr-ahs-176320"],
            ],
          },
        ],
      },
    });
  });

  it("moves a valid v1 localStorage draft into IndexedDB", async () => {
    window.localStorage.setItem(
      CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
      JSON.stringify({
        activeReviewRowId: null,
        headerRowIndex: 0,
        mapping: {
          description: null,
          imageUrl: null,
          price: null,
          privateNote: null,
          title: 0,
        },
        matchedRows: null,
        matchedRowsKey: null,
        mode: "public",
        parsedSpreadsheet: {
          fileName: "legacy.csv",
          sheets: [{ name: "CSV", rows: [["name"], ["Vanguard"]] }],
        },
        reviewQuery: "",
        selectedSheetIndex: 0,
        version: 1,
      }),
    );

    const migrated = await readCatalogImporterDraft();
    expect(migrated).toMatchObject({
      mapping: {
        cultivarReferenceId: null,
        title: 0,
      },
      parsedSpreadsheet: { fileName: "legacy.csv" },
      version: 3,
    });
    expect(migrated?.projectId).toEqual(expect.any(String));
    expect(
      window.localStorage.getItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY),
    ).toBeNull();
    await expect(readCatalogImporterDraft()).resolves.toEqual(migrated);
  });

  it("migrates v2 IndexedDB row state and provenance without losing progress", async () => {
    const storage = createStorage();
    const [currentRow] = createCatalogImportRows({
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
    const legacyRow: Partial<NonNullable<typeof currentRow>> = {
      ...currentRow,
    };
    delete legacyRow.linkProvenance;
    delete legacyRow.linkState;
    delete legacyRow.outputState;
    delete legacyRow.rowKind;
    const match = {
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
    await storage.set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, {
      activeReviewRowId: null,
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: null,
        privateNote: null,
        title: 0,
      },
      matchedRows: [
        {
          ...legacyRow,
          match,
          matchStatus: "selected",
          removed: false,
          skipped: false,
          suggestedMatch: match,
        },
      ],
      matchedRowsKey: "matched",
      parsedSpreadsheet: {
        fileName: "catalog.csv",
        sheets: [{ name: "CSV", rows: [["name"], ["Vanguard 2"]] }],
      },
      selectedSheetIndex: 0,
      version: 2,
    });

    const migrated = await readCatalogImporterDraft(storage);

    expect(migrated).toMatchObject({
      matchedRows: [
        {
          linkProvenance: "user-confirmed",
          linkState: "linked",
          outputState: "included",
          rowKind: "listing",
        },
      ],
      matchedRowsKey: "matched",
      version: 3,
    });
    expect(migrated?.matchedRows?.[0]).not.toHaveProperty("matchStatus");
    await expect(readCatalogImporterDraft(storage)).resolves.toEqual(migrated);
  });

  it("keeps a legacy draft when IndexedDB migration fails", async () => {
    const legacyDraft = JSON.stringify({
      activeReviewRowId: null,
      headerRowIndex: 0,
      mapping: {
        description: null,
        imageUrl: null,
        price: null,
        privateNote: null,
        title: 0,
      },
      matchedRows: null,
      matchedRowsKey: null,
      parsedSpreadsheet: {
        fileName: "legacy.csv",
        sheets: [{ name: "CSV", rows: [["name"], ["Vanguard"]] }],
      },
      selectedSheetIndex: 0,
      version: 1,
    });
    const storage = createStorage();
    storage.set = async () => {
      throw new Error("IndexedDB unavailable");
    };
    window.localStorage.setItem(
      CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
      legacyDraft,
    );

    await expect(
      migrateLegacyCatalogImporterDraft(storage),
    ).resolves.toBeNull();
    expect(
      window.localStorage.getItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY),
    ).toBe(legacyDraft);
  });
});
