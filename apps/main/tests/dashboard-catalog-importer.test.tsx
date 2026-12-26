import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDashboardCatalogImport } from "@/app/dashboard/imports/_components/use-dashboard-catalog-import";
import { DashboardCatalogImporter } from "@/app/dashboard/imports/_components/dashboard-catalog-importer";
import type { CatalogImporterDraft } from "@/lib/catalog-importer-draft";
import type * as CatalogImporterDraftModule from "@/lib/catalog-importer-draft";
import type { CatalogImportRow } from "@/lib/catalog-importer";

const mocks = vi.hoisted(() => ({
  capturePosthogEvent: vi.fn(),
  importRows: vi.fn(),
  readStatus: vi.fn(),
  revalidate: vi.fn<() => Promise<void>>(),
  writeDraft:
    vi.fn<(draft: CatalogImporterDraft) => Promise<"saved" | "unavailable">>(),
  draft: null as CatalogImporterDraft | null,
  profile: { userId: "user-1", isFetching: false },
}));

vi.mock("@/lib/catalog-importer-draft", async (importOriginal) => {
  const actual = await importOriginal<typeof CatalogImporterDraftModule>();
  return {
    ...actual,
    replaceCatalogImporterDraft: (draft: CatalogImporterDraft) =>
      mocks.writeDraft(draft),
  };
});

vi.mock("@/lib/analytics/posthog", () => ({
  capturePosthogEvent: mocks.capturePosthogEvent,
}));

vi.mock("@/app/dashboard/_components/dashboard-db-provider", () => ({
  useDashboardDb: () => ({
    refreshDashboardCatalog: mocks.revalidate,
    userId: "user-1",
  }),
}));

vi.mock("@/trpc/react", () => ({
  api: {
    dashboardV2: {
      userProfile: {
        get: {
          useQuery: () => ({
            data: { slug: "garden-slug", userId: mocks.profile.userId },
            isFetching: mocks.profile.isFetching,
          }),
        },
      },
      listing: {
        importRows: {
          useMutation: () => ({
            isPending: false,
            mutateAsync: mocks.importRows,
          }),
        },
        importStatus: {
          useQuery: mocks.readStatus,
        },
      },
    },
  },
}));

vi.mock("@/app/dashboard/imports/_components/dashboard-import-table", () => ({
  DashboardImportTable: () => <div>Import selection table</div>,
}));

vi.mock(
  "@/app/dashboard/imports/_components/dashboard-import-excluded-rows",
  () => ({
    DashboardImportExcludedRows: () => null,
  }),
);

vi.mock(
  "@/app/dashboard/imports/_components/dashboard-import-existing-listings",
  () => ({
    DashboardImportAlreadyExistingRows: () => null,
  }),
);

vi.mock(
  "@/app/dashboard/imports/_components/dashboard-import-start-over",
  () => ({
    DashboardImportStartOver: ({
      onStartOver,
    }: {
      onStartOver: () => void;
    }) => (
      <button type="button" onClick={onStartOver}>
        Start over
      </button>
    ),
  }),
);

function createReadyRow(index: number): CatalogImportRow {
  const name = `Listing ${index}`;

  return {
    cultivarReferenceIdWarning: null,
    description: "",
    duplicateAccepted: false,
    duplicateOfSourceRow: null,
    id: `source-row-${index}`,
    linkProvenance: "exact-name",
    linkState: "linked",
    match: {
      bloomSizeIn: null,
      bloomSeason: null,
      color: null,
      confidence: 100,
      cultivarReferenceId: `cultivar-${index}`,
      displayName: name,
      form: null,
      hybridizer: null,
      imageAsset: null,
      imageUrl: null,
      listingCount: 0,
      normalizedName: name.toLowerCase(),
      ploidy: null,
      rebloom: false,
      scapeHeightIn: null,
      year: null,
    },
    outputState: "included",
    price: null,
    priceWarning: null,
    privateNote: "",
    rowKind: "listing",
    sourceCultivarReferenceId: "",
    sourcePrice: "",
    sourceRow: index,
    sourceTitle: name,
    suggestedMatch: null,
    title: name,
  };
}

