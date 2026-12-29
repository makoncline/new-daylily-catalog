import { expectPrivateSelectors } from "./preview-sentry";
import "fake-indexeddb/auto";
import { File as NodeFile } from "node:buffer";
import { autocapturePropertiesForElement } from "posthog-js/lib/src/autocapture";
import {
  createPlaygroundImportDraft,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  createTempListSpreadsheet,
  toTempPreviewRow,
} from "@/app/(public)/playground/_lib/temp-list";
import { getTempListSnapshot } from "@/app/(public)/playground/_lib/temp-list-store";
import { openSharedCatalog } from "@/app/catalog-importer/preview/handoff";
import { CatalogImporterClient } from "@/app/(public)/catalog-importer/_components/catalog-importer-client";
import type { ComponentProps } from "react";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCatalogImporterWorkbench } from "@/app/(public)/catalog-importer/_hooks/use-catalog-importer-workbench";
import { CatalogImporterWorkbench as CatalogImporterWorkbenchComponent } from "@/app/(public)/catalog-importer/_components/catalog-importer-workbench";
import {
  createCatalogImportRows,
  createCatalogImportSampleSpreadsheet,
  type CatalogColumnMapping,
  type CultivarMatchCandidate,
  type CultivarNameMatchResult,
} from "@/lib/catalog-importer";
import { parseCatalogImportFile } from "@/lib/catalog-importer-file";
import type * as CatalogImporterFileModule from "@/lib/catalog-importer-file";
import type * as CatalogImporterDraftModule from "@/lib/catalog-importer-draft";
import {
  clearCatalogImporterDraft,
  readCatalogImporterDraft,
  writeCatalogImporterDraft,
  replaceCatalogImporterDraft,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import type {
  CatalogImporterViewerResolution,
  CatalogImporterViewerState,
} from "@/lib/catalog-importer-membership";

const capturePosthogEventMock = vi.hoisted(() => vi.fn());
const downloadCatalogImportFileMock = vi.hoisted(() =>
  vi.fn<typeof CatalogImporterFileModule.downloadCatalogImportFile>(),
);
const requestCultivarMatchesMock = vi.hoisted(() => vi.fn());
const routerPushMock = vi.hoisted(() => vi.fn());

type TestViewerState =
  | CatalogImporterViewerState
  | Extract<CatalogImporterViewerResolution["status"], "unavailable">;

function CatalogImporterWorkbench({
  viewerState = "anonymous",
  ...props
}: Omit<
  ComponentProps<typeof CatalogImporterWorkbenchComponent>,
  "viewerResolution"
> & {
  viewerState?: TestViewerState;
}) {
  const viewerResolution: CatalogImporterViewerResolution =
    viewerState === "unavailable"
      ? { status: "unavailable" }
      : { status: "ready", viewerState };
  return (
    <CatalogImporterWorkbenchComponent
      {...props}
      viewerResolution={viewerResolution}
    />
  );
}

const savedIdCandidate: CultivarMatchCandidate = {
  awardNames: null,
  bloomSizeIn: 7.5,
  bloomSeason: "Late",
  color: "Purple",
  confidence: 100,
  cultivarReferenceId: "cultivar-aw-shucks",
  displayName: "A.W. Shucks",
  form: "Spider",
  hybridizer: "Herrington",
  imageAsset: null,
  imageUrl: null,
  listingCount: 1,
  normalizedName: "a w shucks",
  ploidy: "Diploid",
  rebloom: true,
  scapeHeightIn: 26,
  year: 2014,
};

function createSavedIdMatchResults(): CultivarNameMatchResult[] {
  return [
    {
      candidates: [savedIdCandidate],
      exactMatch: savedIdCandidate,
      inputName: "A.W. Shucks",
      normalizedInput: "a.w. shucks",
    },
  ];
}

function createSavedIdDraft({ includePriceIssue = false } = {}) {
  const spreadsheet = {
    fileName: "saved-id.csv",
    sheets: [
      {
        name: "Catalog",
        rows: [
          ["name", "price", "Daylily Catalog ID"],
          ["A.W. Shucks", "12", "missing-id"],
          ...(includePriceIssue ? [["Trade Winds", "trade", ""]] : []),
        ],
      },
    ],
  };
  const mapping = {
    cultivarReferenceId: 2,
    description: null,
    price: 1,
    privateNote: null,
    title: 0,
  } satisfies CatalogColumnMapping;
  const sourceRows = createCatalogImportRows({
    headerRowIndex: 0,
    mapping,
    rows: spreadsheet.sheets[0]!.rows,
  });
  const initialDraft: CatalogImporterDraft = {
    projectId: "saved-id-project",
    activeReviewRowId: null,
    headerRowIndex: 0,
    mapping,
    matchedRows: sourceRows.map((row, index) =>
      index === 0
        ? {
            ...row,
            cultivarReferenceIdWarning: "missing-id",
            linkState: "pending",
          }
        : row,
    ),
    matchedRowsKey: "saved-id",
    parsedSpreadsheet: spreadsheet,
    selectedSheetIndex: 0,
    version: 3,
  };

  return initialDraft;
}

async function openPreview() {
  return screen.findByRole("region", {
    name: /Catalog preview ready|Spreadsheet processed/,
  });
}

vi.mock("@/lib/analytics/posthog", () => ({
  capturePosthogEvent: capturePosthogEventMock,
  getPosthogClient: async () => null,
}));

vi.mock("@/lib/catalog-importer-match-client", () => ({
  requestCultivarMatches: requestCultivarMatchesMock,
}));

vi.mock("@/lib/catalog-importer-file", async (importOriginal) => {
  const original = await importOriginal<typeof CatalogImporterFileModule>();
  return {
    ...original,
    downloadCatalogImportFile: downloadCatalogImportFileMock,
    parseCatalogImportFile: vi.fn(original.parseCatalogImportFile),
  };
});

vi.mock("@/lib/catalog-importer-draft", async (importOriginal) => {
  const original = await importOriginal<typeof CatalogImporterDraftModule>();
  return {
    ...original,
    replaceCatalogImporterDraft: vi.fn(original.replaceCatalogImporterDraft),
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPushMock }),
}));

