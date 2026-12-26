import "fake-indexeddb/auto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardImportProGate } from "@/app/dashboard/imports/_components/dashboard-import-pro-gate";
import { createCatalogImportRows } from "@/lib/catalog-importer";
import type * as CatalogImporterFile from "@/lib/catalog-importer-file";
import {
  clearCatalogImporterDraft,
  readCatalogImporterDraft,
  writeCatalogImporterDraft,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";

const mocks = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  openStripePortal: vi.fn(),
  routerPush: vi.fn(),
  sendToCheckout: vi.fn(),
  usePro: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mocks.routerPush,
  }),
}));
vi.mock("@/lib/catalog-importer-file", async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogImporterFile>()),
  downloadCatalogImportFile: mocks.downloadFile,
}));
vi.mock("@/hooks/use-pro", () => ({
  usePro: mocks.usePro,
}));
vi.mock("@/hooks/use-stripe-portal", () => ({
  useStripePortal: () => ({
    isPending: false,
    openStripePortal: mocks.openStripePortal,
  }),
}));

function preparedDraft(): CatalogImporterDraft {
  const parsedSpreadsheet = {
    fileName: "garden.csv",
    sheets: [
      {
        name: "Catalog",
        rows: [
          ["name", "price", "description", "private note"],
          ["Garden Bloom", "15", "Rose flower", "West bed"],
        ],
      },
    ],
  };
  const mapping = {
    cultivarReferenceId: null,
    description: 2,
    price: 1,
    privateNote: 3,
    title: 0,
  };
  const matchedRows = createCatalogImportRows({
    rows: parsedSpreadsheet.sheets[0]!.rows,
    headerRowIndex: 0,
    mapping,
  }).map((row) => ({ ...row, linkState: "intentionally-unmatched" as const }));
  return {
    activeReviewRowId: null,
    headerRowIndex: 0,
    mapping,
    matchedRows,
    matchedRowsKey: "ready",
    parsedSpreadsheet,
    projectId: "garden-project",
    selectedSheetIndex: 0,
    version: 3,
  };
}

