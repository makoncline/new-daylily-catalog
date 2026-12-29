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
  trackPlaygroundStage: vi.fn(),
  capturePosthogEvent: vi.fn(),
  importRows: vi.fn(),
  readStatus: vi.fn(),
  revalidate: vi.fn<() => Promise<void>>(),
  writeDraft:
    vi.fn<(draft: CatalogImporterDraft) => Promise<"saved" | "unavailable">>(),
  draft: null as CatalogImporterDraft | null,
  profile: { userId: "user-1", isFetching: false },
  profileError: false,
  updating: false,
  recheckCatalog: vi.fn(),
  gardenName: null as string | null,
  refetchProfile: vi.fn(),
}));

vi.mock("@/lib/catalog-importer-draft", async (importOriginal) => {
  const actual = await importOriginal<typeof CatalogImporterDraftModule>();
  return {
    ...actual,
    replaceCatalogImporterDraft: (draft: CatalogImporterDraft) =>
      mocks.writeDraft(draft),
  };
});

vi.mock("@/app/catalog-importer/preview/events", () => ({
  trackPlaygroundStage: mocks.trackPlaygroundStage,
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
      userProfile: {
        get: {
          useQuery: () => ({
            data: {
              slug: "garden-slug",
              userId: mocks.profile.userId,
              title: mocks.gardenName,
            },
            refetch: mocks.refetchProfile,
            isFetching: mocks.profile.isFetching,
            isError: mocks.profileError,
          }),
        },
      },
      listing: {
        publicCatalogLink: {
          useQuery: () => ({
            data: {
              userId: mocks.profile.userId,
              catalog: mocks.updating
                ? null
                : {
                    name: mocks.gardenName,
                    path: "/garden-slug?live=1#listings",
                  },
            },
            isFetching: mocks.profile.isFetching,
            refetch: mocks.recheckCatalog,
          }),
        },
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

function savedListing(row: CatalogImportRow) {
  return {
    id: "saved",
    title: row.title,
    cultivarReferenceId: row.match?.cultivarReferenceId,
    price: null,
    description: null,
    privateNote: null,
    sourceRowId: row.id,
    status: null,
  };
}

describe("DashboardCatalogImporter", () => {
  beforeEach(() => {
    mocks.profile = { userId: "user-1", isFetching: false };
    mocks.updating = false;
    mocks.recheckCatalog.mockReset();
    mocks.profileError = false;
    mocks.gardenName = null;
    mocks.refetchProfile.mockReset();
    mocks.importRows.mockReset();
    mocks.readStatus.mockReset().mockReturnValue({
      data: { userId: "user-1", list: null, listings: [] },
      isError: false,
      isFetching: false,
      isPaused: false,
      refetch: vi.fn(),
    });
    mocks.writeDraft.mockReset().mockResolvedValue("saved");
    mocks.trackPlaygroundStage.mockClear();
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

  it("offers a new spreadsheet only when there is no saved draft", () => {
    const empty = render(<DashboardCatalogImporter initialDraft={null} />);
    const hint = /Upload a file to check your listings before you publish/;
    expect(screen.getByText(hint)).toBeVisible();
    expect(screen.getByRole("link", { name: "Build import" })).toHaveAttribute(
      "href",
      "/catalog-importer?returnTo=%2Fdashboard%2Fimports",
    );
    empty.unmount();

    render(
      <DashboardCatalogImporter
        initialDraft={{ ...mocks.draft!, matchedRows: null }}
      />,
    );
    expect(screen.queryByText(hint)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Continue building import" }),
    ).toBeVisible();
    expect(mocks.importRows).not.toHaveBeenCalled();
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

  it("rechecks old drafts before a linked and unlinked pair can cross the batch boundary", () => {
    const rows = mocks.draft!.matchedRows!.slice(0, 101);
    rows[100] = {
      ...rows[100]!,
      title: "Listing 100",
      match: null,
      linkState: "intentionally-unmatched",
    };
    const draft = { ...mocks.draft!, matchedRows: rows };
    const { result } = renderHook(() => useDashboardCatalogImport(draft));
    expect(result.current.readyRows).toHaveLength(100);
    expect(result.current.issueRows.map((row) => row.id)).toEqual([
      rows[100]!.id,
    ]);
    expect(result.current.offerPairs).toEqual([]);
    expect(mocks.writeDraft).not.toHaveBeenCalled();
  });

  it("never suggests Keep both based on different private notes or on a sale already in the catalog", () => {
    const first = {
      ...createReadyRow(1),
      description: "Double fan",
      price: 13,
    };
    const second = {
      ...first,
      id: "offer2",
      sourceRow: 2,
      privateNote: "West garden",
      price: 19,
      description: " DOUBLE  fan  ",
      duplicateOfSourceRow: first.sourceRow,
    };
    const draft = {
      ...mocks.draft!,
      parsedSpreadsheet: {
        ...mocks.draft!.parsedSpreadsheet!,
        source: "playground" as const,
      },
      matchedRows: [first, second],
    };
    const view = renderHook(() => useDashboardCatalogImport(draft));
    expect(view.result.current.offerPairs).toEqual([]);
    expect(view.result.current.issueRows).toHaveLength(1);
    view.unmount();
    mocks.readStatus.mockReturnValue({
      data: { userId: "user-1", listings: [savedListing(first)], list: null },
    });
    const existing = renderHook(() =>
      useDashboardCatalogImport({
        ...draft,
        matchedRows: [first, { ...second, description: "Clump" }],
      }),
    );
    expect(existing.result.current.offerPairs).toEqual([]);
    expect(existing.result.current.issueRows).toHaveLength(1);
  });

  it.each([false, true])(
    "keeps both offers beyond the first selection unless unchecked (%s)",
    async (unchecked) => {
      const first = {
        ...createReadyRow(501),
        description: "Single fan",
        price: 12,
      };
      const second = {
        ...first,
        id: "second-offer",
        sourceRow: 502,
        description: "Double fan",
        price: 22,
        duplicateOfSourceRow: first.sourceRow,
      };
      const draft = {
        ...mocks.draft!,
        parsedSpreadsheet: {
          ...mocks.draft!.parsedSpreadsheet!,
          source: "playground" as const,
        },
        matchedRows: [
          ...Array.from({ length: 500 }, (_, i) => createReadyRow(i + 1)),
          first,
          second,
        ],
        importUncheckedRowIds: unchecked ? [first.id] : [],
      };
      mocks.importRows.mockImplementation(
        async ({ rows }: { rows: { importKey: string }[] }) => ({
          createdCount: rows.length,
          listingIds: rows.map((row) => row.importKey),
          existingCount: 0,
          skippedExactCount: 0,
        }),
      );
      const { result } = renderHook(() => useDashboardCatalogImport(draft));
      expect(result.current.selectedReadyRows).toHaveLength(100);
      const [pair] = result.current.offerPairs;
      await act(async () => result.current.keepBoth(pair!));
      await act(async () => result.current.runImport());
      expect(mocks.importRows).toHaveBeenCalledTimes(2);
      const expected = unchecked ? [second] : [first, second];
      expect(mocks.importRows.mock.calls[1]![0].rows).toMatchObject(
        expected.map(({ id, price, description }) => ({
          importKey: draft.projectId + ":" + id,
          price,
          description,
        })),
      );
    },
  );

  it("keeps unchecked listings out of later batches and reloads, including Select more", async () => {
    const skipped = "source-row-50";
    const draft = { ...mocks.draft!, importReviewRowIds: ["source-row-151"] };
    mocks.importRows.mockResolvedValue({
      createdCount: 99,
      listingIds: Array.from({ length: 99 }, (_, index) => String(index)),
      existingCount: 0,
      skippedExactCount: 0,
    });
    const view = renderHook(() => useDashboardCatalogImport(draft));
    await act(async () => view.result.current.setRowSelected(skipped, false));
    expect(view.result.current.selectedReadyRows).toHaveLength(99);
    await act(async () => view.result.current.runImport());
    expect(view.result.current.selectedRowIds.has(skipped)).toBe(false);
    const saved = mocks.writeDraft.mock.calls.at(-1)![0];
    view.unmount();
    const { result } = renderHook(() => useDashboardCatalogImport(saved));
    act(() => result.current.selectRemaining());
    expect(result.current.selectedRowIds.has(skipped)).toBe(false);
    expect(result.current.selectedRowIds.has("source-row-151")).toBe(false);
    expect(result.current.selectedReadyRows).toHaveLength(199);
    await act(async () => result.current.setRowSelected(skipped, true));
    expect(result.current.selectedRowIds.has(skipped)).toBe(true);
  });

  it("saves a large selection in order after one confirmation and refreshes only once", async () => {
    const draft = { ...mocks.draft!, importListTitle: "Spring" };
    mocks.importRows.mockImplementation(
      async ({ rows }: { rows: { importKey: string }[] }) => ({
        createdCount: rows.length,
        listingIds: rows.map((row) => row.importKey),
        listId: "saved-list",
        existingCount: 0,
        skippedExactCount: 0,
      }),
    );
    render(<DashboardCatalogImporter initialDraft={draft} />);
    expect(screen.getByDisplayValue("Spring")).toAppearBefore(
      screen.getByText("Import selection table"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Select all 201" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Import 201 listings" }),
    );
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Import 201 listings?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.importRows).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Import 201 listings" }),
    );
    fireEvent.change(screen.getByLabelText("Public garden name (optional)"), {
      target: { value: " Cedar Hill " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    await screen.findByRole("link", { name: "View public catalog" });
    expect(screen.getByText("201 listings from this import")).toBeVisible();
    expect(screen.queryByLabelText(/Save together/)).toBeNull();
    expect(
      screen.getByRole("link", { name: "View saved list" }),
    ).toHaveAttribute("href", "/dashboard/lists/saved-list");
    const requests = mocks.importRows.mock.calls.map(([input]) => input);
    expect(requests.map((r) => r.rows.length)).toEqual([100, 100, 1]);
    expect(requests.map((r) => r.gardenName)).toEqual([
      "Cedar Hill",
      undefined,
      undefined,
    ]);
    expect(requests.every((r) => r.list.title === "Spring")).toBe(true);
    expect(
      requests.flatMap((r) =>
        r.rows.map((row: { importKey: string }) => row.importKey),
      ),
    ).toEqual(draft.matchedRows!.map((row) => draft.projectId + ":" + row.id));
    expect(mocks.revalidate).toHaveBeenCalledOnce();
    expect(
      mocks.capturePosthogEvent.mock.calls.map(([event]) => event),
    ).toEqual([
      "catalog_import_listings_created",
      "catalog_import_listings_created",
      "catalog_import_listings_created",
      "catalog_import_completed",
    ]);
  });

  it("stops on the first failed request and retains the confirmed rows and the remaining selection", async () => {
    mocks.importRows
      .mockResolvedValueOnce({
        createdCount: 100,
        listingIds: Array.from({ length: 100 }, (_, i) => String(i)),
        existingCount: 0,
        skippedExactCount: 0,
      })
      .mockRejectedValueOnce(new Error("Request failed"));
    const { result } = renderHook(() => useDashboardCatalogImport(mocks.draft));
    act(() => result.current.selectRemaining());
    await act(async () => result.current.runImport());
    expect(mocks.importRows).toHaveBeenCalledTimes(2);
    expect(result.current.batchResult?.createdCount).toBe(100);
    expect(result.current.selectedReadyRows).toHaveLength(101);
    expect(result.current.importListingCount).toBe(100);
    expect(result.current.importError).toBeTruthy();
    expect(mocks.capturePosthogEvent).not.toHaveBeenCalledWith(
      "catalog_import_completed",
      expect.anything(),
    );
    expect(mocks.revalidate).toHaveBeenCalledOnce();
  });

  it("recovers a saved garden after losing both the write response and the first check", async () => {
    const row = createReadyRow(1);
    const draft = {
      ...mocks.draft!,
      matchedRows: [row],
      parsedSpreadsheet: {
        ...mocks.draft!.parsedSpreadsheet!,
        source: "playground" as const,
      },
    };
    const before = { userId: "user-1", list: null, listings: [] };
    const after = { ...before, listings: [savedListing(row)] };
    const refetch = vi.fn();
    refetch.mockImplementationOnce(async () => {
      const failed = { data: before, isError: true, refetch };
      mocks.readStatus.mockReturnValue(failed);
      return failed;
    });
    mocks.readStatus.mockReturnValue({ data: before, refetch });
    mocks.importRows.mockRejectedValueOnce(new Error("Connection lost"));
    const show = () => <DashboardCatalogImporter initialDraft={draft} />;
    const { rerender } = render(show());
    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    fireEvent.change(screen.getByLabelText(/Public garden name/), {
      target: { value: "Cedar Hill" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    await screen.findByRole("button", { name: "Retry check" });
    for (const result of [
      { data: after, isError: true },
      { data: { ...after, userId: "another-member" }, isSuccess: true },
      { data: after, isSuccess: true },
    ]) {
      expect(mocks.revalidate).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
      refetch.mockResolvedValueOnce(result);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Retry check" }));
      });
      mocks.gardenName = "Cedar Hill";
      mocks.readStatus.mockReturnValue({ ...result, refetch });
      rerender(show());
    }
    expect(screen.queryByText("Import did not finish")).toBeNull();
    expect(screen.getByText("Cedar Hill")).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeVisible();
    expect(mocks.revalidate).toHaveBeenCalledOnce();
    expect(mocks.importRows).toHaveBeenCalledOnce();
    expect(mocks.writeDraft).toHaveBeenCalledTimes(2);
    expect(mocks.writeDraft.mock.lastCall![0].importPendingRows).toEqual([]);
  });

  it("keeps later rows pending after it verifies the lost response for a named batch", async () => {
    const rows = mocks.draft!.matchedRows!.slice(0, 101);
    const draft = {
      ...mocks.draft!,
      matchedRows: rows,
      importListTitle: "Spring",
      parsedSpreadsheet: {
        ...mocks.draft!.parsedSpreadsheet!,
        source: "playground" as const,
      },
    };
    const listings = rows.slice(0, 100).map((row, index) => ({
      ...savedListing(row),
      id: "saved-" + row.id,
      sourceRowId: index === 0 ? null : row.id,
    }));
    const refetch = vi.fn().mockResolvedValue({
      isSuccess: true,
      data: {
        userId: "user-1",
        list: { id: "sale", title: "Spring", listings },
        listings,
      },
    });
    mocks.readStatus.mockReturnValue({
      data: { userId: "user-1", list: null, listings: [] },
      refetch,
    });
    mocks.importRows.mockRejectedValueOnce(new Error("Connection lost"));
    const { result } = renderHook(() => useDashboardCatalogImport(draft));
    await act(async () => result.current.runImport());
    expect(result.current.importError).toBeNull();
    expect(mocks.writeDraft.mock.lastCall![0]).toMatchObject({
      importListId: "sale",
      importPendingRows: [{ rowId: rows[100]!.id }],
    });
    expect(mocks.importRows).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    "keeps the first batch when the final request loses its response (last row saved: %s)",
    async (saved) => {
      const rows = mocks.draft!.matchedRows!.slice(0, 101);
      const draft = { ...mocks.draft!, matchedRows: rows };
      const listings = rows.map((row) => ({
        ...savedListing(row),
        id: "saved-" + row.id,
      }));
      const before = { userId: "user-1", list: null, listings: [] };
      const failed = { data: { ...before, listings }, isError: true };
      const checked = {
        data: {
          ...before,
          listings: saved ? listings : listings.slice(0, 100),
        },
        isSuccess: true,
      };
      const refetch = vi
        .fn()
        .mockResolvedValueOnce(failed)
        .mockResolvedValueOnce(checked);
      mocks.readStatus.mockReturnValue({ data: before, refetch });
      mocks.importRows
        .mockResolvedValueOnce({
          createdCount: 100,
          listingIds: listings.slice(0, 100).map(({ id }) => id),
          existingCount: 0,
          skippedExactCount: 0,
        })
        .mockRejectedValueOnce(new Error("Connection lost"));
      const { result, rerender } = renderHook(() =>
        useDashboardCatalogImport(draft),
      );
      act(() => result.current.selectRemaining());
      await act(async () => result.current.runImport());
      mocks.readStatus.mockReturnValue({ ...failed, refetch });
      rerender();
      expect(result.current.checkFailure).toBe("catalog");
      expect(result.current.importError).toBeTruthy();
      expect(result.current.canShareCatalog).toBe(false);
      await act(async () => result.current.retryCheck());
      mocks.readStatus.mockReturnValue({ ...checked, refetch });
      rerender();
      expect(result.current.canShareCatalog).toBe(saved);
      expect(result.current.importListingCount).toBe(saved ? 101 : 100);
      expect(result.current.selectedReadyRows).toEqual(
        saved ? [] : [rows[100]],
      );
      expect(Boolean(result.current.importError)).toBe(!saved);
      expect(mocks.importRows).toHaveBeenCalledTimes(2);
      expect(mocks.revalidate).toHaveBeenCalledOnce();
    },
  );

  it("refreshes a visible saved import on an idempotent retry without claiming new sales or new listings", async () => {
    const row = createReadyRow(1);
    const data = {
      userId: "user-1",
      list: null,
      listings: [savedListing(row)],
    };
    const refetch = vi.fn(async () => {
      mocks.readStatus.mockReturnValue({ data, refetch });
      return { data };
    });
    mocks.readStatus.mockReturnValue({
      data: { ...data, listings: [] },
      refetch,
    });
    mocks.importRows.mockResolvedValue({
      createdCount: 0,
      existingCount: 1,
      skippedExactCount: 0,
      listingIds: ["saved"],
    });
    const { result } = renderHook(() =>
      useDashboardCatalogImport({ ...mocks.draft!, matchedRows: [row] }),
    );
    await act(async () => result.current.runImport());
    expect(refetch).toHaveBeenCalledOnce();
    expect(result.current.canShareCatalog).toBe(true);
    expect(result.current.importListingCount).toBe(1);
    expect(mocks.capturePosthogEvent).not.toHaveBeenCalledWith(
      "catalog_import_listings_created",
      expect.anything(),
    );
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

  it("shows Import above the table and removes the list prompt after saving", async () => {
    const rows = mocks.draft!.matchedRows!.slice(0, 10);
    const draft = {
      ...mocks.draft!,
      parsedSpreadsheet: {
        ...mocks.draft!.parsedSpreadsheet!,
        source: "playground" as const,
      },
      matchedRows: rows,
    };
    mocks.importRows.mockResolvedValue({
      createdCount: rows.length,
      listingIds: rows.map((row) => row.id),
      existingCount: 0,
      skippedExactCount: 0,
    });
    const review = render(<DashboardCatalogImporter initialDraft={draft} />);
    const open = screen.getByRole("button", { name: "Import 10 listings" });
    const table = screen.getByText("Import selection table");
    expect(open).toAppearBefore(table);
    expect(mocks.trackPlaygroundStage).not.toHaveBeenCalled();
    expect(table).toAppearBefore(screen.getByLabelText(/Save together/));
    expect(table).toAppearBefore(
      screen.getByRole("button", { name: "Start over" }),
    );
    fireEvent.click(open);
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Only priced flowers have an Add to cart button.",
    );
    expect(screen.getByLabelText(/Public garden name/)).toBeVisible();
    expect(mocks.importRows).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    await screen.findByRole("link", { name: "View public catalog" });
    expect(mocks.importRows).toHaveBeenCalledWith(
      expect.objectContaining({ list: undefined }),
    );
    expect(screen.queryByLabelText(/Save together/)).toBeNull();
    await waitFor(() => {
      expect(mocks.trackPlaygroundStage.mock.calls).toEqual([
        ["playground_link_ready"],
      ]);
    });
    review.unmount();

    mocks.readStatus.mockReturnValue({
      data: {
        userId: "user-1",
        list: null,
        listings: rows.map((row) => ({ ...savedListing(row), id: row.id })),
      },
    });
    render(<DashboardCatalogImporter initialDraft={draft} />);
    expect(screen.getByRole("button", { name: "Copy link" })).toBeVisible();
    expect(screen.queryByLabelText(/Save together/)).toBeNull();
  });

  it("lets a grower group exact matches from an earlier import", async () => {
    const row = createReadyRow(1);
    mocks.readStatus.mockReturnValue({
      data: {
        userId: "user-1",
        list: null,
        listings: [{ ...savedListing(row), sourceRowId: null }],
      },
    });
    render(
      <DashboardCatalogImporter
        initialDraft={{ ...mocks.draft!, matchedRows: [row] }}
      />,
    );
    expect(screen.queryByText("Import selection table")).toBeNull();
    const list = screen.getByLabelText(/Save together/);
    await act(async () => {
      fireEvent.change(list, { target: { value: "Spring sale" } });
    });
    expect(list).toAppearBefore(screen.getByText("Import selection table"));
    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "We’ll add your selection to “Spring sale”. Exact matches are reused.",
    );
    expect(screen.queryByLabelText(/Public garden name/)).toBeNull();
    expect(mocks.importRows).not.toHaveBeenCalled();
  });

  it("keeps the table available while confirmation waits for the garden name", () => {
    const draft = { ...mocks.draft!, matchedRows: [createReadyRow(1)] };
    mocks.profile.isFetching = true;
    const { rerender } = render(
      <DashboardCatalogImporter initialDraft={draft} />,
    );
    expect(screen.getByText("Import selection table")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    expect(screen.getByText("Checking your garden name…")).toBeVisible();
    const confirm = screen.getByRole("button", { name: "Import listings" });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(mocks.importRows).not.toHaveBeenCalled();

    mocks.profile.isFetching = false;
    rerender(<DashboardCatalogImporter initialDraft={draft} />);
    expect(
      screen.getByLabelText("Public garden name (optional)"),
    ).toBeVisible();
    expect(confirm).toBeEnabled();
  });

  it("offers a retry after a profile error and can import without saving the typed name", async () => {
    const draft = { ...mocks.draft!, matchedRows: [createReadyRow(1)] };
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
      listingIds: ["1"],
      existingCount: 0,
      skippedExactCount: 0,
    });
    const { rerender } = render(
      <DashboardCatalogImporter initialDraft={draft} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    fireEvent.change(screen.getByLabelText(/Public garden name/), {
      target: { value: "Cedar Hill" },
    });
    mocks.profileError = true;
    rerender(<DashboardCatalogImporter initialDraft={draft} />);
    expect(screen.queryByLabelText(/Public garden name/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.refetchProfile).toHaveBeenCalledOnce();
    expect(mocks.importRows).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Import listings only" }),
    );
    expect(
      await screen.findByText("All ready listings are in your catalog"),
    ).toBeVisible();
    expect(mocks.importRows.mock.calls[0]?.[0]).toMatchObject({
      gardenName: undefined,
    });
  });

  it("collects a public name separately from a list and only sends it on confirmation", async () => {
    const draft = {
      ...mocks.draft!,
      importListTitle: "Spring sale",
      matchedRows: [createReadyRow(1)],
    };
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
      listingIds: ["1"],
      existingCount: 0,
      skippedExactCount: 0,
    });
    render(<DashboardCatalogImporter initialDraft={draft} />);
    const open = screen.getByRole("button", { name: "Import 1 listing" });
    fireEvent.click(open);
    const field = screen.getByLabelText(/Public garden name/);
    expect(field).toHaveValue("");
    fireEvent.change(field, { target: { value: "  Cedar Hill  " } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.importRows).not.toHaveBeenCalled();
    fireEvent.click(open);
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    await screen.findByRole("link", { name: "View public catalog" });
    expect(mocks.importRows).toHaveBeenCalledWith(
      expect.objectContaining({
        gardenName: "Cedar Hill",
        list: { key: "project-1", title: "Spring sale" },
      }),
    );
    expect(JSON.stringify(mocks.writeDraft.mock.calls)).not.toContain(
      "Cedar Hill",
    );
    expect(JSON.stringify(mocks.capturePosthogEvent.mock.calls)).not.toContain(
      "Cedar Hill",
    );
  });

  it("rechecks a garden name set elsewhere before retrying the import", async () => {
    const draft = { ...mocks.draft!, matchedRows: [createReadyRow(1)] };
    mocks.importRows
      .mockRejectedValueOnce(
        new Error("Your garden name changed. Check it before importing again."),
      )
      .mockResolvedValueOnce({
        createdCount: 1,
        listingIds: ["1"],
        existingCount: 0,
        skippedExactCount: 0,
      });
    mocks.refetchProfile.mockImplementation(() => {
      mocks.gardenName = "Other garden";
    });
    render(<DashboardCatalogImporter initialDraft={draft} />);
    const open = screen.getByRole("button", { name: "Import 1 listing" });
    fireEvent.click(open);
    fireEvent.change(screen.getByLabelText(/Public garden name/), {
      target: { value: "Old name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    expect(await screen.findByText(/Your garden name changed/)).toBeVisible();
    fireEvent.click(open);
    expect(screen.queryByLabelText(/Public garden name/)).not.toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Other garden");
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    await screen.findByRole("link", { name: "View public catalog" });
    expect(mocks.importRows.mock.calls[1]![0].gardenName).toBeUndefined();
  });

  it("explains publication before a write and keeps the next batch ready beside a buyer view", async () => {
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
    expect(screen.getByText("100 of 201 selected.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "View as a buyer" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Import 100 listings" }),
    );
    expect(
      screen.getByText(
        "New listings go public immediately. Private notes stay private. Only priced flowers have an Add to cart button. 101 listings will remain.",
      ),
    ).toBeVisible();
    expect(mocks.importRows).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.importRows).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Import 100 listings" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));

    expect(
      await screen.findByRole("heading", { name: "101 listings remain" }),
    ).toBeVisible();
    expect(screen.getByText("100 listings imported")).toBeVisible();
    expect(screen.getByText("101 listings remain.")).toBeVisible();
    const buyer = await screen.findByRole("link", { name: "View as a buyer" });
    expect(screen.getByRole("alert")).toContainElement(buyer);
    expect(buyer).toHaveAttribute("href", "/garden-slug?live=1#listings");
    expect(buyer).toHaveAttribute("target", "_blank");
    expect(buyer).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(
      screen.queryByRole("link", { name: "View public catalog" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(screen.getByText("100 of 101 selected.")).toBeVisible();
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
    expect(
      await screen.findByRole("link", { name: "View as a buyer" }),
    ).toBeVisible();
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
    expect(screen.queryByRole("link", { name: "View as a buyer" })).toBeNull();
    expect(
      screen.getByRole("link", { name: "View public catalog" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeVisible();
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

  it.each([
    ["user-1", null, true],
    ["user-1", "HIDDEN", false],
    [undefined, null, false],
    ["another-member", null, false],
  ] as const)(
    "shows a resumed buyer view only for visible imports with a verified owner (%s, %s)",
    (importOwnerId, status, visible) => {
      const first = createReadyRow(1);
      const draft = {
        ...mocks.draft!,
        matchedRows: [first, createReadyRow(2)],
        importOwnerId,
      };
      mocks.readStatus.mockReturnValue({
        data: {
          userId: "user-1",
          list: null,
          listings: [{ ...savedListing(first), status }],
        },
      });
      render(<DashboardCatalogImporter initialDraft={draft} />);
      const buyer = screen.queryByRole("link", { name: "View as a buyer" });
      if (visible) expect(buyer).toBeVisible();
      else expect(buyer).toBeNull();
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
      expect(mocks.importRows).not.toHaveBeenCalled();
    },
  );

  it("refreshes a changed match and requires individual review across reloads", async () => {
    const hidden = createReadyRow(1);
    const draft = {
      ...mocks.draft!,
      importListTitle: "Spring sale",
      matchedRows: [hidden, createReadyRow(2)],
    };
    const data = {
      userId: "user-1",
      list: null,
      listings: [
        { ...savedListing(hidden), sourceRowId: null, status: "HIDDEN" },
      ],
    };
    const refetch = vi.fn(async () => {
      mocks.readStatus.mockReturnValue({
        data: { ...data, listings: [] },
        refetch,
      });
    });
    mocks.readStatus.mockReturnValue({ data, refetch });
    mocks.importRows.mockRejectedValueOnce(
      new Error(
        "A listing changed after review. Reload this page and check Listing 1 before importing again.",
      ),
    );
    const view = render(<DashboardCatalogImporter initialDraft={draft} />);
    fireEvent.click(screen.getByRole("button", { name: "Import 2 listings" }));
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    const error = await screen.findByText("Import did not finish");
    expect(error.closest('[role="alert"]')).toHaveFocus();
    expect(refetch).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Import 1 listing" }),
    ).toBeEnabled();
    const saved = mocks.writeDraft.mock.calls.at(-1)![0];
    expect(saved.importReviewRowIds).toEqual([hidden.id]);
    view.unmount();
    const { result } = renderHook(() => useDashboardCatalogImport(saved));
    expect(result.current.reviewWarning).toContain("Check Listing 1");
    expect(result.current.selectedReadyRows.map((row) => row.id)).toEqual([
      "source-row-2",
    ]);
    await act(async () =>
      result.current.setRowsSelected([hidden.id, "source-row-2"], true),
    );
    expect(result.current.selectedRowIds.has(hidden.id)).toBe(false);
    await act(async () => result.current.setRowSelected(hidden.id, true));
    expect(result.current.selectedReadyRows).toHaveLength(2);
    expect(result.current.reviewWarning).toBeNull();
    expect(mocks.importRows).toHaveBeenCalledOnce();
  });

  it("restores the buyer link after skipping a changed match without publishing it", async () => {
    const hidden = createReadyRow(1);
    const ready = Array.from({ length: 99 }, (_, i) => createReadyRow(i + 2));
    const prior = createReadyRow(101);
    const draft = {
      ...mocks.draft!,
      matchedRows: [hidden, ...ready, prior],
      importListTitle: "Spring sale",
      importOwnerId: "user-1",
      importListId: "sale",
    };
    const saved = (row: CatalogImportRow) => ({
      ...savedListing(row),
      id: "saved-" + row.id,
    });
    const status = (rows: CatalogImportRow[]) => ({
      userId: "user-1",
      list: { id: "sale", title: "Spring sale", listings: rows.map(saved) },
      listings: rows.map(saved),
    });
    const data = status([prior]);
    const refetch = vi.fn(async () => {
      mocks.readStatus.mockReturnValue({ data });
    });
    mocks.readStatus.mockReturnValue({
      data: {
        ...data,
        listings: [
          ...data.listings,
          { ...saved(hidden), sourceRowId: null, status: "HIDDEN" },
        ],
      },
      refetch,
    });
    mocks.importRows
      .mockRejectedValueOnce(
        new Error(
          "A listing changed after review. Reload this page and check Listing 1 before importing again.",
        ),
      )
      .mockResolvedValueOnce({
        listId: "sale",
        createdCount: 99,
        existingCount: 0,
        skippedExactCount: 0,
        listingIds: ready.map((row) => saved(row).id),
      });
    const buyer = () => screen.queryByRole("link", { name: "View as a buyer" });
    const confirm = (count: number) => {
      fireEvent.click(
        screen.getByRole("button", { name: `Import ${count} listings` }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    };
    const expectPartial = () => {
      expect(screen.getByText(/Check Listing 1/)).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Import selected" }),
      ).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
      expect(
        screen.queryByRole("link", { name: "View public catalog" }),
      ).toBeNull();
      expect(buyer()).toHaveAttribute("href", "/garden-slug?live=1#listings");
    };
    const view = render(<DashboardCatalogImporter initialDraft={draft} />);
    expect(buyer()).toBeVisible();
    confirm(100);
    await screen.findByText("Import did not finish");
    expect(buyer()).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    confirm(99);
    await screen.findByText("99 listings imported");
    const retry = mocks.importRows.mock.calls[1]![0] as {
      rows: { importKey: string }[];
    };
    expect(retry.rows.map((row) => row.importKey)).toEqual(
      ready.map((row) => "project-1:" + row.id),
    );
    expectPartial();
    view.unmount();
    const resumed = mocks.writeDraft.mock.calls.at(-1)![0];
    expect(resumed.importReviewRowIds).toEqual([hidden.id]);
    mocks.readStatus.mockReturnValue({ data: status([prior, ...ready]) });
    render(<DashboardCatalogImporter initialDraft={resumed} />);
    expectPartial();
    const { result } = renderHook(() => useDashboardCatalogImport(resumed));
    await act(async () => result.current.setRowsSelected([hidden.id], true));
    expect(result.current.selectedReadyRows).toHaveLength(0);
    expect(result.current.canViewPartialCatalog).toBe(true);
    expect(mocks.importRows).toHaveBeenCalledTimes(2);
  });

  it("announces publication only when the selected batch includes new listings", async () => {
    mocks.profile.isFetching = true;
    const hidden = Array.from({ length: 100 }, (_, i) => createReadyRow(i + 1));
    const draft = {
      ...mocks.draft!,
      matchedRows: [...hidden, createReadyRow(101)],
      importListTitle: "Spring sale",
    };
    mocks.readStatus.mockReturnValue({
      data: {
        userId: "user-1",
        list: null,
        listings: hidden.map((row) => ({
          ...savedListing(row),
          id: `saved-${row.id}`,
          sourceRowId: null,
          status: "HIDDEN",
        })),
      },
    });
    mocks.importRows.mockResolvedValue({
      createdCount: 0,
      existingCount: 0,
      skippedExactCount: 100,
      listId: "list-1",
      listingIds: hidden.map((row) => `saved-${row.id}`),
    });
    render(<DashboardCatalogImporter initialDraft={draft} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Import 100 listings" }),
    );
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Spring sale");
    expect(dialog).toHaveTextContent("Hidden listings stay hidden.");
    expect(dialog).not.toHaveTextContent("go public");
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    expect(await screen.findByText("No new listings needed")).toBeVisible();
    expect(mocks.importRows.mock.calls[0]?.[0]).toMatchObject({
      rows: hidden.map((row) => ({
        importKey: `project-1:${row.id}`,
        expectedListingId: `saved-${row.id}`,
      })),
    });
    expect(
      screen.queryByRole("link", {
        name: /View as a buyer|View public catalog/,
      }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "New listings go public immediately.",
    );
  });

  it("keeps the saved result while the buyer view catches up and checks it without writing again", async () => {
    mocks.draft!.matchedRows = [createReadyRow(1)];
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
      listingIds: ["new"],
      existingCount: 0,
      skippedExactCount: 0,
    });
    mocks.draft!.parsedSpreadsheet!.source = "playground";
    mocks.updating = true;
    const show = () => <DashboardCatalogImporter initialDraft={mocks.draft} />;
    const { rerender } = render(show());
    fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
    const recheck = await screen.findByRole("button", { name: "Check again" });
    expect(
      screen.queryByRole("link", { name: "View public catalog" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(mocks.trackPlaygroundStage).not.toHaveBeenCalled();
    fireEvent.click(recheck);
    expect(mocks.recheckCatalog).toHaveBeenCalledOnce();
    mocks.updating = false;
    mocks.gardenName = "Cedar Hill";
    rerender(show());
    expect(screen.getByText("Cedar Hill", { exact: true })).toBeVisible();
    expect(
      screen.getByRole("link", { name: "View public catalog" }),
    ).toHaveAttribute("href", "/garden-slug?live=1#listings");
    expect(mocks.trackPlaygroundStage).toHaveBeenCalledWith(
      "playground_link_ready",
    );
    expect(mocks.importRows).toHaveBeenCalledOnce();
  });

  it("excludes prepared links and direct uploads from the Playground result", async () => {
    const prepared = { ...createReadyRow(1), id: "preview-listing-1" };
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
      listingIds: ["saved"],
      existingCount: 0,
      skippedExactCount: 0,
    });
    for (const example of [false, true]) {
      if (example) mocks.draft!.parsedSpreadsheet!.source = "playground";
      mocks.draft!.matchedRows = [example ? prepared : createReadyRow(1)];
      const view = render(
        <DashboardCatalogImporter initialDraft={mocks.draft} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Import 1 listing" }));
      fireEvent.click(screen.getByRole("button", { name: "Import listings" }));
      await screen.findByRole("link", { name: "View public catalog" });
      expect(mocks.trackPlaygroundStage).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("waits for a successful refresh and the signed-in grower's saved profile", async () => {
    mocks.draft!.matchedRows = [createReadyRow(1)];
    mocks.importRows.mockResolvedValue({
      createdCount: 1,
      listingIds: ["new"],
      existingCount: 0,
      skippedExactCount: 0,
    });
    mocks.draft!.parsedSpreadsheet!.source = "playground";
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
    expect(mocks.trackPlaygroundStage).not.toHaveBeenCalled();
    mocks.profile.userId = "user-1";
    rerender(renderImport());
    expect(mocks.trackPlaygroundStage).toHaveBeenCalledWith(
      "playground_link_ready",
    );
    expect(link()).toHaveAttribute("href", "/garden-slug?live=1#listings");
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
    expect(screen.queryByRole("link", { name: "View as a buyer" })).toBeNull();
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

    const view = () => <DashboardCatalogImporter initialDraft={mocks.draft} />;
    const { rerender } = render(view());
    const buyer = () => screen.queryByRole("link", { name: "View as a buyer" });
    fireEvent.click(
      screen.getByRole("button", { name: "Import 100 listings" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Import listings" }));

    await screen.findByText(
      "Listings were saved. Dashboard refresh did not finish.",
    );
    expect(buyer()).toBeNull();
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

    mocks.profile.isFetching = true;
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
    expect(buyer()).toBeNull();
    mocks.profile = { userId: "other-member", isFetching: false };
    rerender(view());
    expect(buyer()).toBeNull();
    mocks.profile.userId = "user-1";
    rerender(view());
    expect(buyer()).toHaveAttribute("href", "/garden-slug?live=1#listings");
    expect(mocks.importRows).toHaveBeenCalledOnce();
    expect(mocks.capturePosthogEvent).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { name: "101 listings remain" }),
    ).toBeVisible();
  });
});
