import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DashboardCatalogImporterClient } from "@/app/dashboard/imports/_components/dashboard-catalog-importer-client";

const mocks = vi.hoisted(() => ({
  readDraft: vi.fn(),
  usePro: vi.fn(),
}));

vi.mock("@/app/dashboard/_components/dashboard-db-provider", () => ({
  useDashboardDb: () => ({ userId: "member-1" }),
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "clerk-1" }),
  SignOutButton: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/lib/catalog-importer-draft", () => ({
  readCatalogImporterDraft: mocks.readDraft,
}));

vi.mock("@/hooks/use-pro", () => ({
  usePro: mocks.usePro,
}));

vi.mock(
  "@/app/dashboard/imports/_components/dashboard-import-pro-gate",
  () => ({
    DashboardImportProGate: () => <div>Pro import gate</div>,
  }),
);

vi.mock(
  "@/app/dashboard/imports/_components/dashboard-catalog-importer",
  () => ({
    DashboardCatalogImporter: () => <div>Catalog import workflow</div>,
  }),
);

describe("DashboardCatalogImporterClient", () => {
  it.each([true, false])(
    "hides another member's draft before review or checkout (Pro %s)",
    async (isPro) => {
      mocks.readDraft.mockResolvedValue({
        projectId: "playground-saved",
        importOwnerId: "member-2",
      });
      mocks.usePro.mockReturnValue({ isPro, isLoading: false });
      render(
        <DashboardCatalogImporterClient expectedImportId="playground-saved" />,
      );
      expect(
        await screen.findByRole("button", { name: "Switch accounts" }),
      ).toBeVisible();
      expect(screen.queryByText("Pro import gate")).not.toBeInTheDocument();
      expect(
        screen.queryByText("Catalog import workflow"),
      ).not.toBeInTheDocument();
    },
  );

  it.each([
    null,
    { projectId: "unrelated", mapping: { title: 0, privateNote: 0 } },
  ])(
    "keeps a missing or different draft out of the paid return",
    async (draft) => {
      mocks.readDraft.mockResolvedValue(draft);
      mocks.usePro.mockReturnValue({ isPro: true, isLoading: false });
      render(
        <DashboardCatalogImporterClient expectedImportId="playground-first" />,
      );
      const back = await screen.findByRole("link", { name: "Open Playground" });
      expect(back).toHaveAttribute("href", "/playground");
      expect(back.closest(".ph-no-capture.sentry-block")).not.toBeNull();
      expect(
        screen.getByText(
          draft
            ? "This browser has a different draft"
            : "Find your Playground list",
        ),
      ).toBeVisible();
      expect(screen.queryByText("Review columns")).not.toBeInTheDocument();
      expect(
        screen.queryByText("Catalog import workflow"),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Pro import gate")).not.toBeInTheDocument();
    },
  );

  it.each([true, false])(
    "checks a duplicate name and private note mapping before loading the dashboard workflow (Pro %s)",
    async (isPro) => {
      mocks.readDraft.mockResolvedValue({
        mapping: { title: 0, privateNote: 0 },
      });
      mocks.usePro.mockReturnValue({
        isFetching: false,
        isLoading: false,
        isPro,
      });

      render(<DashboardCatalogImporterClient />);

      const link = await screen.findByRole("link", { name: "Review columns" });
      expect(link).toHaveAttribute(
        "href",
        expect.stringContaining("/catalog-importer"),
      );
      expect(link.closest(".ph-no-capture.sentry-block")).not.toBeNull();
      expect(screen.queryByText("Pro import gate")).toBeNull();
      expect(screen.queryByText("Catalog import workflow")).toBeNull();
      fireEvent.click(
        screen.getByRole("button", { name: "Use private notes as names" }),
      );
      expect(
        screen.getByText(isPro ? "Catalog import workflow" : "Pro import gate"),
      ).toBeVisible();
    },
  );

  it.each([
    [true, false],
    [false, false],
    [true, true],
    [false, true],
  ])(
    "checks the original private heading before dashboard actions (Pro %s, banner %s)",
    async (isPro, banner) => {
      mocks.readDraft.mockResolvedValue({
        headerRowIndex: null,
        mapping: { title: 1, privateNote: null },
        parsedSpreadsheet: {
          sheets: [
            { name: "Other", rows: [["ID", "Daylily"]] },
            {
              name: "Sale",
              rows: [
                ...(banner ? [["Spring Inventory", "Daylily"]] : []),
                [banner ? "Selection" : "Daylily", "Private note"],
                ["Happy Returns", "Hold two for our customer"],
              ],
            },
          ],
        },
        selectedSheetIndex: 1,
        matchedRows: [
          { title: "Hold two for our customer", description: "Saved edit" },
        ],
      });
      mocks.usePro.mockReturnValue({
        isFetching: false,
        isLoading: false,
        isPro,
      });
      render(<DashboardCatalogImporterClient />);
      expect(
        await screen.findByRole("link", { name: "Review columns" }),
      ).toBeVisible();
      expect(screen.queryByText("Catalog import workflow")).toBeNull();
      expect(screen.queryByText("Pro import gate")).toBeNull();
    },
  );

  it("waits for a free-account Pro recheck before showing column review or the Pro gate", async () => {
    mocks.readDraft.mockResolvedValue({
      mapping: { title: 0, privateNote: 0 },
    });
    mocks.usePro.mockReturnValue({
      isFetching: true,
      isLoading: false,
      isPro: false,
    });

    render(<DashboardCatalogImporterClient />);

    expect(await screen.findByText("Checking your import…")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Review columns" })).toBeNull();
    expect(screen.queryByText("Pro import gate")).toBeNull();
  });

  it("does not prompt when name and private note come from separate columns", async () => {
    mocks.readDraft.mockResolvedValue({
      mapping: { title: 0, privateNote: 1 },
    });
    mocks.usePro.mockReturnValue({
      isFetching: false,
      isLoading: false,
      isPro: true,
    });

    render(<DashboardCatalogImporterClient />);

    expect(await screen.findByText("Catalog import workflow")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Review columns" })).toBeNull();
  });

  it("shows the Pro gate instead of the import workflow for free accounts", async () => {
    mocks.readDraft.mockResolvedValue(null);
    mocks.usePro.mockReturnValue({ isLoading: false, isPro: false });

    render(<DashboardCatalogImporterClient />);

    const gate = await screen.findByText("Pro import gate");
    expect(gate).toBeVisible();
    expect(gate.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expect(
      screen.queryByText("Catalog import workflow"),
    ).not.toBeInTheDocument();
  });

  it("shows the import workflow for Pro accounts", async () => {
    mocks.readDraft.mockResolvedValue(null);
    mocks.usePro.mockReturnValue({ isLoading: false, isPro: true });

    render(<DashboardCatalogImporterClient />);

    const workflow = await screen.findByText("Catalog import workflow");
    expect(workflow).toBeVisible();
    expect(workflow.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expect(screen.queryByText("Pro import gate")).not.toBeInTheDocument();
  });
});
