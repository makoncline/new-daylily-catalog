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
import type { CatalogImportRow } from "@/lib/catalog-importer";

const mocks = vi.hoisted(() => ({
  capturePosthogEvent: vi.fn(),
  importRows: vi.fn(),
  revalidate: vi.fn<() => Promise<void>>(),
  draft: null as CatalogImporterDraft | null,
}));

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
      listing: {
        importRows: {
          useMutation: () => ({
            isPending: false,
            mutateAsync: mocks.importRows,
          }),
        },
        list: {
          useQuery: () => ({
            data: [],
            isError: false,
            isLoading: false,
            refetch: vi.fn(),
          }),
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
    DashboardImportStartOver: () => null,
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
    mocks.importRows.mockReset();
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
      parsedSpreadsheet: null,
      projectId: "project-1",
    };
  });

  it("blocks a second submission before React renders and while refresh is pending", async () => {
    let finishRefresh!: () => void;
    mocks.importRows.mockResolvedValue({
      createdCount: 100,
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
        existingCount: 2,
        skippedExactCount: 3,
      })
      .mockResolvedValueOnce({
        createdCount: 1,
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

  it("records the completed catalog after the final database write", async () => {
    mocks.draft!.matchedRows = [createReadyRow(1)];
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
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
        existingCount: 1,
        skippedExactCount: 1,
      });

    render(<DashboardCatalogImporter initialDraft={mocks.draft} />);

    fireEvent.click(screen.getByRole("button", { name: "Import 2 listings" }));
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));

    await screen.findByText("Import did not finish");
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
