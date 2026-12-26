import "fake-indexeddb/auto";
import { del, get, set } from "idb-keyval";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { openSharedCatalog } from "@/app/catalog-importer/preview/handoff";
import type { PreviewCatalog } from "@/app/catalog-importer/preview/types";
import {
  createTempListing,
  matchTempListings,
  toTempPreviewRow,
  TEMP_LIST_STORAGE_KEY,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  getTempListSnapshot,
  writeTempList,
} from "@/app/(public)/playground/_lib/temp-list-store";
import { CATALOG_IMPORT_DRAFT_STORAGE_KEY as key } from "@/config/catalog-importer";
import {
  getCatalogImportRowDisposition,
  prepareCatalogImportListing,
} from "@/lib/catalog-importer";
import {
  preparePlaygroundHandoff,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";

function row(name: string, index: number, reviewed = true) {
  return {
    name,
    priceCents: 1299,
    unit: "double fan",
    sourceRow: String(index),
    reference: reviewed
      ? {
          id: "cr-ahs-" + index,
          slug: "unused",
          thumbnailUrl: "https://preview.invalid/thumb",
        }
      : undefined,
  };
}
const catalog: PreviewCatalog = {
  previewId: "preview-test-1",
  sourceName: "Test",
  sourceUrl: "https://example.invalid",
  season: "2026",
  checkedAt: "2026-12-25",
  rows: [
    { ...row("AMBER TRIAL", 1), limited: true, veryLimited: true },
    row("Wrong Name", 2),
    row("Missing", 3),
    row("Other ID", 4),
    { ...row("Unknown", 5, false), priceCents: null },
  ],
};
function candidate(index: number, displayName: string) {
  return {
    exactMatch: {
      cultivarReferenceId: "cr-ahs-" + index,
      displayName,
      normalizedName: displayName.toLowerCase(),
      imageUrl: "https://registry.invalid/image",
      confidence: 100,
    },
  };
}
const mixed = () =>
  Response.json({
    results: [
      candidate(1, "Amber Trial"),
      candidate(2, "Different"),
      { exactMatch: null, invalidCultivarReferenceId: "cr-ahs-3" },
      candidate(9, "Other ID"),
    ],
  });
function requestBody(init?: RequestInit) {
  if (typeof init?.body !== "string")
    throw new Error("Expected a JSON request");
  return JSON.parse(init.body) as { names: string[] };
}

const lookup = vi.fn<typeof fetch>();
beforeEach(async () => {
  localStorage.clear();
  await del(key);
  lookup.mockReset().mockImplementation(async () => mixed());
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    url === "/api/catalog-importer/viewer-state"
      ? Response.json({ viewerState: "anonymous" })
      : lookup(url, init),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("saves only verified IDs in Playground and sends no names or photo URLs", async () => {
  await openSharedCatalog(catalog);
  expect(lookup).toHaveBeenCalledOnce();
  const [path, init] = lookup.mock.calls[0]!;
  expect(path).toBe("/api/v1/cultivars/match");
  expect(requestBody(init)).toEqual({
    names: Array<string>(4).fill("Linked cultivar"),
    cultivarReferenceIds: ["cr-ahs-1", "cr-ahs-2", "cr-ahs-3", "cr-ahs-4"],
    includeCandidates: false,
  });
  expect(
    getTempListSnapshot().listings.map((r) => r.cultivarReferenceId),
  ).toEqual(["cr-ahs-1", null, null, null, null]);
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).not.toContain("https:");
  await openSharedCatalog(catalog);
  expect(lookup).toHaveBeenCalledOnce();
});

async function continueFromPlayground() {
  const { listings } = getTempListSnapshot();
  const details = await matchTempListings(listings, { preserveLinks: true });
  const selection = selectPlaygroundListingsForImport(
    listings.map((listing, i) =>
      toTempPreviewRow(listing, details[i]!.exactMatch),
    ),
  );
  return preparePlaygroundHandoff(selection, "continue");
}

it("keeps source terms and registry images through the native Continue action", async () => {
  await openSharedCatalog(catalog);
  lookup.mockResolvedValueOnce(
    Response.json({ results: [candidate(1, "Amber Trial")] }),
  );
  const { status, draft } = await continueFromPlayground();
  expect(status).toBe("ready");
  expect(draft.matchedRows?.map(prepareCatalogImportListing)).toMatchObject([
    {
      title: "AMBER TRIAL",
      price: 12.99,
      description: "double fan · Listed as very limited. Confirm availability.",
      cultivarReferenceId: "cr-ahs-1",
    },
    { title: "Wrong Name", cultivarReferenceId: null },
    { title: "Missing", cultivarReferenceId: null },
    { title: "Other ID", cultivarReferenceId: null },
    { title: "Unknown", price: null, cultivarReferenceId: null },
  ]);
  expect(draft.matchedRows?.[0]?.match?.imageUrl).toBe(
    "https://registry.invalid/image",
  );
  expect(JSON.stringify(draft)).not.toContain("preview.invalid");
});

it("keeps duplicate names together for review and rejects repeated IDs", async () => {
  const rows = [
    row("Trial", 1),
    row("TRIAL", 2, false),
    row("Second", 3),
    row("Third", 3),
  ];
  await openSharedCatalog({ ...catalog, rows });
  const { draft } = await continueFromPlayground();
  expect(lookup).not.toHaveBeenCalled();
  expect(draft.matchedRows!.every((r) => !r.match)).toBe(true);
  expect(getCatalogImportRowDisposition(draft.matchedRows![1]!)).toBe("issue");
});

it("retries the entire catalog after a timeout without saving partially linked rows", async () => {
  const rows = Array.from({ length: 274 }, (_, i) =>
    row("Trial " + i, i, i < 269),
  );
  const controller = new AbortController();
  const first = () =>
    Response.json({
      results: rows.slice(0, 250).map(({ name }, i) => candidate(i, name)),
    });
  lookup
    .mockResolvedValueOnce(first())
    .mockImplementationOnce(async (_url, init) => {
      controller.abort();
      init?.signal?.throwIfAborted();
      return mixed();
    });
  await expect(
    openSharedCatalog({ ...catalog, rows }, undefined, controller.signal),
  ).rejects.toMatchObject({ reason: "network" });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
  expect(
    lookup.mock.calls.map(([, init]) => requestBody(init).names.length),
  ).toEqual([250, 19]);
  lookup.mockResolvedValueOnce(first()).mockResolvedValueOnce(
    Response.json({
      results: rows
        .slice(250, 269)
        .map(({ name }, i) => candidate(i + 250, name)),
    }),
  );
  await openSharedCatalog({ ...catalog, rows });
  const saved = getTempListSnapshot().listings;
  expect(saved).toHaveLength(274);
  expect(saved.filter((r) => r.cultivarReferenceId)).toHaveLength(269);
  expect(saved[273]?.name).toBe("Trial 273");
});

it("retains the current list if a requested replacement cannot verify all IDs", async () => {
  const original = [createTempListing("Original")];
  writeTempList(original);
  const pending = (await openSharedCatalog(catalog))!;
  expect(lookup).not.toHaveBeenCalled();
  lookup.mockRejectedValueOnce(new Error("offline"));
  await expect(pending.replace()).rejects.toMatchObject({ reason: "network" });
  lookup.mockResolvedValueOnce(Response.json({ results: [] }));
  await expect(pending.replace()).rejects.toMatchObject({ reason: "network" });
  expect(getTempListSnapshot().listings).toEqual(original);
  await pending.replace();
  expect(getTempListSnapshot().listings[0]?.cultivarReferenceId).toBe(
    "cr-ahs-1",
  );
});

it("keeps another tab's changes while waiting on matching", async () => {
  const other = [createTempListing("Other list")];
  lookup.mockImplementationOnce(async () => {
    writeTempList(other);
    return mixed();
  });
  await expect(openSharedCatalog(catalog)).rejects.toMatchObject({
    reason: "changed",
  });
  expect(getTempListSnapshot().listings).toEqual(other);
  expect(await get(key)).toBeUndefined();
});

it("checks for new unfinished input without relying on storage events", async () => {
  const incoming = { version: 3, projectId: "other" };
  lookup.mockImplementationOnce(async () => {
    await set(key, incoming);
    localStorage.setItem("daylily-catalog:temp-review", "new batch");
    return mixed();
  });
  await expect(openSharedCatalog(catalog)).rejects.toMatchObject({
    reason: "pending",
  });
  expect(await get(key)).toEqual(incoming);
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
});

it("preserves a new link or a deliberate unlink without another lookup", async () => {
  await openSharedCatalog(catalog);
  for (const id of ["cr-ahs-99", null]) {
    const changed = getTempListSnapshot().listings.map((entry, i) =>
      i === 0 ? { ...entry, cultivarReferenceId: id } : entry,
    );
    writeTempList(changed);
    expect(await openSharedCatalog(catalog)).toBeNull();
    expect(getTempListSnapshot().listings).toEqual(changed);
  }
  expect(lookup).toHaveBeenCalledOnce();
  expect(await get(key)).toBeUndefined();
});