describe("DashboardCatalogImporter", () => {
  beforeEach(() => {
    mocks.profile = { userId: "user-1", isFetching: false };
    mocks.importRows.mockReset();
    mocks.readStatus.mockReset().mockReturnValue({
      data: { userId: "user-1", list: null, listings: [] },
      isError: false,
      isFetching: false,
      isPaused: false,
      refetch: vi.fn(),
    });
    mocks.writeDraft.mockReset().mockResolvedValue("saved");
    mocks.capturePosthogEvent.mockReset();
    mocks.revalidate.mockReset();
    mocks.revalidate.mockResolvedValue(undefined);
    mocks.draft = {
      version: 3,
      activeReviewRowId: null,
      headerRowIndex: null,
      initialIssueCount: 0,
      initialReviewCount: 0,
      mapping: {
        cultivarReferenceId: null,
        description: null,
        price: null,
        privateNote: null,
        title: null,
      },
      matchedRowsKey: "ready",
      selectedSheetIndex: 0,
      reviewedIssueActions: [],
      matchedRows: Array.from({ length: 201 }, (_, index) =>
        createReadyRow(index + 1),
      ),
      parsedSpreadsheet: {
        fileName: "sale.csv",
        sheets: [{ name: "Catalog", rows: [] }],
      },
      projectId: "project-1",
    };
  });

  it("waits for fresh, owned membership, separates transport errors from list mismatches, and disables reconnect refetches", () => {
    const draft = {
      ...mocks.draft!,
      importListId: "list-1",
      importListTitle: "Spring sale",
    };
    const list = { id: "list-1", title: "Spring sale", listings: [] };
    const data = { userId: "user-1", list, listings: [] };
    const refetch = vi.fn();
    mocks.readStatus.mockReturnValue({ data, isFetching: true, refetch });
    const { rerender } = render(
      <DashboardCatalogImporter initialDraft={draft} />,
    );
    expect(mocks.readStatus).toHaveBeenCalledWith(
      { projectId: "project-1" },
      expect.objectContaining({
        refetchOnMount: "always",
        refetchOnReconnect: false,
        refetchOnWindowFocus: false,
        staleTime: Infinity,
      }),
    );
    expect(screen.getByText("Checking your existing catalog…")).toBeVisible();
    expect(screen.queryByText("Import selection table")).toBeNull();

    for (const result of [
      { data, isError: true },
      { data, isPaused: true },
      { data: { ...data, userId: "another-member" } },
    ]) {
      mocks.readStatus.mockReturnValue({ ...result, refetch });
      rerender(<DashboardCatalogImporter initialDraft={draft} />);
      expect(
        screen.getByText("Your existing catalog could not be checked"),
      ).toBeVisible();
      expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
      expect(screen.queryByText("Import selection table")).toBeNull();
      expect(screen.queryByText("View saved list")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry check" }));
    }
    for (const saved of [
      null,
      { ...list, id: "another-list" },
      { ...list, title: "Renamed sale" },
    ]) {
      mocks.readStatus.mockReturnValue({
        data: { ...data, list: saved },
        refetch,
      });
      rerender(<DashboardCatalogImporter initialDraft={draft} />);
      expect(
        screen.getByText(
          saved?.title === "Renamed sale"
            ? "The saved list for this import was renamed"
            : "The saved list for this import was not found",
        ),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Start over" })).toBeVisible();
      expect(
        screen.queryByRole("link", { name: "View public catalog" }),
      ).toBeNull();
      expect(screen.queryByText("Import selection table")).toBeNull();
      expect(screen.queryByText("View saved list")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry check" }));
    }
    expect(refetch).toHaveBeenCalledTimes(6);
    expect(mocks.importRows).not.toHaveBeenCalled();
    mocks.readStatus.mockReturnValue({ data, refetch });
    rerender(<DashboardCatalogImporter initialDraft={draft} />);
    expect(
      screen.getByRole("button", { name: "Import 100 listings" }),
    ).toBeEnabled();
  });

  it("does not write listings until this account owns the saved draft", async () => {
    let finish!: (value: "unavailable") => void;
    mocks.writeDraft.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = renderHook(() => useDashboardCatalogImport(mocks.draft));
    let write!: Promise<void>;
    act(() => {
      write = result.current.runImport();
    });
    await waitFor(() =>
      expect(mocks.writeDraft).toHaveBeenCalledWith(
        expect.objectContaining({ importOwnerId: "user-1" }),
      ),
    );
    expect(mocks.importRows).not.toHaveBeenCalled();
    await act(async () => {
      finish("unavailable");
      await write;
    });
    expect(result.current.importError).toMatch(/Could not save/);
    expect(mocks.importRows).not.toHaveBeenCalled();
  });

  it("does not offer a deleted list when the response never reached the draft", () => {
    mocks.readStatus.mockReturnValue({
      data: { userId: "user-1", listings: [], list: null, listDeleted: true },
    });
    const { result } = renderHook(() =>
      useDashboardCatalogImport({
        ...mocks.draft!,
        importListTitle: "Spring sale",
        importOwnerId: "user-1",
      }),
    );
    expect(result.current.checkFailure).toBe("list-missing");
    expect(result.current.readyRows).toHaveLength(0);
    expect(result.current.canShareCatalog).toBe(false);
  });

  it("counts each saved listing once and keeps review, excluded and ordinary matches out of the import total", () => {
    const draft = {
      ...mocks.draft!,
      matchedRows: [
        createReadyRow(1),
        createReadyRow(2),
        { ...createReadyRow(3), linkState: "pending" as const },
        { ...createReadyRow(4), outputState: "removed" as const },
      ],
    };
    const listings = [1, 2, 3, 4].map((i) => ({
      id: String(i),
      title: `Listing ${i}`,
      userId: "user-1",
      price: 15,
      status: null,
      description: null,
      privateNote: null,
      cultivarReferenceId: `cultivar-${i}`,
      sourceRowId: i === 2 ? null : `source-row-${i}`,
    }));
    mocks.readStatus.mockReturnValue({
      data: { userId: "user-1", list: null, listings },
    });
    const { result } = renderHook(() => useDashboardCatalogImport(draft));
    expect(result.current.readyRows).toHaveLength(0);
    expect(result.current.reviewRows).toHaveLength(1);
    expect(result.current.builderExcludedRows).toHaveLength(1);
    expect(result.current.existingMatchRows).toHaveLength(2);
    expect(result.current.importListingCount).toBe(1);
  });

  it("waits for saved list ID persistence before finishing a batch", async () => {
    let finishSave!: (result: "saved" | "unavailable") => void;
    const draft: CatalogImporterDraft = {
      ...mocks.draft!,
      importListTitle: "Spring sale",
      parsedSpreadsheet: {
        fileName: "sale.csv",
        sheets: [{ name: "Catalog", rows: [] }],
      },
    };
    mocks.importRows.mockResolvedValue({
      createdCount: 100,
      listingIds: Array.from({ length: 100 }, (_, i) => String(i)),
      existingCount: 0,
      listId: "list-1",
      skippedExactCount: 0,
    });
    mocks.writeDraft.mockResolvedValueOnce("saved").mockImplementationOnce(
      () =>
        new Promise<"saved" | "unavailable">((resolve) => {
          finishSave = resolve;
        }),
    );

    const { result } = renderHook(() => useDashboardCatalogImport(draft));
    let first!: Promise<void>;
    act(() => {
      first = result.current.runImport();
    });
    await waitFor(() => {
      expect(mocks.writeDraft).toHaveBeenCalledWith(
        expect.objectContaining({ importListId: "list-1" }),
      );
    });
    expect(result.current.isImporting).toBe(true);
    expect(result.current.listId).toBe("list-1");
    expect(result.current.batchResult).toBeNull();
    await act(async () => {
      await result.current.runImport();
    });
    expect(mocks.importRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishSave("saved");
      await first;
    });
    expect(result.current.isImporting).toBe(false);
    expect(result.current.batchResult?.createdCount).toBe(100);
    expect(result.current.readyRows).toHaveLength(101);
  });

  it("blocks a second submission before React renders and while refresh is pending", async () => {
    let finishRefresh!: () => void;
    mocks.importRows.mockResolvedValue({
      createdCount: 100,
      listingIds: Array.from({ length: 100 }, (_, i) => String(i)),
      existingCount: 0,
      skippedExactCount: 0,
    });
    mocks.revalidate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = resolve;
        }),
    );
    const { result } = renderHook(() => useDashboardCatalogImport(mocks.draft));
    let first!: Promise<void>;
    await act(async () => {
      first = result.current.runImport();
      await result.current.runImport();
    });
    expect(mocks.importRows).toHaveBeenCalledTimes(1);
    expect(result.current.batchResult?.createdCount).toBe(100);
    expect(result.current.isImporting).toBe(true);
    await act(async () => {
      await result.current.runImport();
    });
    expect(mocks.importRows).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishRefresh();
      await first;
    });
    expect(result.current.isImporting).toBe(false);
    expect(result.current.readyRows).toHaveLength(101);
  });

  it("selects the next import group after one import finishes", async () => {
    mocks.importRows.mockResolvedValue({
      createdCount: 100,
      listingIds: Array.from({ length: 100 }, (_, i) => String(i)),
      existingCount: 0,
      skippedExactCount: 0,
    });

    render(<DashboardCatalogImporter initialDraft={mocks.draft} />);

    expect(
      screen.getByRole("heading", {
        name: "201 listings are ready to import",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("Import up to 100 listings at a time."),
    ).toBeVisible();
    expect(screen.getByText("100 of 100 selected.")).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Import 100 listings" }),
    );
    expect(
      screen.getByText(
        "These listings will be added to your catalog. 101 listings will remain.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));

    expect(
      await screen.findByRole("heading", { name: "101 listings remain" }),
    ).toBeVisible();
    expect(screen.getByText("100 listings imported")).toBeVisible();
    expect(screen.getByText("101 listings remain.")).toBeVisible();
    expect(
      screen.getByText("Import up to 100 listings at a time."),
    ).toBeVisible();
    expect(screen.getByText("100 of 100 selected.")).toBeVisible();
    expect(
      await screen.findByRole("button", { name: "Import 100 listings" }),
    ).toBeEnabled();
    expect(mocks.importRows).toHaveBeenCalledTimes(1);
    expect(mocks.capturePosthogEvent).toHaveBeenCalledTimes(1);
    expect(mocks.capturePosthogEvent).toHaveBeenCalledWith(
      "catalog_import_listings_created",
      {
        created_count: 100,
        existing_count: 0,
        import_id: "project-1",
        imported_count: 100,
        remaining_count: 101,
      },
    );
  });

  it("records each batch that creates listings and completes only after the last batch", async () => {
    mocks.draft!.matchedRows = Array.from({ length: 101 }, (_, index) =>
      createReadyRow(index + 1),
    );
    mocks.importRows
      .mockResolvedValueOnce({
        createdCount: 95,
        listingIds: Array.from({ length: 100 }, (_, i) => String(i)),
        existingCount: 2,
        skippedExactCount: 3,
      })
      .mockResolvedValueOnce({
        createdCount: 1,
        listingIds: ["new"],
        existingCount: 0,
        skippedExactCount: 0,
      });
    render(<DashboardCatalogImporter initialDraft={mocks.draft} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Import 100 listings" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    await screen.findByRole("heading", { name: "1 listing remains" });
    expect(mocks.capturePosthogEvent).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    await screen.findByRole("heading", {
      name: "All ready listings are in your catalog",
    });

    expect(
      await screen.findByText(
        "101 listings from this import · 96 new this visit",
      ),
    ).toBeVisible();
    expect(mocks.capturePosthogEvent.mock.calls).toEqual([
      [
        "catalog_import_listings_created",
        {
          created_count: 95,
          existing_count: 5,
          import_id: "project-1",
          imported_count: 100,
          remaining_count: 1,
        },
      ],
      [
        "catalog_import_listings_created",
        {
          created_count: 1,
          existing_count: 0,
          import_id: "project-1",
          imported_count: 1,
          remaining_count: 0,
        },
      ],
      [
        "catalog_import_completed",
        {
          created_count: 96,
          existing_count: 5,
          import_id: "project-1",
          imported_count: 101,
          skipped_count: 0,
        },
      ],
    ]);
  });

  it("waits for a successful refresh and the signed-in grower's saved profile", async () => {
    mocks.draft!.matchedRows = [createReadyRow(1)];
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
      listingIds: ["new"],
      existingCount: 0,
      skippedExactCount: 0,
    });
    mocks.revalidate.mockRejectedValueOnce(new Error("offline"));
    const renderImport = () => (
      <DashboardCatalogImporter initialDraft={mocks.draft} />
    );
    const { rerender } = render(renderImport());
    const link = () =>
      screen.queryByRole("link", { name: "View public catalog" });
    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    const retry = await screen.findByRole("button", { name: "Retry refresh" });
    expect(link()).toBeNull();
    mocks.profile.isFetching = true;
    fireEvent.click(retry);
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    expect(link()).toBeNull();
    mocks.profile = { userId: "different-member", isFetching: false };
    rerender(renderImport());
    expect(link()).toBeNull();
    mocks.profile.userId = "user-1";
    rerender(renderImport());
    expect(link()).toHaveAttribute("href", "/garden-slug#listings");
    expect(mocks.importRows).toHaveBeenCalledOnce();
  });

  it("records the completed catalog after the final database write", async () => {
    mocks.draft!.matchedRows = [createReadyRow(1)];
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
      listingIds: ["new"],
      existingCount: 0,
      skippedExactCount: 0,
    });

    render(<DashboardCatalogImporter initialDraft={mocks.draft} />);

    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    const confirm = screen.getByRole("button", { name: "Import listings" });
    expect(confirm).toHaveAttribute(
      "data-ph-capture-attribute-action",
      "import-catalog",
    );
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(mocks.capturePosthogEvent).toHaveBeenCalledWith(
        "catalog_import_listings_created",
        {
          created_count: 1,
          existing_count: 0,
          import_id: "project-1",
          imported_count: 1,
          remaining_count: 0,
        },
      );
      expect(mocks.capturePosthogEvent).toHaveBeenCalledWith(
        "catalog_import_completed",
        {
          created_count: 1,
          existing_count: 0,
          import_id: "project-1",
          imported_count: 1,
          skipped_count: 0,
        },
      );
    });
  });

  it("does not count a failed write or an existing-only retry as new listings", async () => {
    mocks.draft!.matchedRows = [createReadyRow(1), createReadyRow(2)];
    mocks.importRows
      .mockRejectedValueOnce(new Error("Write failed"))
      .mockResolvedValueOnce({
        createdCount: 0,
        listingIds: ["existing", "reused"],
        existingCount: 1,
        skippedExactCount: 1,
      });

    render(<DashboardCatalogImporter initialDraft={mocks.draft} />);

    fireEvent.click(screen.getByRole("button", { name: "Import 2 listings" }));
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));

    await screen.findByText("Import did not finish");
    expect(
      screen.queryByRole("link", { name: "View public catalog" }),
    ).toBeNull();
    expect(mocks.capturePosthogEvent).toHaveBeenCalledTimes(1);
    expect(mocks.capturePosthogEvent).toHaveBeenCalledWith(
      "catalog_import_failed",
      {
        error_code: "catalog_write_failed",
        import_id: "project-1",
        stage: "dashboard-import",
      },
    );

    fireEvent.click(screen.getByRole("button", { name: "Import 2 listings" }));
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));

    await screen.findByRole("heading", {
      name: "All ready listings are in your catalog",
    });
    expect(
      screen.queryByRole("link", { name: "View public catalog" }),
    ).toBeNull();
    expect(screen.getByText("No new listings needed")).toBeVisible();
    expect(
      screen.getByText("2 already exist. 0 listings remain."),
    ).toBeVisible();
    expect(mocks.capturePosthogEvent).not.toHaveBeenCalledWith(
      "catalog_import_listings_created",
      expect.anything(),
    );
    expect(mocks.capturePosthogEvent).toHaveBeenCalledWith(
      "catalog_import_completed",
      {
        created_count: 0,
        existing_count: 2,
        import_id: "project-1",
        imported_count: 2,
        skipped_count: 0,
      },
    );
  });

  it("keeps saved import progress when refresh is canceled and retries only refresh", async () => {
    mocks.importRows.mockResolvedValue({
      createdCount: 100,
      listingIds: Array.from({ length: 100 }, (_, i) => String(i)),
      existingCount: 0,
      skippedExactCount: 0,
    });
    mocks.revalidate
      .mockRejectedValueOnce(new Error("Refresh failed"))
      .mockResolvedValueOnce(undefined);

    render(<DashboardCatalogImporter initialDraft={mocks.draft} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Import 100 listings" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));

    await screen.findByText(
      "Listings were saved. Dashboard refresh did not finish.",
    );
    expect(
      screen.getByRole("heading", { name: "101 listings remain" }),
    ).toBeVisible();
    expect(screen.getByText("100 listings imported")).toBeVisible();
    expect(screen.queryByText("Import did not finish")).not.toBeInTheDocument();
    expect(mocks.importRows).toHaveBeenCalledOnce();
    expect(mocks.importRows.mock.calls[0]?.[0]).toHaveProperty(
      "rows[0].importKey",
      "project-1:source-row-1",
    );
    expect(mocks.capturePosthogEvent).toHaveBeenCalledWith(
      "catalog_import_listings_created",
      expect.objectContaining({ created_count: 100 }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry refresh" }));
    await waitFor(() => expect(mocks.revalidate).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.queryByText(
          "Listings were saved. Dashboard refresh did not finish.",
        ),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.revalidate).toHaveBeenNthCalledWith(1);
    expect(mocks.revalidate).toHaveBeenNthCalledWith(2);
    expect(mocks.importRows).toHaveBeenCalledOnce();
    expect(mocks.capturePosthogEvent).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { name: "101 listings remain" }),
    ).toBeVisible();
  });
});
