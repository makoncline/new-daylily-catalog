import "fake-indexeddb/auto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { PlaygroundImport } from "@/app/(public)/playground/_components/playground-import";
import { del, get, set } from "idb-keyval";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPlaygroundImportDraft,
  preparePlaygroundHandoff,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  toTempPreviewRow,
  type TempListing,
} from "@/app/(public)/playground/_lib/temp-list";
import { writeTempList } from "@/app/(public)/playground/_lib/temp-list-store";
import { CATALOG_IMPORT_DRAFT_STORAGE_KEY } from "@/config/catalog-importer";
import {
  getCatalogImportRowDisposition,
  type CultivarMatchCandidate,
} from "@/lib/catalog-importer";
import { readCatalogImporterDraft } from "@/lib/catalog-importer-draft";
import { getCatalogImporterSubmissionSample } from "@/lib/catalog-importer-submission-sample";

const push = vi.fn();
const capture = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/analytics/posthog", () => ({ capturePosthogEvent: capture }));

const happyReturnsMatch: CultivarMatchCandidate = {
  bloomSizeIn: 3.15,
  bloomSeason: "E",
  color: "Light canary yellow self",
  confidence: 100,
  cultivarReferenceId: "cr-happy-returns",
  displayName: "Happy Returns",
  form: "Single",
  hybridizer: "Apps",
  imageAsset: null,
  imageUrl: null,
  listingCount: 12,
  normalizedName: "happy returns",
  ploidy: "Dip",
  rebloom: true,
  scapeHeightIn: 18,
  year: 1986,
};

const linkedListing: TempListing = {
  id: "listing-uuid-1",
  name: "Happy Returns (Divided 2026)",
  price: 15.5,
  description: "Bright yellow rebloomer\nDivided this spring",
  privateNote: "North bed\nRow 2",
  lists: ["Spring Sale"],
  cultivarReferenceId: "cr-happy-returns",
  extraFields: [{ label: "Bed", value: "B2" }],
};

const unmatchedListing: TempListing = {
  id: "listing-uuid-2",
  name: "Seedling - 2",
  price: 0,
  description: "",
  privateNote: "Keep for club sale",
  lists: ["  spring sale  "],
  cultivarReferenceId: null,
};

function select(...listings: TempListing[]) {
  return selectPlaygroundListingsForImport(
    listings.map((listing) =>
      toTempPreviewRow(
        listing,
        listing.cultivarReferenceId === happyReturnsMatch.cultivarReferenceId
          ? happyReturnsMatch
          : null,
      ),
    ),
  );
}

afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  await del(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
  vi.unstubAllGlobals();
});

describe("Playground import draft preparation", () => {
  it("keeps Playground rows and notes out of upload sampling", () => {
    const draft = createPlaygroundImportDraft(
      select(linkedListing, unmatchedListing),
    );
    expect(draft.projectId).toMatch(/^playground-/);
    expect(draft.parsedSpreadsheet?.source).toBe("playground");
    expect(draft.importListTitle).toBe("Spring Sale");
    expect(draft.matchedRows).toHaveLength(2);

    const sample = getCatalogImporterSubmissionSample({
      headerRowIndex: draft.headerRowIndex,
      importId: draft.projectId!,
      mapping: draft.mapping,
      parsedSpreadsheet: draft.parsedSpreadsheet!,
      resultCounts: {
        issueCount: 0,
        matchedCount: 1,
        readyCount: 2,
        reviewCount: 0,
        rowCount: 2,
        warningCount: 0,
      },
      selectedSheetIndex: draft.selectedSheetIndex,
    });
    expect(sample).toBeNull();
  });

  it("omits importListTitle when rows have partial or multiple lists", () => {
    expect(
      select(linkedListing, { ...unmatchedListing, lists: [] }).sharedListTitle,
    ).toBeUndefined();
    expect(
      select(linkedListing, { ...unmatchedListing, lists: ["Fall Sale"] })
        .sharedListTitle,
    ).toBeUndefined();
  });

  it("excludes invalid rows, duplicate row IDs, and unverified cultivar links while flagging duplicate identities for review", () => {
    const invalidRows: TempListing[] = [
      { ...unmatchedListing, id: "blank-name", name: "   " },
      { ...unmatchedListing, id: "neg-price", price: -5 },
      {
        ...unmatchedListing,
        id: "missing-link",
        cultivarReferenceId: "cr-missing",
      },
      { ...unmatchedListing, id: "   ", name: "No ID" },
      { ...unmatchedListing, id: "x".repeat(280), name: "Too Long ID" },
      { ...unmatchedListing, id: linkedListing.id, name: "Duplicate Row ID" },
    ];
    const duplicateIdentity: TempListing = {
      ...linkedListing,
      id: "listing-uuid-dup",
      price: 20,
    };

    const selection = select(linkedListing, duplicateIdentity, ...invalidRows);
    expect(selection.valid.map((row) => row.listing.id)).toEqual([
      "listing-uuid-1",
      "listing-uuid-dup",
    ]);
    expect(selection.skipped).toBe(invalidRows.length);
    expect(selection.duplicates).toBe(1);
    const draft = createPlaygroundImportDraft(selection);
    expect(draft.matchedRows).toHaveLength(2);
    expect(getCatalogImportRowDisposition(draft.matchedRows![0]!)).toBe(
      "ready",
    );
    expect(getCatalogImportRowDisposition(draft.matchedRows![1]!)).toBe(
      "issue",
    );
    expect(draft.matchedRows![1]!.duplicateOfSourceRow).toBe(2);
  });
});