describe("DashboardImportProGate", () => {
  beforeEach(async () => {
    await clearCatalogImporterDraft();
    vi.clearAllMocks();
    mocks.downloadFile.mockResolvedValue(undefined);
    mocks.usePro.mockReturnValue({
      isLoading: false,
      isPending: false,
      isPro: false,
      sendToCheckout: mocks.sendToCheckout,
      subscriptionStatus: "none",
    });
  });
  it("restores prepared downloads without loading the public builder or changing the draft", async () => {
    const draft = preparedDraft();
    await writeCatalogImporterDraft(draft);
    const restoredDraft = await readCatalogImporterDraft();
    render(<DashboardImportProGate initialDraft={restoredDraft} />);
    expect(screen.getByText("Pro required")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Create 1 prepared listing" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Upgrade to Pro" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Not ready for Pro? Tell us why" }),
    ).toBeVisible();
    for (const [name, fileName] of [
      ["Download prepared import file", "garden-prepared-import.csv"],
      ["Download enhanced original", "garden-enhanced-original.csv"],
    ]) {
      const button = screen.getByRole("button", { name });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() =>
        expect(mocks.downloadFile).toHaveBeenLastCalledWith(
          expect.objectContaining({ fileName }),
        ),
      );
    }
    expect(JSON.stringify(mocks.downloadFile.mock.lastCall)).toContain(
      "Rose flower",
    );
    expect(JSON.stringify(mocks.downloadFile.mock.lastCall)).toContain(
      "West bed",
    );
    expect(await readCatalogImporterDraft()).toEqual(restoredDraft);
  });
  it("keeps a failed download available for retry", async () => {
    mocks.downloadFile.mockRejectedValueOnce(new Error("Download blocked"));
    render(<DashboardImportProGate initialDraft={preparedDraft()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Download prepared import file" }),
    );
    expect(await screen.findByText(/Download blocked/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Download prepared import file" }),
    );
    await waitFor(() => expect(mocks.downloadFile).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByText(/Download blocked/)).not.toBeInTheDocument(),
    );
  });
  it("routes a signed-in non-Pro user with a saved draft through importer checkout", async () => {
    render(<DashboardImportProGate initialDraft={preparedDraft()} />);

    const upgradeButton = screen.getByTestId("dashboard-upgrade-to-pro");
    fireEvent.click(upgradeButton);

    expect(mocks.routerPush).toHaveBeenCalledWith(
      "/catalog-importer/checkout?import_id=garden-project",
    );
    expect(mocks.sendToCheckout).not.toHaveBeenCalled();
    await waitFor(() => expect(upgradeButton).toBeEnabled());
  });
  it("adds Playground return_to only when the saved draft came from Playground", async () => {
    const playgroundDraft = preparedDraft();
    playgroundDraft.projectId = "playground-garden";
    playgroundDraft.parsedSpreadsheet = {
      ...playgroundDraft.parsedSpreadsheet!,
      source: "playground",
    };

    const { rerender } = render(
      <DashboardImportProGate initialDraft={playgroundDraft} />,
    );

    fireEvent.click(screen.getByTestId("dashboard-upgrade-to-pro"));
    expect(mocks.routerPush).toHaveBeenLastCalledWith(
      "/catalog-importer/checkout?import_id=playground-garden&return_to=%2Fplayground",
    );

    // An uploaded spreadsheet that reused a playground-* projectId must still return to /catalog-importer.
    const replacedDraft = preparedDraft();
    replacedDraft.projectId = "playground-reused";
    rerender(<DashboardImportProGate initialDraft={replacedDraft} />);

    fireEvent.click(screen.getByTestId("dashboard-upgrade-to-pro"));
    expect(mocks.routerPush).toHaveBeenLastCalledWith(
      "/catalog-importer/checkout?import_id=playground-reused",
    );
  });
  it.each([
    { label: "no draft", draft: null },
    {
      label: "a draft without a saved ID",
      draft: { ...preparedDraft(), projectId: undefined },
    },
    {
      label: "a draft without a spreadsheet",
      draft: { ...preparedDraft(), parsedSpreadsheet: null },
    },
    {
      label: "an unprepared draft",
      draft: { ...preparedDraft(), matchedRows: null },
    },
    {
      label: "a draft with no included listings",
      draft: {
        ...preparedDraft(),
        matchedRows: preparedDraft().matchedRows!.map((row) => ({
          ...row,
          outputState: "removed" as const,
        })),
      },
    },
    {
      label: "a draft with an invalid import ID",
      draft: { ...preparedDraft(), projectId: "   " },
    },
  ])("uses the normal dashboard checkout for $label", ({ draft }) => {
    render(<DashboardImportProGate initialDraft={draft} />);

    fireEvent.click(screen.getByTestId("dashboard-upgrade-to-pro"));

    expect(mocks.sendToCheckout).toHaveBeenCalledTimes(1);
    expect(mocks.routerPush).not.toHaveBeenCalled();
  });
  it("keeps update-billing for accounts needing billing attention even with a saved draft", () => {
    mocks.usePro.mockReturnValue({
      isLoading: false,
      isPending: false,
      isPro: false,
      sendToCheckout: mocks.sendToCheckout,
      subscriptionStatus: "past_due",
    });

    render(<DashboardImportProGate initialDraft={preparedDraft()} />);

    fireEvent.click(screen.getByTestId("dashboard-update-billing"));

    expect(mocks.openStripePortal).toHaveBeenCalledTimes(1);
    expect(mocks.routerPush).not.toHaveBeenCalled();
    expect(mocks.sendToCheckout).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId("dashboard-upgrade-to-pro"),
    ).not.toBeInTheDocument();
  });
  it("hides upgrade and billing actions for already-Pro accounts", () => {
    mocks.usePro.mockReturnValue({
      isLoading: false,
      isPending: false,
      isPro: true,
      sendToCheckout: mocks.sendToCheckout,
      subscriptionStatus: "active",
    });

    render(<DashboardImportProGate initialDraft={preparedDraft()} />);

    expect(
      screen.queryByTestId("dashboard-upgrade-to-pro"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("dashboard-update-billing"),
    ).not.toBeInTheDocument();
  });
});
