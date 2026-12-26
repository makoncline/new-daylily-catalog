import "fake-indexeddb/auto";
import { del, get, set } from "idb-keyval";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { updateTempReview } from "@/app/(public)/playground/_lib/temp-list-review-store";
import { openSharedCatalog } from "@/app/catalog-importer/preview/handoff";
import type { PreviewCatalog } from "@/app/catalog-importer/preview/types";
import {
  MAX_TEMP_LISTINGS,
  createTempListing,
  TEMP_LIST_STORAGE_KEY,
  toTempPreviewRow,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  getTempListSnapshot,
  writeTempList,
} from "@/app/(public)/playground/_lib/temp-list-store";
import {
  preparePlaygroundHandoff,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  CATALOG_IMPORT_DRAFT_STORAGE_KEY as key,
  CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
} from "@/config/catalog-importer";
import * as file from "@/lib/catalog-importer-file";
import {
  readTempListSheet,
  suggestTempColumnMapping,
} from "@/app/(public)/playground/_lib/temp-list-spreadsheet";
const catalog: PreviewCatalog = {
  previewId: "preview-test-9",
  sourceName: "Example Garden",
  sourceUrl: "https://example.invalid/sale",
  season: "2026",
  checkedAt: "2026-12-25",
  review: ["Unconfirmed price"],
  rows: [
    {
      name: "Amber Trial",
      priceCents: 1550,
      unit: "double fan",
      sourceRow: "1",
    },
    { name: "Rose Trial", priceCents: null, unit: "", sourceRow: "2" },
    {
      name: "Cool Night",
      priceCents: 0,
      unit: "single fan",
      limited: true,
      sourceRow: "3",
    },
    {
      name: "Old Gold",
      priceCents: 999,
      unit: "",
      limited: true,
      veryLimited: true,
      sourceRow: "4",
    },
  ],
};

const viewer = vi.fn<typeof fetch>();
beforeEach(async () => {
  localStorage.clear();
  await del(key);
  viewer
    .mockReset()
    .mockImplementation(async () =>
      Response.json({ viewerState: "anonymous" }),
    );
  vi.stubGlobal("fetch", viewer);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("opens directly in Playground with no account check, source branding or unreviewed entries", async () => {
  expect(await openSharedCatalog(catalog)).toBeNull();
  const stored = localStorage.getItem(TEMP_LIST_STORAGE_KEY)!;
  expect(JSON.parse(stored)).toMatchObject([
    {
      name: "Amber Trial",
      price: 15.5,
      description: "double fan",
      privateNote: "",
      cultivarReferenceId: null,
    },
    { name: "Rose Trial", price: null, description: "" },
    {
      name: "Cool Night",
      price: 0,
      description: "single fan · Listed as limited. Confirm availability.",
    },
    {
      name: "Old Gold",
      price: 9.99,
      description: "Listed as very limited. Confirm availability.",
    },
  ]);
  expect(stored).not.toContain(catalog.sourceName);
  expect(stored).not.toContain(catalog.sourceUrl);
  expect(stored).not.toContain("Unconfirmed price");
  const writes = vi.spyOn(Storage.prototype, "setItem");
  await openSharedCatalog(catalog);
  expect(writes).not.toHaveBeenCalled();
  expect(viewer).not.toHaveBeenCalled();
  expect(await get(key)).toBeUndefined();
});

it("preserves edited, added and removed rows on return and continues with those edits", async () => {
  await openSharedCatalog(catalog);
  const edited = getTempListSnapshot()
    .listings.slice(1)
    .map((row) => ({
      ...row,
      price: 21.75,
      privateNote: "Hold for pickup",
    }));
  edited.push({ ...createTempListing("Addition"), price: 22 });
  writeTempList(edited);
  const saved = localStorage.getItem(TEMP_LIST_STORAGE_KEY)!;
  localStorage.clear();
  getTempListSnapshot();
  localStorage.setItem(TEMP_LIST_STORAGE_KEY, saved);
  expect(await openSharedCatalog(catalog)).toBeNull();
  expect(getTempListSnapshot().listings).toEqual(edited);
  expect(await get(key)).toBeUndefined();
  const selection = selectPlaygroundListingsForImport(
    getTempListSnapshot().listings.map((row) => toTempPreviewRow(row, null)),
  );
  const result = await preparePlaygroundHandoff(selection, "continue");
  expect(result.status).toBe("ready");
  expect(result.draft.matchedRows?.[0]).toMatchObject({
    price: 21.75,
    privateNote: "Hold for pickup",
  });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(saved);
});

it("backs up the full current list for reimport, then replaces only on request", async () => {
  const original = [
    {
      ...createTempListing("Stored"),
      cultivarReferenceId: "cr-ahs-901",
      lists: ["Favorites", "Rose, red"],
      description: "double fan",
      privateNote: "Reserve",
      price: 14.25,
      extraFields: [{ label: "Bed", value: "West" }],
    },
    createTempListing("Second"),
  ];
  writeTempList(original);
  const before = localStorage.getItem(TEMP_LIST_STORAGE_KEY);
  const download = vi
    .spyOn(file, "downloadCatalogImportFile")
    .mockResolvedValue();
  const pending = (await openSharedCatalog(catalog))!;
  expect(pending).toMatchObject({ currentCount: 2, incomingCount: 4 });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(before);
  expect(download).not.toHaveBeenCalled();
  await pending.download();
  const { fileName, spreadsheet } = download.mock.calls[0]![0];
  expect(fileName).toBe("playground-catalog.xlsx");
  const sheet = spreadsheet.sheets[0]!;
  const restored = readTempListSheet(
    sheet,
    0,
    suggestTempColumnMapping(sheet, 0),
  );
  expect(restored.issues).toEqual([]);
  expect(restored.listings).toMatchObject([
    { ...original[0], id: expect.any(String) },
    { name: "Second", price: null },
  ]);
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(before);
  await pending.replace();
  expect(getTempListSnapshot().listings.map(({ name }) => name)).toEqual(
    catalog.rows.map(({ name }) => name),
  );
  expect(await openSharedCatalog(catalog)).toBeNull();
  expect(viewer).not.toHaveBeenCalled();
});

it("does not read or replace a separate import, even after explicit Playground replacement", async () => {
  const original = { version: 99, custom: "Unrecognized data" };
  await set(key, original);
  localStorage.setItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY, "old draft");
  await openSharedCatalog(catalog);
  const pending = await openSharedCatalog({ ...catalog, previewId: "other" });
  await pending!.replace();
  expect(await get(key)).toEqual(original);
  expect(localStorage.getItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY)).toBe(
    "old draft",
  );
  expect(viewer).not.toHaveBeenCalled();
});