describe("Playground handoff safety", () => {
  it("keeps the import ID if a cultivar lookup adds details on reload", async () => {
    writeTempList([linkedListing]);
    const initial = createPlaygroundImportDraft(select(linkedListing));
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, initial);
    const updated = toTempPreviewRow(linkedListing, {
      ...happyReturnsMatch,
      color: "yellow",
      awardNames: "Award",
    });
    const resumed = await preparePlaygroundHandoff(
      selectPlaygroundListingsForImport([updated]),
      "sign-in",
    );
    expect(resumed.status).toBe("ready");
    expect(resumed.draft.projectId).toEqual(initial.projectId);
  });

  it("resumes the same catalog with the importer's changes, but gives a renamed flower a new import key after confirmation", async () => {
    writeTempList([unmatchedListing]);
    const selection = select(unmatchedListing);
    const original = createPlaygroundImportDraft(selection);
    const edit = {
      ...original,
      importListTitle: "Edited list",
      importListId: "saved-list",
    };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, edit);
    const retry = await preparePlaygroundHandoff(selection, "sign-in");
    expect(retry.draft).toMatchObject(edit);

    const renamed = { ...unmatchedListing, name: "Seedling B" };
    writeTempList([renamed]);
    const next = select(renamed);
    const prompt = await preparePlaygroundHandoff(next, "sign-in");
    expect(prompt.status).toBe("confirm-overwrite");
    expect(await readCatalogImporterDraft()).toMatchObject(edit);

    const result = await preparePlaygroundHandoff(
      next,
      "sign-in",
      prompt.draft,
    );
    expect(result.status).toBe("ready");
    expect(result.draft.projectId).not.toBe(original.projectId);
    expect(result.draft.importListId).toBeUndefined();
    expect(result.draft.matchedRows?.[0]?.title).toBe("Seedling B");
  });

  it("keeps an unreadable import and a draft saved in a second tab during account lookup", async () => {
    const old = { version: 99, rows: ["unrecognized"] };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, old);
    writeTempList([linkedListing]);
    const selection = select(linkedListing);
    await expect(
      preparePlaygroundHandoff(selection, "sign-in"),
    ).rejects.toThrow(/saved import changed/);
    expect(await get(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toEqual(old);

    await del(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
    const other = createPlaygroundImportDraft(select(unmatchedListing));
    vi.stubGlobal("fetch", async () => {
      await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, other);
      return Response.json({ viewerState: "anonymous" });
    });
    await expect(
      preparePlaygroundHandoff(selection, "continue"),
    ).rejects.toThrow(/saved import changed/);
    expect(await readCatalogImporterDraft()).toMatchObject(other);
  });

  it("stops before saving if Playground changes while checking the account", async () => {
    writeTempList([linkedListing]);
    vi.stubGlobal("fetch", async () => {
      writeTempList([unmatchedListing]);
      return Response.json({ viewerState: "anonymous" });
    });
    await expect(
      preparePlaygroundHandoff(select(linkedListing), "continue"),
    ).rejects.toThrow(/Playground catalog changed/);
    expect(await readCatalogImporterDraft()).toBeNull();
  });
});

describe("Continuing from Playground", () => {
  function start(viewer: Response) {
    const listings = [linkedListing, unmatchedListing];
    writeTempList(listings);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(viewer));
    render(
      <PlaygroundImport
        rows={select(...listings).rows}
        disabled={false}
        pendingReviewCount={1}
      />,
    );
    const proceed = screen.getByRole("button", {
      name: "Continue to my catalog",
    });
    fireEvent.click(proceed);
    return proceed;
  }

  it("keeps the previous draft on cancel and sends only aggregate counts after confirmation", async () => {
    const previous = createPlaygroundImportDraft(select(unmatchedListing));
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, previous);
    const proceed = start(Response.json({ viewerState: "anonymous" }));
    const panel = screen.getByRole("region", { name: "Save to your account" });
    expect(panel).toHaveTextContent("$12.99/month or $79.99/year");
    expect(panel).toHaveTextContent(
      "1 unreviewed entry stays in Playground review",
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep existing draft" }),
    );
    await waitFor(() => expect(proceed).toBeEnabled());
    expect(await readCatalogImporterDraft()).toMatchObject(previous);
    expect(capture).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(proceed);
    fireEvent.click(
      await screen.findByRole("button", { name: "Replace draft and continue" }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const draft = await readCatalogImporterDraft();
    expect(draft?.projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenCalledWith(
      "/catalog-importer/checkout?import_id=" + draft!.projectId!,
    );
    expect(capture.mock.calls).toEqual([
      [
        "catalog_import_previewed",
        {
          source: "playground",
          import_id: draft?.projectId,
          ready_count: 2,
          row_count: 2,
          matched_count: 1,
          issue_count: 0,
          review_count: 0,
          warning_count: 0,
        },
      ],
    ]);
  });

  it("keeps the free catalog and sends no preview when membership cannot be checked", async () => {
    start(new Response(null, { status: 503 }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not check your account",
    );
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
