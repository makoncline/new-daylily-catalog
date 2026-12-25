import "fake-indexeddb/auto";
import { del, get, set } from "idb-keyval";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { preparePreviewCopy } from "@/app/catalog-importer/preview/handoff";
import type { PreviewCatalog } from "@/app/catalog-importer/preview/types";
import {
  createTempListing,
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
import { readCatalogImporterDraft } from "@/lib/catalog-importer-draft";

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
  await preparePreviewCopy(catalog, "edit");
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
  await preparePreviewCopy(catalog, "edit");
  expect(lookup).toHaveBeenCalledOnce();
});

it("keeps source terms on upgrade and resumes the same edited import without another lookup", async () => {
  const first = await preparePreviewCopy(catalog, "upgrade");
  const draft = (await readCatalogImporterDraft())!;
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
  const edited = { ...draft, importListTitle: "My saved changes" };
  await set(key, edited);
  lookup.mockRejectedValue(new Error("offline"));
  expect(await preparePreviewCopy(catalog, "upgrade")).toEqual(first);
  expect(await get(key)).toEqual(edited);
  expect(lookup).toHaveBeenCalledOnce();
});

it("keeps an offline free copy unlinked even when the registry returns", async () => {
  lookup.mockRejectedValueOnce(new Error("offline"));
  await preparePreviewCopy(catalog, "edit");
  await preparePreviewCopy(catalog, "upgrade");
  expect(lookup).toHaveBeenCalledOnce();
  expect(
    (await readCatalogImporterDraft())?.matchedRows?.every((r) => !r.match),
  ).toBe(true);
});

it("preserves existing links when a recheck fails and permits retry", async () => {
  await preparePreviewCopy(catalog, "edit");
  const saved = localStorage.getItem(TEMP_LIST_STORAGE_KEY);
  lookup.mockResolvedValueOnce(
    Response.json({ results: [candidate(1, "Changed")] }),
  );
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(saved);
  expect(await get(key)).toBeUndefined();
  lookup.mockResolvedValueOnce(
    Response.json({ results: [candidate(1, "Amber Trial")] }),
  );
  await preparePreviewCopy(catalog, "upgrade");
  expect(
    (await readCatalogImporterDraft())?.matchedRows?.[0]?.match
      ?.cultivarReferenceId,
  ).toBe("cr-ahs-1");
});

it("keeps duplicate names together for review and rejects repeated IDs", async () => {
  const rows = [
    row("Trial", 1),
    row("TRIAL", 2, false),
    row("Second", 3),
    row("Third", 3),
  ];
  await preparePreviewCopy({ ...catalog, rows }, "upgrade");
  expect(lookup).not.toHaveBeenCalled();
  const saved = (await readCatalogImporterDraft())!.matchedRows!;
  expect(saved.every((r) => !r.match)).toBe(true);
  expect(getCatalogImportRowDisposition(saved[1]!)).toBe("issue");
});

it("retains completed batches and every seller row when the next batch times out", async () => {
  const rows = Array.from({ length: 274 }, (_, i) =>
    row("Trial " + i, i, i < 269),
  );
  const controller = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValue(controller.signal);
  lookup
    .mockResolvedValueOnce(
      Response.json({
        results: rows.slice(0, 250).map(({ name }, i) => candidate(i, name)),
      }),
    )
    .mockImplementationOnce(async (_url, init) => {
      controller.abort(new DOMException("Deadline reached", "TimeoutError"));
      init?.signal?.throwIfAborted();
      return mixed();
    });
  await preparePreviewCopy({ ...catalog, rows }, "upgrade");
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(timeout).toHaveBeenCalledExactlyOnceWith(4000);
  expect(
    lookup.mock.calls.every(([, init]) => init?.signal === controller.signal),
  ).toBe(true);
  expect(
    lookup.mock.calls.map(([, init]) => requestBody(init).names.length),
  ).toEqual([250, 19]);
  const saved = (await readCatalogImporterDraft())!.matchedRows!;
  expect(saved).toHaveLength(274);
  expect(saved.filter((r) => r.match)).toHaveLength(250);
  expect(saved[273]?.title).toBe("Trial 273");
});

it.each(["edit", "upgrade"] as const)(
  "keeps another tab's list during %s",
  async (intent) => {
    const other = [createTempListing("Other list")];
    lookup.mockImplementationOnce(async () => {
      writeTempList(other);
      return mixed();
    });
    await expect(preparePreviewCopy(catalog, intent)).rejects.toMatchObject({
      reason: "conflict",
    });
    expect(getTempListSnapshot().listings).toEqual(other);
    expect(await get(key)).toBeUndefined();
  },
);

it("keeps a new import that appears while the registry responds", async () => {
  const incoming = { version: 3, projectId: "other" };
  lookup.mockImplementationOnce(async () => {
    await set(key, incoming);
    throw new Error("Offline");
  });
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(await get(key)).toEqual(incoming);
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
});

it("preserves a seller's new link and stops before checking the original ID", async () => {
  await preparePreviewCopy(catalog, "edit");
  const changed = getTempListSnapshot().listings.map((entry, i) =>
    i === 0 ? { ...entry, cultivarReferenceId: "cr-ahs-99" } : entry,
  );
  writeTempList(changed);
  await preparePreviewCopy(catalog, "edit");
  await expect(preparePreviewCopy(catalog, "upgrade")).rejects.toMatchObject({
    reason: "conflict",
  });
  expect(getTempListSnapshot().listings).toEqual(changed);
  expect(lookup).toHaveBeenCalledOnce();
  expect(await get(key)).toBeUndefined();
});
