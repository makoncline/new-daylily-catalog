import "fake-indexeddb/auto";
import { del, get, set } from "idb-keyval";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { updateTempReview } from "@/app/(public)/playground/_lib/temp-list-review-store";
import { preparePreviewCopy } from "@/app/catalog-importer/preview/handoff";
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
import {
  getCatalogImportRowDisposition,
  prepareCatalogImportListing,
} from "@/lib/catalog-importer";
import { readCatalogImporterDraft } from "@/lib/catalog-importer-draft";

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

it("opens a free editable copy with no account check, source branding or unreviewed entries", async () => {
  expect(await preparePreviewCopy(catalog, "edit")).toEqual({
    destination: "/playground",
  });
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
  await preparePreviewCopy(catalog, "edit");
  expect(writes).not.toHaveBeenCalled();
  expect(viewer).not.toHaveBeenCalled();
  expect(await get(key)).toBeUndefined();
});

it("keeps all public fields through checkout and resumes an edited import after a retry", async () => {
  const result = await preparePreviewCopy(catalog, "upgrade");
  expect(result.projectId).toMatch(/^playground-/);
  expect(result.destination).toBe(
    "/catalog-importer/checkout?import_id=" + result.projectId,
  );
  expect(viewer).toHaveBeenCalledExactlyOnceWith(
    "/api/catalog-importer/viewer-state",
    { cache: "no-store" },
  );
  const draft = (await readCatalogImporterDraft())!;
  expect(draft.projectId).toBe(result.projectId);
  expect(draft.parsedSpreadsheet?.source).toBe("playground");
  expect(draft.matchedRows!.map(prepareCatalogImportListing)).toMatchObject([
    { title: "Amber Trial", price: 15.5, description: "double fan" },
    { title: "Rose Trial", price: null, description: null },
    {
      title: "Cool Night",
      price: 0,
      description: "single fan · Listed as limited. Confirm availability.",
    },
    {
      title: "Old Gold",
      price: 9.99,
      description: "Listed as very limited. Confirm availability.",
    },
  ]);
  const edited = { ...draft, importListTitle: "Edited list" };
  await set(key, edited);
  expect(await preparePreviewCopy(catalog, "upgrade")).toEqual(result);
  expect(await get(key)).toEqual(edited);
});

it.each(["signed_in_nonpro", "pro"])(
  "keeps the dashboard membership gate for %s",
  async (viewerState) => {
    viewer.mockResolvedValueOnce(Response.json({ viewerState }));
    await preparePreviewCopy(catalog, "edit");
    const result = await preparePreviewCopy(catalog, "upgrade");
    expect(result.destination).toBe("/dashboard/imports?subscriptionSynced=1");
    expect((await readCatalogImporterDraft())?.projectId).toBe(
      result.projectId,
    );
  },
);

it("protects edits on a return visit and lets Playground continue with those edits", async () => {
  await preparePreviewCopy(catalog, "edit");
  const edited = getTempListSnapshot().listings.map((row) => ({
    ...row,
    price: 21.75,
    privateNote: "Hold for pickup",
  }));
  writeTempList(edited);
  expect((await preparePreviewCopy(catalog, "edit")).destination).toBe(
    "/playground",
  );
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
    message: expect.stringContaining("Continue to my catalog"),
  });
  expect(getTempListSnapshot().listings).toEqual(edited);
  expect(await get(key)).toBeUndefined();
  const selection = selectPlaygroundListingsForImport(
    edited.map((row) => toTempPreviewRow(row, null)),
  );
  const result = await preparePlaygroundHandoff(selection, "continue");
  expect(result.status).toBe("ready");
  expect(result.draft.matchedRows?.[0]).toMatchObject({
    price: 21.75,
    privateNote: "Hold for pickup",
  });
});

it("does not replace another free list or an unrelated import", async () => {
  await preparePreviewCopy(catalog, "edit");
  const stored = localStorage.getItem(TEMP_LIST_STORAGE_KEY);
  const other = { ...catalog, previewId: "different" };
  await expect(preparePreviewCopy(other, "edit")).rejects.toMatchObject({
    reason: "conflict",
  });
  await expect(preparePreviewCopy(other, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(stored);
  localStorage.clear();
  const original = { version: 99, custom: "Unrecognized data" };
  await set(key, original);
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(await get(key)).toEqual(original);
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
  await del(key);
  localStorage.setItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY, "old draft");
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(localStorage.getItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY)).toBe(
    "old draft",
  );
  expect(viewer).not.toHaveBeenCalled();
});