describe("CatalogImporterWorkbench", () => {
  beforeEach(async () => {
    vi.unstubAllGlobals();
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        disconnect = vi.fn();
        observe(target: Element) {
          this.callback(
            [
              {
                contentRect: {
                  height: 224,
                  width: 800,
                },
                target,
              } as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        }
        unobserve = vi.fn();
      },
    );
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/catalog-importer");
    await clearCatalogImporterDraft();
    vi.mocked(replaceCatalogImporterDraft).mockClear();
    capturePosthogEventMock.mockClear();
    downloadCatalogImportFileMock.mockReset();
    downloadCatalogImportFileMock.mockResolvedValue(undefined);
    requestCultivarMatchesMock.mockReset();
    requestCultivarMatchesMock.mockResolvedValue([]);
    routerPushMock.mockReset();
  });

  it("blocks capture of a legacy Playground spreadsheet and its portaled details on cancel", async () => {
    const previewId = "76d615cb-3889-483f-ae1a-1ed7570f5253";
    const candidate = {
      ...savedIdCandidate,
      displayName: "Test Bloom",
      imageUrl: "/test-bloom.jpg",
      normalizedName: "test bloom",
      cultivarReferenceId: "cr-ahs-123",
    };
    requestCultivarMatchesMock.mockResolvedValue([
      {
        ...createSavedIdMatchResults()[0],
        exactMatch: candidate,
        candidates: [candidate],
      },
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ viewerState: "anonymous" })),
    );
    await openSharedCatalog({
      previewId,
      sourceName: "Test Garden",
      sourceUrl: "https://fixture.invalid",
      season: "2026",
      checkedAt: "2026-12-25",
      rows: [
        {
          name: candidate.displayName,
          priceCents: 1200,
          unit: "fan",
          sourceRow: "1",
          reference: {
            id: candidate.cultivarReferenceId,
            slug: "test-bloom",
          },
        },
      ],
    });
    const selection = selectPlaygroundListingsForImport(
      getTempListSnapshot().listings.map((listing) =>
        toTempPreviewRow(listing, candidate),
      ),
    );
    const legacy = createPlaygroundImportDraft(selection);
    const { projectId } = legacy;
    await writeCatalogImporterDraft({
      ...legacy,
      source: undefined,
      headerRowIndex: 0,
      mapping: {
        title: 0,
        price: 1,
        description: 2,
        privateNote: 3,
        cultivarReferenceId: 4,
      },
      parsedSpreadsheet: {
        ...createTempListSpreadsheet(selection.valid),
        source: "playground",
      },
      matchedRows: legacy.matchedRows!.map((row) => ({
        ...row,
        sourceRow: row.sourceRow + 1,
      })),
    });
    expect(projectId).toMatch(/^playground-/);
    history.replaceState(
      null,
      "",
      `/catalog-importer?checkout=canceled&import_id=${projectId}`,
    );
    render(<CatalogImporterClient />);
    const card = await screen.findByRole("button", {
      name: "View details for Test Bloom",
    });
    expect(card.closest("[id^='catalog-preview-row-']")).toHaveAttribute(
      "id",
      `catalog-preview-row-preview-${previewId}-1`,
    );
    expect(card.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    const row = card.closest<HTMLElement>("[id^='catalog-preview-row-']")!;
    expect(
      within(row).getByAltText("Test Bloom — Reference photo"),
    ).toBeVisible();
    expectPrivateSelectors(row, "Test Bloom", previewId);
    const click = () =>
      autocapturePropertiesForElement(card, {
        e: new MouseEvent("click"),
        maskAllElementAttributes: false,
        maskAllText: false,
        elementsChainAsString: true,
        disableCaptureUrlHashes: false,
      });
    expect(click()).toEqual({ explicitNoCapture: true, props: {} });
    // Reproduce the original exposure with the SDK serializer alone.
    const original = card.closest(".ph-no-capture")!;
    original.classList.remove("ph-no-capture");
    const raw = JSON.stringify(click().props);
    expect(raw).toContain(previewId);
    expect(raw).toContain("Test Bloom");
    original.classList.add("ph-no-capture");
    fireEvent.click(card);
    expect(
      await screen.findByRole("dialog", { name: "Test Bloom" }),
    ).toHaveClass("ph-no-capture", "sentry-block");
    expectPrivateSelectors(
      within(screen.getByRole("dialog")).getByAltText(
        "Test Bloom — Reference photo",
      ),
      "Test Bloom",
      previewId,
    );
    expect(capturePosthogEventMock).toHaveBeenCalledWith("checkout_canceled", {
      import_id: projectId,
    });
    expect(JSON.stringify(capturePosthogEventMock.mock.calls)).not.toContain(
      previewId,
    );
  });

  it("preserves a restored review but withholds preview and export when names use the private note column", async () => {
    const draft = createSavedIdDraft();
    draft.mapping.privateNote = draft.mapping.title;
    await writeCatalogImporterDraft(draft);
    const saved = await readCatalogImporterDraft();
    vi.mocked(replaceCatalogImporterDraft).mockClear();

    render(<CatalogImporterWorkbench initialDraft={saved} />);

    expect(
      screen.getByRole("button", { name: "Build catalog preview" }),
    ).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Finish" })).toBeNull();
    expect(requestCultivarMatchesMock).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Use private notes as names" }),
    );
    expect(screen.getByRole("button", { name: "Finish" })).toBeEnabled();
    expect(replaceCatalogImporterDraft).not.toHaveBeenCalled();
    expect(await readCatalogImporterDraft()).toEqual(saved);
  });

  it.each([false, true])(
    "checks original headings when a saved draft missed the private mapping (banner %s)",
    async (banner) => {
      const rows = [
        ...(banner ? [["Spring Inventory", "Daylily"]] : []),
        [banner ? "Selection" : "Daylily", "Private note"],
        ["Happy Returns", "Hold two for our customer"],
      ];
      const draft = createSavedIdDraft();
      draft.headerRowIndex = null;
      draft.mapping = {
        title: 1,
        privateNote: null,
        price: null,
        description: null,
        cultivarReferenceId: null,
      };
      draft.parsedSpreadsheet!.sheets.push({ name: "Sale", rows });
      draft.selectedSheetIndex = 1;
      draft.matchedRows = createCatalogImportRows({
        rows,
        headerRowIndex: null,
        mapping: draft.mapping,
      });
      draft.matchedRows.at(-1)!.description = "Saved edit";
      await writeCatalogImporterDraft(draft);
      const saved = await readCatalogImporterDraft();
      vi.mocked(replaceCatalogImporterDraft).mockClear();

      render(<CatalogImporterWorkbench initialDraft={saved} />);

      expect(screen.getByText("Check the cultivar name column")).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Build catalog preview" }),
      ).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Finish" })).toBeNull();
      expect(requestCultivarMatchesMock).not.toHaveBeenCalled();
      expect(replaceCatalogImporterDraft).not.toHaveBeenCalled();
      expect(await readCatalogImporterDraft()).toEqual(saved);
    },
  );

  it("opens clean restored drafts with separate columns directly even when name and note text match", async () => {
    const draft = createSavedIdDraft();
    draft.mapping.privateNote = 3;
    draft.matchedRows = draft.matchedRows!.map((row) => ({
      ...row,
      cultivarReferenceIdWarning: null,
      linkState: "linked",
      match: savedIdCandidate,
      privateNote: row.title,
    }));
    await writeCatalogImporterDraft(draft);
    const saved = await readCatalogImporterDraft();

    render(<CatalogImporterWorkbench initialDraft={saved} />);

    expect(
      screen.queryByRole("button", { name: "Use private notes as names" }),
    ).toBeNull();
    expect(
      screen.getByRole("region", { name: "Your catalog preview" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Finish" })).toBeEnabled();
  });

  it("starts directly with concise source choices", () => {
    render(<CatalogImporterWorkbench />);

    expect(
      screen.getByText("Drop a spreadsheet here, or choose a file"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Download template" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Use sample catalog" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Add listings manually" }),
    ).toBeVisible();
    expect(
      screen.getByRole("navigation", { name: "Catalog importer steps" }),
    ).toBeVisible();

    expect(
      screen.queryByText("Prepare a spreadsheet that imports perfectly"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/MVP imports/)).not.toBeInTheDocument();
  });

  it("builds the same preview from a manually entered listing", async () => {
    const candidate = {
      awardNames: null,
      bloomSizeIn: 7.5,
      bloomSeason: "Late",
      color: "Purple",
      confidence: 100,
      cultivarReferenceId: "cultivar-vanguard",
      displayName: "Vanguard",
      form: "Single",
      hybridizer: "Stamile",
      imageAsset: null,
      imageUrl: "https://example.com/vanguard.jpg",
      listingCount: 1,
      normalizedName: "vanguard",
      ploidy: "Tetraploid",
      rebloom: false,
      scapeHeightIn: 37,
      year: 2017,
    };
    requestCultivarMatchesMock.mockResolvedValue([
      {
        candidates: [candidate],
        exactMatch: candidate,
        inputName: "Vanguard",
        normalizedInput: "vanguard",
      },
    ]);
    render(<CatalogImporterWorkbench />);

    fireEvent.click(
      screen.getByRole("button", { name: "Add listings manually" }),
    );
    expect(screen.getByText("No listings added")).toBeVisible();
    const search = screen.getByLabelText("Search cultivar name");
    fireEvent.change(search, { target: { value: "Vanguard" } });
    expect(
      screen.queryByRole("button", { name: "Search" }),
    ).not.toBeInTheDocument();
    expect(requestCultivarMatchesMock).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("img", { name: "Vanguard reference photo" }),
    ).toBeVisible();
    expect(screen.queryByText("No cultivars found")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));

    expect(screen.getByText("1/10 listings")).toBeVisible();
    const linkedCultivarCell = screen.getByRole("cell", { name: /Vanguard/ });
    expect(linkedCultivarCell).toHaveTextContent("Vanguard — Stamile · 2017");
    expect(linkedCultivarCell).toHaveTextContent(
      'Purple · 7.5" bloom · 37" scape',
    );
    expect(screen.queryByLabelText("Name for row 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove Vanguard" }));
    expect(screen.getByText("0/10 listings")).toBeVisible();
    expect(screen.getByText("No listings added")).toBeVisible();

    fireEvent.change(search, { target: { value: "Vanguard" } });
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Build catalog preview" }),
    );
    await openPreview();
    await waitFor(async () => {
      const draft = await readCatalogImporterDraft();
      expect(draft?.parsedSpreadsheet?.sheets[0]?.rows[1]).toEqual([
        "Vanguard",
        "",
        "",
        "",
        "cultivar-vanguard",
      ]);
    });

    expect(
      within(
        screen.getByRole("region", { name: "Catalog listings" }),
      ).getByRole("heading", { name: "Vanguard" }),
    ).toBeVisible();
    expect(capturePosthogEventMock).toHaveBeenCalledWith(
      "catalog_import_previewed",
      expect.objectContaining({
        file_type: "csv",
        source: "manual",
      }),
    );
  });

  it("shows the next useful action when no listings are linked", () => {
    const spreadsheet = {
      fileName: "unlinked.csv",
      sheets: [
        {
          name: "Catalog",
          rows: [
            ["name", "price"],
            ["Mystery Bloom", "12"],
          ],
        },
      ],
    };
    const mapping = {
      cultivarReferenceId: null,
      description: null,
      price: 1,
      privateNote: null,
      title: 0,
    };
    const [sourceRow] = createCatalogImportRows({
      headerRowIndex: 0,
      mapping,
      rows: spreadsheet.sheets[0]!.rows,
    });
    const initialDraft: CatalogImporterDraft = {
      activeReviewRowId: null,
      headerRowIndex: 0,
      initialIssueCount: 0,
      initialReviewCount: 1,
      mapping,
      matchedRows: [
        {
          ...sourceRow!,
          identityReviewed: true,
          linkState: "intentionally-unmatched",
        },
      ],
      matchedRowsKey: "unlinked",
      parsedSpreadsheet: spreadsheet,
      selectedSheetIndex: 0,
      version: 3,
    };

    render(<CatalogImporterWorkbench initialDraft={initialDraft} />);

    expect(
      screen.getByRole("region", { name: "Spreadsheet processed" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: "1 listing is ready without a cultivar link",
      }),
    ).toBeVisible();
    expect(screen.getByText("No linked cultivars to preview")).toBeVisible();
    expect(
      screen.getByText("1 listing is saved without a cultivar link."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "View review decisions" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Clear filters" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "View review decisions" }),
    );

    expect(screen.getByText("Review complete")).toBeVisible();
    expect(screen.getByText("All 1 potential match reviewed.")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Reviewed without link 1" }),
    ).toBeVisible();
    expect(screen.getByText("Mystery Bloom")).toBeVisible();
  });

  it("pins only the row and mapped name columns in the spreadsheet preview", () => {
    const initialDraft: CatalogImporterDraft = {
      activeReviewRowId: null,
      headerRowIndex: 0,
      mapping: {
        cultivarReferenceId: null,
        description: 0,
        price: 1,
        privateNote: null,
        title: 3,
      },
      matchedRows: null,
      matchedRowsKey: null,
      parsedSpreadsheet: {
        fileName: "reordered.csv",
        sheets: [
          {
            name: "Catalog",
            rows: [
              ["description", "price", "notes", "name", "unmapped"],
              ["Orange flower", "12", "front bed", "Example Daylily", "x"],
            ],
          },
        ],
      },
      selectedSheetIndex: 0,
      version: 3,
    };

    render(<CatalogImporterWorkbench initialDraft={initialDraft} />);

    const spreadsheetPreview = screen
      .getByRole("heading", { name: "Spreadsheet preview" })
      .closest("section");
    const pinnedColumns = spreadsheetPreview?.querySelector(
      '[data-slot="data-table-pinned-left"]',
    );
    const scrollableColumns = spreadsheetPreview?.querySelector(
      '[data-slot="data-table-scrollable"]',
    );

    expect(
      within(pinnedColumns as HTMLElement)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Row", "D"]);
    expect(
      within(scrollableColumns as HTMLElement)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["B", "A", "C", "E"]);
  });

  it("keeps the ID of a moved manual listing and gives a replacement its own ID", async () => {
    const rows = [["Name"], ["Purple Dusk"], ["Pink Dawn"], ["Yellow Sun"]];
    const mapping = {
      title: 0,
      price: null,
      description: null,
      privateNote: null,
      cultivarReferenceId: null,
    };
    const matchedRows = createCatalogImportRows({
      rows,
      headerRowIndex: 0,
      mapping,
    });
    const draft: CatalogImporterDraft = {
      ...createSavedIdDraft(),
      mapping,
      matchedRows,
      parsedSpreadsheet: {
        fileName: "Manual.csv",
        source: "manual",
        sheets: [{ name: "Listings", rows }],
      },
      importListId: "garden-list",
      importOwnerId: "owner",
      projectId: "garden",
    };
    await writeCatalogImporterDraft(draft);
    const editor = renderHook(() => useCatalogImporterWorkbench(draft));
    act(() => editor.result.current.removeManualCatalogRow(2));
    act(() => editor.result.current.removeManualCatalogRow(1));
    await act(async () => {
      editor.result.current.addManualCatalogRow({ name: "New Bloom" });
      await editor.result.current.flushDraft();
    });
    editor.unmount();
    const restored = await readCatalogImporterDraft();
    expect(restored).toMatchObject({
      importListId: "garden-list",
      importOwnerId: "owner",
      projectId: "garden",
    });
    const { result } = renderHook(() => useCatalogImporterWorkbench(restored));
    await act(async () => {
      await result.current.buildCatalogPreview();
    });
    const [moved, added] = result.current.matchedRows!;
    expect(moved).toMatchObject({
      title: "Yellow Sun",
      sourceRow: 2,
      id: matchedRows[2]!.id,
    });
    expect(matchedRows.map((row) => row.id)).not.toContain(added!.id);
    expect(result.current.getOriginalImportRow(moved!.id)?.title).toBe(
      "Yellow Sun",
    );
    act(() => result.current.leaveRowUnmatched(moved!.id));
    await act(async () => {
      result.current.updateImportRow(moved!.id, {
        price: 31,
        description: "",
        privateNote: "",
      });
      await result.current.flushDraft();
    });
    expect((await readCatalogImporterDraft())?.matchedRows?.[0]).toMatchObject({
      id: moved!.id,
      price: 31,
      linkState: "intentionally-unmatched",
    });
  });

  it("keeps the source ID when remapping a price and restores it when returning to the original name column", async () => {
    const draft = createSavedIdDraft();
    await writeCatalogImporterDraft(draft);
    const original = draft.matchedRows![0]!.id;
    const { result } = renderHook(() => useCatalogImporterWorkbench(draft));
    const rebuild = async (field: "price" | "title", column: number | null) => {
      act(() => result.current.handleMappingChange(field, column));
      await act(async () => {
        await result.current.buildCatalogPreview();
      });
      return result.current.matchedRows![0]!.id;
    };
    expect(await rebuild("price", null)).toBe(original);
    expect(await rebuild("title", 1)).not.toBe(original);
    expect(await rebuild("title", 0)).toBe(original);
  });

  it("requires a sheet choice before preparing a multi-sheet workbook", async () => {
    const initialDraft: CatalogImporterDraft = {
      activeReviewRowId: null,
      headerRowIndex: null,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: null,
        privateNote: null,
        title: null,
      },
      matchedRows: null,
      matchedRowsKey: null,
      parsedSpreadsheet: {
        fileName: "multiple-sheets.xlsx",
        sheets: [
          {
            name: "Archive",
            rows: [["name"], ["Old Listing"]],
          },
          {
            name: "Current Catalog",
            rows: [
              ["name", "price"],
              ["Current Listing", "12"],
            ],
          },
        ],
      },
      selectedSheetIndex: -1,
      version: 3,
    };

    render(<CatalogImporterWorkbench initialDraft={initialDraft} />);

    expect(screen.getByText("· 2 sheets")).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Spreadsheet sheet" }),
    ).toHaveTextContent("Select a sheet");
    expect(
      screen.queryByRole("heading", { name: "Map your columns" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("combobox", { name: "Spreadsheet sheet" }),
    );
    fireEvent.click(
      await screen.findByRole("option", {
        name: "Current Catalog · 2 rows",
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Map your columns" }),
    ).toBeVisible();
    expect(
      screen.getByRole("region", {
        name: "First 2 rows of Current Catalog",
      }),
    ).toBeVisible();
  });

  it("tracks sample imports with aggregate properties only", async () => {
    render(<CatalogImporterWorkbench />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));
    expect(
      screen.queryByRole("button", { name: "Reset" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Spreadsheet preview" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Hide spreadsheet preview" }),
    ).not.toBeInTheDocument();
    const uploadedSpreadsheet = screen.getByRole("region", {
      name: "Uploaded spreadsheet",
    });
    const spreadsheetPreview = screen.getByRole("heading", {
      name: "Spreadsheet preview",
    });
    const spreadsheetPreviewSection = spreadsheetPreview.closest("section");
    expect(
      spreadsheetPreviewSection?.querySelector('[data-density="compact"]'),
    ).not.toBeNull();
    const pinnedPreviewColumns = spreadsheetPreviewSection?.querySelector(
      '[data-slot="data-table-pinned-left"]',
    );
    const scrollablePreviewColumns = spreadsheetPreviewSection?.querySelector(
      '[data-slot="data-table-scrollable"]',
    );
    expect(pinnedPreviewColumns).not.toBeNull();
    expect(scrollablePreviewColumns).not.toBeNull();
    expect(
      within(pinnedPreviewColumns as HTMLElement).getByRole("columnheader", {
        name: "Row",
      }),
    ).toBeVisible();
    expect(
      within(pinnedPreviewColumns as HTMLElement).getByRole("columnheader", {
        name: "A",
      }),
    ).toBeVisible();
    expect(
      within(scrollablePreviewColumns as HTMLElement).getByRole(
        "columnheader",
        { name: "B" },
      ),
    ).toBeVisible();
    const columnMapping = screen.getByRole("heading", {
      name: "Map your columns",
    });
    const buildPreview = await screen.findByRole("button", {
      name: "Build catalog preview",
    });
    for (const [earlier, later] of [
      [uploadedSpreadsheet, spreadsheetPreview],
      [spreadsheetPreview, columnMapping],
      [columnMapping, buildPreview],
    ] as const) {
      expect(
        earlier.compareDocumentPosition(later) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    fireEvent.click(buildPreview);

    await waitFor(() => {
      expect(capturePosthogEventMock).toHaveBeenCalledWith(
        "catalog_import_previewed",
        expect.objectContaining({
          file_type: "csv",
          issue_count: 1,
          matched_count: 0,
          ready_count: 0,
          review_count: 10,
          row_count: 10,
          sheet_count: 1,
          source: "sample",
        }),
      );
    });
    await openPreview();
    fireEvent.click(screen.getByRole("button", { name: "Prepare" }));
    expect(
      screen.getByRole("heading", { name: "Map your columns" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Start over with this file" }),
    ).not.toBeInTheDocument();
  });

  it.each(["success", "error"])(
    "keeps a newer manual source when an old file parse ends with %s",
    async (outcome) => {
      let finishReading!: () => void;
      const file = new File([""], "obsolete.csv", { type: "text/csv" });
      Object.defineProperty(file, "text", {
        value: () =>
          new Promise<string>((resolve, reject) => {
            finishReading = () =>
              outcome === "success"
                ? resolve("name,price\nObsolete Bloom,19")
                : reject(new Error("Obsolete parse failure"));
          }),
      });
      const editor = renderHook(() => useCatalogImporterWorkbench());
      let loaded!: Promise<boolean>;
      act(() => {
        loaded = editor.result.current.loadFile(file);
      });
      expect(editor.result.current.readingFile).toBe(true);
      act(() => editor.result.current.loadManualCatalog());
      act(() =>
        editor.result.current.addManualCatalogRow({
          name: "Keep Manual Bloom",
        }),
      );
      await act(() => editor.result.current.flushDraft());
      const savedManual = await readCatalogImporterDraft();
      expect(savedManual?.parsedSpreadsheet?.source).toBe("manual");
      expect(savedManual?.parsedSpreadsheet?.sheets[0]?.rows[1]?.[0]).toBe(
        "Keep Manual Bloom",
      );
      let oldResult!: boolean;
      await act(async () => {
        finishReading();
        oldResult = await loaded;
        await editor.result.current.flushDraft();
      });
      expect(await readCatalogImporterDraft()).toEqual(savedManual);
      expect(editor.result.current.parsedSpreadsheet?.source).toBe("manual");
      expect(editor.result.current.fileError).toBeNull();
      expect(oldResult).toBe(false);
    },
  );

  it("cancels a candidate search without canceling the row candidates", async () => {
    let finishClose!: (results: CultivarNameMatchResult[]) => void;
    let finishSearch!: (results: CultivarNameMatchResult[]) => void;
    requestCultivarMatchesMock
      .mockImplementationOnce(
        () =>
          new Promise<CultivarNameMatchResult[]>((resolve) => {
            finishClose = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<CultivarNameMatchResult[]>((resolve) => {
            finishSearch = resolve;
          }),
      );
    const draft = createSavedIdDraft();
    const row = { ...draft.matchedRows![0]!, cultivarReferenceIdWarning: null };
    draft.matchedRows = [row];
    const { result } = renderHook(() => useCatalogImporterWorkbench(draft));
    let search!: Promise<void>;
    act(() => {
      result.current.openReviewRow(row);
      search = result.current.searchCandidates(row, "Another Bloom");
      result.current.resetCandidateSearch(row);
    });
    await act(async () => {
      finishClose(createSavedIdMatchResults());
    });
    expect(result.current.candidateResult?.candidates).toEqual([
      savedIdCandidate,
    ]);
    await act(async () => {
      finishSearch(createSavedIdMatchResults());
      await search;
    });
    expect(result.current.searchCandidateResult).toBeNull();
    expect(result.current.candidateResult?.candidates).toEqual([
      savedIdCandidate,
    ]);
  });

  it("keeps reading a replacement file when the obsolete parse finishes", async () => {
    let finishOld!: (contents: string) => void;
    let finishNew!: (contents: string) => void;
    const oldFile = new File([""], "old.csv");
    const newFile = new File([""], "new.csv");
    Object.defineProperty(oldFile, "text", {
      value: () =>
        new Promise<string>((resolve) => {
          finishOld = resolve;
        }),
    });
    Object.defineProperty(newFile, "text", {
      value: () =>
        new Promise<string>((resolve) => {
          finishNew = resolve;
        }),
    });
    const editor = renderHook(() => useCatalogImporterWorkbench());
    let oldLoad!: Promise<boolean>;
    let newLoad!: Promise<boolean>;
    act(() => {
      oldLoad = editor.result.current.loadFile(oldFile);
    });
    act(() => editor.result.current.loadManualCatalog());
    await act(() => editor.result.current.resetImporter());
    act(() => {
      newLoad = editor.result.current.loadFile(newFile);
    });
    await act(async () => {
      finishOld("name,price\nObsolete Bloom,19");
      expect(await oldLoad).toBe(false);
    });
    expect(editor.result.current.readingFile).toBe(true);
    expect(editor.result.current.parsedSpreadsheet).toBeNull();
    await act(async () => {
      finishNew("name,price\nKeep New Bloom,23");
      expect(await newLoad).toBe(true);
      await editor.result.current.flushDraft();
    });
    expect(editor.result.current.readingFile).toBe(false);
    expect(
      (await readCatalogImporterDraft())?.parsedSpreadsheet?.fileName,
    ).toBe("new.csv");
  });

  it("does not advance a cleared multi-sheet upload after its pending save finishes", async () => {
    vi.mocked(parseCatalogImportFile).mockResolvedValueOnce({
      fileName: "multi.xlsx",
      sheets: [
        { name: "First", rows: [["name"], ["First Bloom"]] },
        { name: "Second", rows: [["name"], ["Second Bloom"]] },
      ],
    });
    const original = await vi.importActual<typeof CatalogImporterDraftModule>(
      "@/lib/catalog-importer-draft",
    );
    let finishSave!: () => void;
    const heldSave = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    vi.mocked(replaceCatalogImporterDraft).mockImplementationOnce(
      async (draft, expected) => {
        await heldSave;
        return original.replaceCatalogImporterDraft(draft, expected);
      },
    );
    const editor = renderHook(() => useCatalogImporterWorkbench());
    let loaded!: Promise<boolean>;
    act(() => {
      loaded = editor.result.current.loadFile(new File([""], "multi.xlsx"));
    });
    await waitFor(() =>
      expect(editor.result.current.parsedSpreadsheet?.fileName).toBe(
        "multi.xlsx",
      ),
    );
    act(() => {
      void editor.result.current.resetImporter();
    });
    await act(async () => {
      finishSave();
      expect(await loaded).toBe(false);
      await editor.result.current.flushDraft();
    });
    expect(editor.result.current.liveAnnouncement).toBe(
      "Local progress cleared.",
    );
    expect(await readCatalogImporterDraft()).toBeNull();
  });

  it.each(["preview", "saved ID rematch"] as const)(
    "keeps a newer mounted draft after an old %s completes",
    async (operation) => {
      let finishMatching!: (results: CultivarNameMatchResult[]) => void;
      requestCultivarMatchesMock.mockReturnValue(
        new Promise<CultivarNameMatchResult[]>((resolve) => {
          finishMatching = resolve;
        }),
      );
      const initialDraft = createSavedIdDraft();
      await writeCatalogImporterDraft(initialDraft);
      const oldEditor = renderHook(() =>
        useCatalogImporterWorkbench(initialDraft),
      );
      let oldOperation!: Promise<unknown>;
      act(() => {
        oldOperation =
          operation === "preview"
            ? oldEditor.result.current.buildCatalogPreview()
            : oldEditor.result.current.clearCultivarReferenceIdIssues([
                "source-row-2",
              ]);
      });
      await waitFor(() =>
        expect(requestCultivarMatchesMock).toHaveBeenCalledOnce(),
      );
      await oldEditor.result.current.flushDraft();
      const sourceBeforeMatch = await readCatalogImporterDraft();
      expect(sourceBeforeMatch?.parsedSpreadsheet?.fileName).toBe(
        "saved-id.csv",
      );
      if (operation === "preview") {
        expect(sourceBeforeMatch?.matchedRows).toBeNull();
      }
      oldEditor.unmount();
      const newEditor = renderHook(() =>
        useCatalogImporterWorkbench(sourceBeforeMatch),
      );
      await act(() => newEditor.result.current.resetImporter());
      act(() => newEditor.result.current.loadManualCatalog());
      act(() =>
        newEditor.result.current.addManualCatalogRow({
          name: "New Mount Bloom",
        }),
      );
      await act(() => newEditor.result.current.flushDraft());
      const savedManual = await readCatalogImporterDraft();
      expect(savedManual?.parsedSpreadsheet?.source).toBe("manual");
      expect(savedManual?.parsedSpreadsheet?.sheets[0]?.rows[1]?.[0]).toBe(
        "New Mount Bloom",
      );
      await act(async () => {
        finishMatching(createSavedIdMatchResults());
        await oldOperation;
        await oldEditor.result.current.flushDraft();
      });
      expect(await readCatalogImporterDraft()).toEqual(savedManual);
      expect(newEditor.result.current.parsedSpreadsheet?.source).toBe("manual");
    },
  );

  it("saves the spreadsheet before cultivar matching finishes", async () => {
    let finishMatching!: (value: []) => void;
    requestCultivarMatchesMock.mockReturnValue(
      new Promise<[]>((resolve) => {
        finishMatching = resolve;
      }),
    );
    render(<CatalogImporterWorkbench />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));

    expect(requestCultivarMatchesMock).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Build catalog preview" }),
    );
    const processingStatus = await screen.findByRole("status", {
      name: "Building catalog preview",
    });
    expect(processingStatus).toBeVisible();
    await waitFor(() =>
      expect(requestCultivarMatchesMock).toHaveBeenCalledOnce(),
    );
    await waitFor(() =>
      expect(processingStatus).toHaveTextContent("Matching cultivar names"),
    );
    expect(processingStatus).toHaveTextContent("Matching cultivar names");
    await waitFor(async () => {
      await expect(readCatalogImporterDraft()).resolves.toMatchObject({
        mapping: { title: 0 },
        matchedRows: null,
        parsedSpreadsheet: {
          fileName: "Sample daylily catalog.csv",
        },
      });
    });

    await act(async () => {
      finishMatching([]);
    });
  });

  it("explains and confirms clearing browser-local progress", async () => {
    render(<CatalogImporterWorkbench />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Clear local progress" }),
    );

    expect(
      screen.getByRole("alertdialog", { name: "Clear local progress?" }),
    ).toHaveTextContent(
      "This clears the workbook and all progress saved in this browser. Your original file is not changed.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Sample daylily catalog.csv")).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Clear local progress" }),
    );
    fireEvent.click(
      within(
        screen.getByRole("alertdialog", { name: "Clear local progress?" }),
      ).getByRole("button", {
        name: "Clear local progress",
      }),
    );

    expect(
      await screen.findByText("Drop a spreadsheet here, or choose a file"),
    ).toBeVisible();
  });

  it("keeps a confirmed price when a later ID repair replaces its undo entry", async () => {
    const draft = createSavedIdDraft();
    draft.parsedSpreadsheet!.sheets[0]!.rows[1]![1] = "12,50";
    draft.matchedRows = draft.matchedRows!.map((row) => ({
      ...row,
      price: 1250,
      sourcePrice: "12,50",
    }));
    draft.initialIssueCount = 1;
    await writeCatalogImporterDraft(draft);
    requestCultivarMatchesMock.mockResolvedValue(createSavedIdMatchResults());

    const editor = render(
      <CatalogImporterWorkbench
        initialDraft={await readCatalogImporterDraft()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Issues 0/2" }));
    expect(screen.getByText(/The draft showed 1250/)).toBeVisible();
    const input = screen.getByLabelText("Correct price for row 2");
    expect(input).toHaveValue("12,50");
    fireEvent.change(input, { target: { value: "$1,250.00" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save price for row 2" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Match by name" }));
    await waitFor(async () => {
      const saved = await readCatalogImporterDraft();
      expect(saved?.matchedRows?.[0]?.linkState).toBe("linked");
      expect(saved?.reviewedIssueActions).toHaveLength(1);
    });
    editor.unmount();

    render(
      <CatalogImporterWorkbench
        initialDraft={await readCatalogImporterDraft()}
      />,
    );
    expect(
      screen.getByRole("region", { name: "Your catalog preview" }),
    ).toHaveTextContent("$1,250.00");
    fireEvent.click(screen.getByRole("button", { name: "Issues complete" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Undo issue change for row 2" }),
    );
    await waitFor(async () => {
      expect(
        (await readCatalogImporterDraft())?.matchedRows?.[0],
      ).toMatchObject({
        cultivarReferenceIdWarning: "missing-id",
        price: 1250,
        priceWarning: null,
      });
    });
  });

  it("restores an incomplete draft and retries a failed match", async () => {
    const spreadsheet = createCatalogImportSampleSpreadsheet();
    const initialDraft: CatalogImporterDraft = {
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
      parsedSpreadsheet: spreadsheet,
      selectedSheetIndex: 0,
      version: 3,
    };
    requestCultivarMatchesMock
      .mockRejectedValueOnce(new Error("Cultivar matching is warming up."))
      .mockResolvedValue([]);

    render(<CatalogImporterWorkbench initialDraft={initialDraft} />);

    expect(requestCultivarMatchesMock).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Build catalog preview" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Cultivar matching did not finish",
      }),
    ).toBeVisible();
    expect(requestCultivarMatchesMock).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await openPreview()).toBeVisible();
    expect(requestCultivarMatchesMock.mock.calls.length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it("replaces an unavailable saved ID only after a confident name rematch", async () => {
    requestCultivarMatchesMock.mockResolvedValue(createSavedIdMatchResults());

    render(<CatalogImporterWorkbench initialDraft={createSavedIdDraft()} />);

    fireEvent.click(screen.getByRole("button", { name: "Issues 0/1" }));
    expect(
      screen.getByRole("heading", { name: "Saved cultivar IDs not found" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Match by name" }));

    expect(
      (
        await screen.findAllByText(
          "1 ID was replaced by a confident name match.",
        )
      )[0],
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Saved cultivar IDs not found" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(
      screen.getByRole("heading", {
        name: "We matched 1 listing to registered cultivars",
      }),
    ).toBeVisible();
  });

  async function uploadPrice(price: string) {
    const upload = await screen.findByRole("button", {
      name: "Upload spreadsheet",
    });
    const file = new NodeFile(
      [`name,price\r\nA.W. Shucks,"${price}"\r\n`],
      "prices.csv",
      { type: "text/csv" },
    );
    fireEvent.change(upload.querySelector("input")!, {
      target: { files: [file] },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Build catalog preview" }),
    );
    return screen.findByRole("region", {
      name: "Your catalog preview",
    });
  }

  it("keeps a quoted decimal comma for review until the price is corrected", async () => {
    requestCultivarMatchesMock.mockResolvedValue(createSavedIdMatchResults());
    const editor = render(<CatalogImporterWorkbench />);
    const preview = await uploadPrice("12,50");
    expect(preview).not.toHaveTextContent("$1,250.00");
    await waitFor(async () => {
      expect(
        (await readCatalogImporterDraft())?.matchedRows?.[0],
      ).toMatchObject({
        linkState: "linked",
        price: null,
        priceWarning: "12,50",
        sourcePrice: "12,50",
      });
    });

    async function checkDownloads(expectedPrice: string | number) {
      fireEvent.click(screen.getByRole("button", { name: "Finish" }));
      downloadCatalogImportFileMock.mockClear();
      for (const name of [
        "Download prepared import file",
        "Download enhanced original",
      ]) {
        const button = screen.getByRole("button", { name });
        fireEvent.click(button);
        if (expectedPrice === "12,50") {
          fireEvent.click(
            screen.getByRole("button", { name: "Download anyway" }),
          );
        }
        await waitFor(() => expect(button).toBeEnabled());
      }
      expect(downloadCatalogImportFileMock).toHaveBeenCalledTimes(2);
      for (const [{ spreadsheet }] of downloadCatalogImportFileMock.mock
        .calls) {
        expect(spreadsheet.sheets[0]?.rows[1]?.[1]).toBe(expectedPrice);
      }
    }

    await checkDownloads("12,50");
    fireEvent.click(screen.getByRole("button", { name: "Issues 0/1" }));
    const input = screen.getByLabelText("Correct price for row 2");
    expect(input).toHaveValue("12,50");
    expect(input).toHaveAccessibleDescription(/Use a decimal point for cents/);
    const save = screen.getByRole("button", { name: "Save price for row 2" });
    expect(save).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save all" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "12.50" } });
    fireEvent.click(save);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(
      screen.getByRole("region", { name: "Your catalog preview" }),
    ).toHaveTextContent("$12.50");

    async function reopenPreview() {
      fireEvent.click(screen.getByRole("button", { name: "Prepare" }));
      fireEvent.click(
        screen.getByRole("button", { name: "Build catalog preview" }),
      );
      expect(
        await screen.findByRole("region", { name: "Your catalog preview" }),
      ).toHaveTextContent("$12.50");
      expect(requestCultivarMatchesMock).toHaveBeenCalledOnce();
    }

    await reopenPreview();
    await checkDownloads(12.5);
    editor.unmount();
    requestCultivarMatchesMock.mockRejectedValue(new Error("Offline"));
    render(
      <CatalogImporterWorkbench
        initialDraft={await readCatalogImporterDraft()}
      />,
    );
    await reopenPreview();
    fireEvent.click(screen.getByRole("button", { name: "Issues complete" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Undo issue change for row 2" }),
    );
    expect(screen.getByLabelText("Correct price for row 2")).toHaveValue(
      "12,50",
    );
    await waitFor(async () => {
      expect(await readCatalogImporterDraft()).toMatchObject({
        matchedRows: [{ price: null, priceWarning: "12,50" }],
        reviewedIssueActions: [],
      });
    });
  });

  it("matches a replacement file with the same name and shape after Clear", async () => {
    requestCultivarMatchesMock.mockResolvedValue(createSavedIdMatchResults());
    render(<CatalogImporterWorkbench />);

    expect(await uploadPrice("12.50")).toHaveTextContent("$12.50");
    fireEvent.click(screen.getByRole("button", { name: "Prepare" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Clear local progress" }),
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Clear local progress",
      }),
    );
    expect(await uploadPrice("19.95")).toHaveTextContent("$19.95");
    expect(requestCultivarMatchesMock).toHaveBeenCalledTimes(2);
  });

  it("preserves issue repairs made while a saved ID rematch is pending", async () => {
    let resolveRematch:
      | ((results: CultivarNameMatchResult[]) => void)
      | undefined;
    requestCultivarMatchesMock.mockImplementation(
      () =>
        new Promise<CultivarNameMatchResult[]>((resolve) => {
          resolveRematch = resolve;
        }),
    );

    const initialDraft = createSavedIdDraft({ includePriceIssue: true });
    await writeCatalogImporterDraft(initialDraft);
    render(<CatalogImporterWorkbench initialDraft={initialDraft} />);

    fireEvent.click(screen.getByRole("button", { name: "Issues 0/2" }));
    fireEvent.click(screen.getByRole("button", { name: "Match by name" }));
    await waitFor(() =>
      expect(requestCultivarMatchesMock).toHaveBeenCalledOnce(),
    );

    const priceIssues = screen.getByRole("region", {
      name: "Price formats need review",
    });
    fireEvent.change(
      within(priceIssues).getByLabelText("Correct price for row 3"),
      {
        target: { value: "25" },
      },
    );
    fireEvent.click(
      within(priceIssues).getByRole("button", {
        name: "Save price for row 3",
      }),
    );

    await act(async () => {
      resolveRematch?.(createSavedIdMatchResults());
    });

    await waitFor(async () => {
      const draft = await readCatalogImporterDraft();
      const savedIdRow = draft?.matchedRows?.find(
        (row) => row.id === "source-row-2",
      );
      const repairedPriceRow = draft?.matchedRows?.find(
        (row) => row.id === "source-row-3",
      );
      expect(savedIdRow?.cultivarReferenceIdWarning).toBeNull();
      expect(savedIdRow?.match?.cultivarReferenceId).toBe("cultivar-aw-shucks");
      expect(repairedPriceRow?.price).toBe(25);
      expect(repairedPriceRow?.priceWarning).toBeNull();
      expect(draft?.reviewedIssueActions).toHaveLength(2);
    });
  });

  it("does not restore cleared progress after a saved ID rematch resolves", async () => {
    let resolveRematch:
      | ((results: CultivarNameMatchResult[]) => void)
      | undefined;
    requestCultivarMatchesMock.mockImplementation(
      () =>
        new Promise<CultivarNameMatchResult[]>((resolve) => {
          resolveRematch = resolve;
        }),
    );

    const initialDraft = createSavedIdDraft();
    await writeCatalogImporterDraft(initialDraft);
    render(<CatalogImporterWorkbench initialDraft={initialDraft} />);

    fireEvent.click(screen.getByRole("button", { name: "Issues 0/1" }));
    fireEvent.click(screen.getByRole("button", { name: "Match by name" }));
    await waitFor(() =>
      expect(requestCultivarMatchesMock).toHaveBeenCalledOnce(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Clear local progress" }),
    );
    fireEvent.click(
      within(
        screen.getByRole("alertdialog", { name: "Clear local progress?" }),
      ).getByRole("button", { name: "Clear local progress" }),
    );

    await act(async () => {
      resolveRematch?.(createSavedIdMatchResults());
    });

    expect(
      await screen.findByText("Drop a spreadsheet here, or choose a file"),
    ).toBeVisible();
    await waitFor(async () => {
      await expect(readCatalogImporterDraft()).resolves.toBeNull();
    });
  });

  it("reports download failures separately and allows another download", async () => {
    downloadCatalogImportFileMock
      .mockRejectedValueOnce(new Error("The browser blocked the download."))
      .mockResolvedValueOnce(undefined);
    render(<CatalogImporterWorkbench />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Build catalog preview" }),
    );
    await openPreview();
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    const downloadButton = screen.getByRole("button", {
      name: "Download enhanced original",
    });

    fireEvent.click(downloadButton);
    expect(
      screen.getByRole("alertdialog", {
        name: "Download before review is complete?",
      }),
    ).toHaveTextContent("10 potential matches and 2 spreadsheet items remain");
    const downloadAnyway = screen.getByRole("button", {
      name: "Download anyway",
    });
    expect(downloadAnyway).toHaveAttribute(
      "data-ph-capture-attribute-action",
      "download",
    );
    expect(downloadAnyway).toHaveAttribute(
      "data-ph-capture-attribute-file_kind",
      "enriched",
    );
    fireEvent.click(downloadAnyway);
    expect(
      await screen.findByRole("heading", {
        name: "Spreadsheet download did not finish",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", {
        name: "Cultivar matching did not finish",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(downloadButton);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Download anyway",
      }),
    );
    await waitFor(() =>
      expect(downloadCatalogImportFileMock).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", {
          name: "Spreadsheet download did not finish",
        }),
      ).not.toBeInTheDocument(),
    );
    expect(downloadButton).toHaveAttribute(
      "data-ph-capture-attribute-action",
      "download-review-warning",
    );
    expect(downloadButton).toHaveAttribute(
      "data-ph-capture-attribute-file_kind",
      "enriched",
    );
  });

  it("keeps a Pro member in the builder if another tab replaced the file", async () => {
    await writeCatalogImporterDraft(createSavedIdDraft());
    const saved = await readCatalogImporterDraft();
    render(<CatalogImporterWorkbench initialDraft={saved} viewerState="pro" />);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    const replacement = { ...createSavedIdDraft(), projectId: "other" };
    await act(async () => {
      await writeCatalogImporterDraft(replacement);
    });
    fireEvent.click(screen.getByRole("link", { name: "Continue to import" }));
    expect(await screen.findByText(/Another tab changed/)).toBeVisible();
    expect(routerPushMock).not.toHaveBeenCalled();
    expect((await readCatalogImporterDraft())?.projectId).toBe("other");
  });

  it("hides acquisition prompts for Pro members without gating download", async () => {
    render(<CatalogImporterWorkbench viewerState="pro" />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Build catalog preview" }),
    );
    await openPreview();

    expect(
      screen.queryByRole("heading", {
        name: "Publish this catalog with Pro",
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Finish" }));

    expect(
      screen.getByRole("link", { name: "Continue to import" }),
    ).toHaveAttribute("href", "/dashboard/imports");
    expect(
      screen.queryByRole("button", { name: "Not ready for Pro? Tell us why" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: "Publish with Daylily Catalog Pro",
      }),
    ).not.toBeInTheDocument();
  });

  it("explains how to recover when account status is unavailable", async () => {
    render(<CatalogImporterWorkbench viewerState="unavailable" />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Build catalog preview" }),
    );
    await openPreview();

    expect(screen.getByText(/We could not check your account/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Reload account status" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(
      screen.queryByRole("button", { name: "Not ready for Pro? Tell us why" }),
    ).not.toBeInTheDocument();
  });

  it("does not reload an in-memory catalog when browser storage is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    render(<CatalogImporterWorkbench viewerState="unavailable" />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Build catalog preview" }),
    );
    await openPreview();

    expect(
      await screen.findByText(
        "Browser progress could not be saved on this device.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/Keep this page open so you do not lose the catalog/),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Reload account status" }),
    ).not.toBeInTheDocument();
  });

  it("opens the enriched catalog before preparation and membership prompts", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly callback: IntersectionObserverCallback) {}

        disconnect = vi.fn();
        observe(target: Element) {
          this.callback(
            [
              {
                intersectionRatio: 1,
                isIntersecting: true,
                target,
              } as IntersectionObserverEntry,
            ],
            this as unknown as IntersectionObserver,
          );
        }
        takeRecords() {
          return [];
        }
        unobserve = vi.fn();
        root = null;
        rootMargin = "0px";
        thresholds = [0.5];
      },
    );
    const linkedNames = new Set([
      "Action Figure",
      "Happy Returns",
      "My Favorite Martian",
      "Orange Velvet",
      "Primal Scream",
      "Ruby Spider",
      "Stella de Oro",
    ]);
    const bloomSeasons = [
      "Late",
      "Early",
      "Midseason",
      "Extra Early",
      "Very Late",
      "Mid-Late",
      "Early-Midseason",
      "Late-Midseason",
      "Late",
    ];
    const flowerShowClassifications = [
      "Large",
      "Small",
      "Unusual Form",
      "Miniature",
      "Spider",
      "Extra-Large",
      "Double/Poly",
      "Seedling",
      "Large",
    ];
    requestCultivarMatchesMock.mockImplementation(
      ({ names }: { names: string[] }) =>
        Promise.resolve(
          names.map((name, index) => {
            const normalizedInput = name.toLowerCase();
            const suggestedName = name === "Vanguard 2" ? "Vanguard" : name;
            const confidence = linkedNames.has(name)
              ? 100
              : name === "Vanguard 2"
                ? 82
                : null;
            const candidate =
              confidence !== null
                ? {
                    awardNames: name === "Stella de Oro" ? "L/W" : null,
                    bloomSizeIn: 5,
                    bloomSeason: bloomSeasons[index] ?? "Midseason",
                    color: "Yellow",
                    confidence,
                    cultivarReferenceId: `cultivar-${suggestedName.toLowerCase().replaceAll(" ", "-")}`,
                    displayName: suggestedName,
                    form: "Single",
                    flowerShow: flowerShowClassifications[index] ?? "Large",
                    hybridizer: index % 2 === 0 ? "Example One" : "Example Two",
                    imageAsset: {
                      blurUrl: null,
                      displayUrl: `https://media.example/${index}.jpg`,
                      id: `asset-${index}`,
                      originalUrl: null,
                      status: "ready",
                      thumbUrl: `https://media.example/${index}-thumb.jpg`,
                    },
                    imageUrl: `https://media.example/${index}.jpg`,
                    listingCount: 1,
                    normalizedName: suggestedName.toLowerCase(),
                    ploidy: "Diploid",
                    rebloom: true,
                    scapeHeightIn: 24,
                    year: 1975 + index,
                  }
                : null;

            return {
              candidates: candidate ? [candidate] : [],
              exactMatch: confidence === 100 ? candidate : null,
              inputName: name,
              normalizedInput,
            };
          }),
        ),
    );
    render(<CatalogImporterWorkbench />);

    fireEvent.click(screen.getByRole("button", { name: "Use sample catalog" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Build catalog preview" }),
    );

    const results = await openPreview();
    expect(
      screen.queryByRole("status", { name: "Catalog results reveal" }),
    ).not.toBeInTheDocument();
    expect(
      within(results).getByRole("heading", {
        name: "We matched 8 listings to registered cultivars",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("2", {
        selector: "[data-testid='pending-decision-count']",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("2", {
        selector: "[data-testid='issue-count']",
      }),
    ).toBeVisible();
    expect(
      screen.queryByText(/Private browser preview/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryAllByRole("button", { name: /Review \d+% match/ }),
    ).toHaveLength(0);
    const stellaDetailsButtons = screen.getAllByRole("button", {
      name: "View details for Stella de Oro",
    });
    expect(stellaDetailsButtons).toHaveLength(2);
    fireEvent.click(stellaDetailsButtons[0]!);
    expect(
      await screen.findByRole("button", {
        name: "Change cultivar match",
      }),
    ).toBeVisible();
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Stella de Oro" })).getByRole(
        "button",
        { name: "Close" },
      ),
    );
    const workspaceNavigation = screen.getByRole("navigation", {
      name: "Catalog importer steps",
    });
    expect(
      within(workspaceNavigation).getByRole("button", {
        name: "Review 0/2",
      }),
    ).toBeVisible();
    expect(
      within(workspaceNavigation).getByRole("button", {
        name: "Issues 0/2",
      }),
    ).toBeVisible();
    expect(
      within(workspaceNavigation).getByRole("button", {
        name: "Finish",
      }),
    ).toBeVisible();
    const preview = screen.getByRole("heading", {
      name: "Your catalog preview",
    });
    const insights = screen.getByRole("heading", {
      name: "Collection insights",
    });
    expect(screen.getByText("7 linked cultivars")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: /Example One 4/,
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Example One is your most represented hybridizer, with 4 cultivars.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: "Flower show" })).toBeVisible();

    fireEvent.click(screen.getByText("By ploidy", { exact: true }));
    expect(new URLSearchParams(window.location.search).get("insight")).toBe(
      "ploidy",
    );
    expect(
      screen.getByText("Diploid represents 100% of your linked cultivars."),
    ).toBeVisible();

    const previewSearch = screen.getByPlaceholderText("Search listings...");
    fireEvent.change(previewSearch, { target: { value: "Stella" } });
    expect(previewSearch).toHaveValue("Stella");
    fireEvent.click(screen.getByText("By year", { exact: true }));
    expect(
      screen.getByText(/^Your collection spans \d+ years of registrations,/),
    ).toBeVisible();
    const registrationYears = screen.getByRole("table", {
      name: "Registration years",
    });
    expect(
      within(registrationYears).getByRole("row", { name: "1975 1" }),
    ).toBeInTheDocument();
    expect(within(registrationYears).getAllByRole("row")).toHaveLength(8);
    fireEvent.click(
      screen.getByRole("button", { name: "Filter catalog by 1975" }),
    );
    expect(new URLSearchParams(window.location.search).getAll("year")).toEqual([
      "1975:1975",
    ]);
    expect(previewSearch).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: /Year: 1975/ }));

    fireEvent.click(screen.getByText("Bloom size", { exact: true }));
    expect(
      screen.getByText("Every recorded bloom size is 5 inches."),
    ).toBeVisible();

    fireEvent.click(screen.getByText("Award winning", { exact: true }));
    expect(
      screen.getByText(
        "1 cultivar in your collection has received recognized awards.",
      ),
    ).toBeVisible();

    fireEvent.click(screen.getByText("Bloom season", { exact: true }));
    expect(
      within(screen.getByRole("table", { name: "Bloom seasons" }))
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual([
      "Extra Early1",
      "Early1",
      "Early-Midseason1",
      "Midseason1",
      "Midseason-Late1",
      "Late1",
      "Very Late1",
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: "Filter catalog by Midseason" }),
    );
    expect(
      new URLSearchParams(window.location.search).getAll("bloomSeason"),
    ).toEqual(["Midseason"]);

    fireEvent.click(screen.getByText("Flower show", { exact: true }));
    fireEvent.click(
      screen.getByRole("button", { name: "Filter catalog by Miniature" }),
    );
    expect(new URLSearchParams(window.location.search).has("bloomSeason")).toBe(
      false,
    );
    expect(
      new URLSearchParams(window.location.search).getAll("flowerShow"),
    ).toEqual(["Miniature"]);
    fireEvent.click(
      screen.getByRole("button", { name: /Flower Show: Miniature/i }),
    );
    expect(
      within(
        screen.getByRole("table", {
          name: "Flower show classifications",
        }),
      )
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual([
      "Miniature1",
      "Small1",
      "Large1",
      "Extra-Large1",
      "Double/Poly1",
      "Spider1",
      "Unusual Form1",
    ]);

    const listingRegion = screen.getByRole("region", {
      name: "Catalog listings",
    });
    expect(
      within(listingRegion).queryByText("Reference photo", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Your catalog preview" }),
    ).toHaveTextContent(
      "8 of 10 listings are linked and shown. 2 still need a cultivar decision.",
    );
    fireEvent.click(
      within(listingRegion).getAllByRole("button", {
        name: "View details for Stella de Oro",
      })[0]!,
    );
    const listingDetails = screen.getByRole("dialog", {
      name: "Stella de Oro",
    });
    expect(listingDetails).toHaveTextContent("Daylily Database Data");
    expect(listingDetails).toHaveTextContent("Scape Height");
    expect(listingDetails).toHaveTextContent('24"');
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    const membership = screen.getByRole("heading", {
      name: "Publish this catalog with Pro",
    });
    expect(
      screen.queryByRole("button", { name: "Not ready for Pro? Tell us why" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign up now" })).toHaveAttribute(
      "data-ph-capture-attribute-action",
      "start-stripe-checkout",
    );
    expect(
      screen.getByRole("link", { name: "See Pro details" }),
    ).toHaveAttribute("data-ph-capture-attribute-action", "pro-details");

    expect(
      results.compareDocumentPosition(insights) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      insights.compareDocumentPosition(preview) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      preview.compareDocumentPosition(membership) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(membership.parentElement).toHaveTextContent(
      "Give buyers one public link",
    );
    expect(
      within(membership.closest("[data-slot='pro-upgrade']")!).queryByRole(
        "button",
        {
          name: "Not now",
        },
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    const reviewQuiz = await screen.findByRole("region", {
      name: "Review potential matches",
    });
    expect(
      within(reviewQuiz).getByRole("button", {
        name: "Use match 1: Vanguard",
      }),
    ).toBeVisible();
    expect(
      within(reviewQuiz).getByRole("button", {
        name: "Exclude from catalog",
      }),
    ).toHaveAttribute("aria-keyshortcuts", "X");
    expect(reviewQuiz).toHaveTextContent(
      "Leave unmatched keeps this row in the workbook without a Daylily Catalog cultivar ID or link.",
    );
    const leaveUnmatched = await within(reviewQuiz).findByRole("button", {
      name: "Leave unmatched",
    });
    expect(leaveUnmatched).toHaveAttribute(
      "data-ph-capture-attribute-action",
      "review-decision",
    );
    expect(leaveUnmatched).toHaveAttribute(
      "data-ph-capture-attribute-decision",
      "unmatched",
    );
    fireEvent.click(leaveUnmatched);
    expect(
      screen.getByRole("heading", { name: "Reviewed without link 1" }),
    ).toBeVisible();
    expect(screen.getByText("Vanguard 2")).toBeVisible();
    expect(
      within(workspaceNavigation).getByRole("button", {
        name: "Review 1/2",
      }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Reset review for Vanguard 2" }),
    );
    expect(
      within(workspaceNavigation).getByRole("button", {
        name: "Review 0/2",
      }),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Continue to issues" }));
    const priceIssues = await screen.findByRole("region", {
      name: "Price formats need review",
    });
    await act(async () => {
      fireEvent.change(
        within(priceIssues).getByLabelText("Correct price for row 11"),
        {
          target: { value: "15.00" },
        },
      );
      fireEvent.click(
        within(priceIssues).getByRole("button", {
          name: "Save price for row 11",
        }),
      );
    });
    expect(priceIssues).toHaveAttribute(
      "data-ph-capture-attribute-action",
      "issue-correction",
    );
    expect(priceIssues).toHaveAttribute(
      "data-ph-capture-attribute-issue_type",
      "price",
    );
    expect(
      screen.getByRole("heading", { name: "Resolved issues 1" }),
    ).toBeVisible();
    expect(screen.getByText("Price updated to $15")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Undo issue change for row 11",
      }),
    ).toBeVisible();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await expect(readCatalogImporterDraft()).resolves.toMatchObject({
      initialIssueCount: 2,
      initialReviewCount: 2,
      reviewedIssueActions: [
        expect.objectContaining({
          message: "1 price value was updated.",
          previousRows: [
            expect.objectContaining({
              sourceRow: 11,
              sourceTitle: "Aerial Art",
            }),
          ],
        }),
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue to finish" }));
    expect(
      screen.getByRole("button", {
        name: "Download prepared import file",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Download enhanced original" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        name: /\d+ listings? ready/,
      }),
    ).toBeVisible();
    expect(screen.getByText(/\d+ matched · \d+ unlinked/)).toBeVisible();
    expect(screen.getByText(/\d+ need review/)).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Or download your files" }),
    ).toBeVisible();
    expect(screen.getByText(/Downloads contain values/)).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Continue to import" }),
    ).not.toBeInTheDocument();
    const downloadMembership = screen.getByRole("heading", {
      name: "Publish your catalog",
    });
    expect(downloadMembership).toBeVisible();
    const draftBeforeFeedback = await readCatalogImporterDraft();
    fireEvent.click(
      screen.getByRole("button", { name: "Not ready for Pro? Tell us why" }),
    );
    expect(
      await screen.findByText(/This feedback question is not available/),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await readCatalogImporterDraft()).toEqual(draftBeforeFeedback);
    expect(screen.getByRole("button", { name: "Sign up now" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Download prepared import file" }),
    ).toBeEnabled();
    const signInButton = screen.getByRole("button", {
      name: "Sign in instead",
    });
    expect(signInButton).toBeVisible();
    expect(
      downloadMembership.compareDocumentPosition(
        screen.getByRole("button", {
          name: "Download prepared import file",
        }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText("File details")).not.toBeInTheDocument();

    fireEvent.click(signInButton);
    await waitFor(() => {
      expect(routerPushMock).toHaveBeenCalledWith(
        "/sign-in?returnTo=%2Fdashboard%2Fimports",
      );
    });
  }, 10_000);
});