it("rejects invalid rows or an over-capacity catalog without partial saves", async () => {
  for (const rows of [
    [],
    [...catalog.rows, { ...catalog.rows[0]!, priceCents: -1 }],
    [{ ...catalog.rows[0]!, priceCents: 1.5 }],
    Array.from({ length: MAX_TEMP_LISTINGS + 1 }, () => catalog.rows[0]!),
  ]) {
    await expect(openSharedCatalog({ ...catalog, rows })).rejects.toMatchObject(
      { reason: "invalid" },
    );
  }
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
  expect(await get(key)).toBeUndefined();
  expect(viewer).not.toHaveBeenCalled();
});

it("protects an unfinished batch, but lets a returning user continue it in the same catalog", async () => {
  updateTempReview((draft) => ({
    ...draft,
    input: "paste",
    names: "Pending seedling",
  }));
  await expect(openSharedCatalog(catalog)).rejects.toMatchObject({
    reason: "pending",
  });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
  const review = localStorage.getItem("daylily-catalog:temp-review")!;
  localStorage.removeItem("daylily-catalog:temp-review");
  await openSharedCatalog(catalog);
  const pending = await openSharedCatalog({ ...catalog, previewId: "another" });
  localStorage.setItem("daylily-catalog:temp-review", review);
  await expect(pending!.replace()).rejects.toMatchObject({ reason: "pending" });
  expect(await openSharedCatalog(catalog)).toBeNull();
  expect(localStorage.getItem("daylily-catalog:temp-review")).toContain(
    "Pending seedling",
  );
  expect(getTempListSnapshot().listings[0]?.id).toContain(catalog.previewId);
});

it("checks for changes during opening, before backup, and before replacement", async () => {
  const initial = getTempListSnapshot().listings;
  const another = [createTempListing("Other tab")];
  writeTempList(another);
  await expect(openSharedCatalog(catalog, initial)).rejects.toMatchObject({
    reason: "changed",
  });
  const pending = (await openSharedCatalog(catalog))!;
  const edited = [{ ...another[0]!, price: 24 }];
  localStorage.setItem(TEMP_LIST_STORAGE_KEY, JSON.stringify(edited));
  expect(() => pending.download()).toThrow("another tab");
  await expect(pending.replace()).rejects.toMatchObject({ reason: "changed" });
  expect(getTempListSnapshot().listings).toEqual(edited);
});

it("keeps a second catalog that appears on the final storage read", async () => {
  const other = JSON.stringify([createTempListing("Second tab")]);
  const read = Storage.prototype.getItem;
  const locks = {
    request: async (_name: string, _options: unknown, save: () => void) => {
      let reads = 0;
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
        this: Storage,
        name,
      ) {
        if (name === TEMP_LIST_STORAGE_KEY && ++reads === 2)
          this.setItem(name, other);
        return read.call(this, name);
      });
      save();
    },
  };
  vi.stubGlobal("navigator", { locks });
  await expect(openSharedCatalog(catalog)).rejects.toMatchObject({
    reason: "changed",
  });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(other);
});

it("keeps the old list when the browser refuses a write and allows retry", async () => {
  const original = [createTempListing("Original")];
  writeTempList(original);
  const pending = (await openSharedCatalog(catalog))!;
  const blocked = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("sensitive detail");
    });
  await expect(pending.replace()).rejects.toMatchObject({
    reason: "storage",
    message: expect.not.stringContaining("sensitive detail"),
  });
  blocked.mockRestore();
  expect(getTempListSnapshot().listings).toEqual(original);
  await pending.replace();
  expect(getTempListSnapshot().listings).toHaveLength(catalog.rows.length);
});

it("keeps corrupt storage untouched", async () => {
  localStorage.setItem(TEMP_LIST_STORAGE_KEY, "unreadable");
  await expect(openSharedCatalog(catalog)).rejects.toMatchObject({
    reason: "storage",
  });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe("unreadable");
});