it("checks for changes during the account lookup", async () => {
  viewer.mockImplementationOnce(async () => {
    await preparePreviewCopy({ ...catalog, previewId: "other" }, "edit");
    return Response.json({ viewerState: "pro" });
  });
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(await get(key)).toBeUndefined();
  localStorage.clear();
  viewer.mockImplementationOnce(async () => {
    await set(key, { version: 99 });
    return Response.json({ viewerState: "anonymous" });
  });
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(await get(key)).toEqual({ version: 99 });
});

it("fails safely on unavailable storage or membership checks and allows retry", async () => {
  const blocked = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("sensitive detail");
    });
  await expect(preparePreviewCopy(catalog, "edit")).rejects.toMatchObject({
    reason: "storage",
    message: expect.not.stringContaining("sensitive detail"),
  });
  blocked.mockRestore();
  viewer.mockRejectedValueOnce(new Error("sensitive detail"));
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "network",
    message: expect.not.stringContaining("sensitive detail"),
  });
  expect(await get(key)).toBeUndefined();
  expect((await preparePreviewCopy(catalog, "upgrade")).projectId).toBeTruthy();
});

it("keeps a full list and marks duplicates for review", async () => {
  const rows = Array.from({ length: 280 }, (_, i) => ({
    ...catalog.rows[0]!,
    name: "Trial " + i,
  }));
  rows.push({ ...rows[0]! });
  await preparePreviewCopy({ ...catalog, rows }, "upgrade");
  const draft = await readCatalogImporterDraft();
  expect(draft?.matchedRows).toHaveLength(rows.length);
  expect(getCatalogImportRowDisposition(draft!.matchedRows!.at(-1)!)).toBe(
    "issue",
  );
  expect(getTempListSnapshot().listings).toHaveLength(rows.length);
});

it("rejects invalid rows or an over-capacity catalog without partial saves", async () => {
  for (const rows of [
    [],
    [...catalog.rows, { ...catalog.rows[0]!, priceCents: -1 }],
    [{ ...catalog.rows[0]!, priceCents: 1.5 }],
    Array.from({ length: MAX_TEMP_LISTINGS + 1 }, () => catalog.rows[0]!),
  ]) {
    await expect(
      preparePreviewCopy({ ...catalog, rows }, "upgrade"),
    ).rejects.toMatchObject({ reason: "invalid" });
  }
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
  expect(await get(key)).toBeUndefined();
  expect(viewer).not.toHaveBeenCalled();
});

it("keeps an unfinished Playground batch separate from the incoming copy", async () => {
  updateTempReview((draft) => ({
    ...draft,
    input: "paste",
    names: "Pending seedling",
  }));
  try {
    await expect(preparePreviewCopy(catalog, "edit")).rejects.toMatchObject({
      reason: "conflict",
    });
    await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
      reason: "conflict",
    });
    expect(localStorage.getItem("daylily-catalog:temp-review")).toContain(
      "Pending seedling",
    );
    expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
    expect(await get(key)).toBeUndefined();
  } finally {
    updateTempReview((draft) => ({ ...draft, input: "single", names: "" }));
  }
});

it("resumes after the browser reloads and protects import edits during a retry", async () => {
  await preparePreviewCopy(catalog, "edit");
  const original = localStorage.getItem(TEMP_LIST_STORAGE_KEY)!;
  localStorage.clear();
  getTempListSnapshot();
  localStorage.setItem(TEMP_LIST_STORAGE_KEY, original);
  const first = await preparePreviewCopy(catalog, "upgrade");
  const draft = (await readCatalogImporterDraft())!;
  const edited = { ...draft, importListTitle: "Edited in a second tab" };
  viewer.mockImplementationOnce(async () => {
    await set(key, edited);
    return Response.json({ viewerState: "pro" });
  });
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(await get(key)).toEqual(edited);
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(original);
  expect(await preparePreviewCopy(catalog, "upgrade")).toEqual(first);
});

it("keeps a second catalog that appears on the final storage read", async () => {
  const other = JSON.stringify([createTempListing("Second tab")]);
  const read = Storage.prototype.getItem;
  let reads = 0;
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
    this: Storage,
    name,
  ) {
    if (name === TEMP_LIST_STORAGE_KEY && ++reads === 2)
      this.setItem(name, other);
    return read.call(this, name);
  });
  await expect(preparePreviewCopy(catalog, "edit")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(other);
});
