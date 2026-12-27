import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  DashboardImportAlreadyExistingRows,
  type DashboardImportExistingMatchRow,
} from "@/app/dashboard/imports/_components/dashboard-import-existing-listings";
import type { CatalogImportRow } from "@/lib/catalog-importer";

const row: CatalogImportRow = {
  cultivarReferenceIdWarning: null,
  description: "Incoming description",
  duplicateAccepted: false,
  duplicateOfSourceRow: null,
  id: "source-row-9",
  linkProvenance: "exact-name",
  linkState: "linked",
  match: null,
  outputState: "included",
  price: 22,
  priceWarning: null,
  privateNote: "Holding area",
  rowKind: "listing",
  sourceCultivarReferenceId: "cultivar-1",
  sourcePrice: "22.00",
  sourceRow: 9,
  sourceTitle: "Vanguard",
  suggestedMatch: null,
  title: "Vanguard",
};

function getMatchRow(
  kind: "exact" | "possible",
): DashboardImportExistingMatchRow {
  return {
    comparable: {
      cultivarReferenceId: "cultivar-1",
      description: "Incoming description",
      price: 22,
      privateNote: "Holding area",
      title: "Vanguard",
    },
    match: {
      kind,
      listings: [
        {
          cultivarReferenceId: "cultivar-1",
          description:
            kind === "exact" ? "Incoming description" : "Existing description",
          id: "listing-1",
          price: 22,
          privateNote: "Holding area",
          title: "Vanguard",
        },
      ],
    },
    row,
  };
}

describe("dashboard existing listings", () => {
  it("shows existing listings without a create override", () => {
    render(
      <DashboardImportAlreadyExistingRows rows={[getMatchRow("exact")]} />,
    );

    expect(
      screen.getByText("1 listing is in your catalog"),
    ).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Row" })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeVisible();
    expect(screen.getByText("Already existed")).toBeVisible();
    expect(screen.getByRole("link", { name: "Vanguard" })).toHaveAttribute(
      "href",
      "/dashboard/listings?editing=listing-1",
    );
    expect(screen.getByText("$22.00")).toBeVisible();
    expect(screen.getByText("Incoming description")).toBeVisible();
    expect(screen.getByText("Holding area")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Create anyway" }),
    ).not.toBeInTheDocument();
  });

  it("keeps possible matches out of the saved count and compares the catalog with the incoming row", () => {
    const possible = getMatchRow("possible");
    const listing = possible.match.listings[0]!;
    listing.id = "listing?one&two";
    listing.price = 0;
    listing.privateNote = "Back bed";
    render(<DashboardImportAlreadyExistingRows rows={[possible]} />);

    const skipped = within(
      screen.getByRole("region", { name: "1 row has a possible match" }),
    );
    expect(skipped.getByText("Not imported")).toBeVisible();
    expect(skipped.getByText("Catalog $0.00")).toBeVisible();
    expect(skipped.getByText("Incoming $22.00")).toBeVisible();
    expect(
      skipped.getByText("Different price, description, private note"),
    ).toBeVisible();
    expect(skipped.getByText("Catalog Back bed")).toBeVisible();
    expect(skipped.getByText("Incoming Holding area")).toBeVisible();
    const link = skipped.getByRole("link", { name: "Vanguard" });
    expect(link).toHaveAttribute(
      "href",
      "/dashboard/listings?editing=listing%3Fone%26two",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(screen.queryByText("Already existed")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /in your catalog/ }),
    ).not.toBeInTheDocument();
  });

  it("shows each candidate and counts each saved listing once across source rows", () => {
    const possible = getMatchRow("possible");
    possible.row = { ...row, id: "source-row-10", sourceRow: 10 };
    possible.match.listings[0]!.id = "candidate";
    possible.match.listings.push({
      ...possible.match.listings[0]!,
      id: "listing-2",
      price: null,
      title: "Another Vanguard",
    });
    const exact = getMatchRow("exact");
    const repeated = {
      ...exact,
      row: { ...row, id: "source-row-11", sourceRow: 11 },
    };
    const imported = {
      ...row,
      id: "source-row-12",
      sourceRow: 12,
      title: "New bloom",
    };
    render(
      <DashboardImportAlreadyExistingRows
        rows={[exact, repeated, possible]}
        importedRows={[exact.row, imported]}
      />,
    );

    const skipped = within(
      screen.getByRole("table", { name: "1 row has a possible match" }),
    );
    expect(skipped.getByRole("link", { name: "Vanguard" })).toBeVisible();
    expect(
      skipped.getByRole("link", { name: "Another Vanguard" }),
    ).toBeVisible();
    expect(skipped.getByText("Catalog No price")).toBeVisible();
    expect(skipped.getByText("Different description")).toBeVisible();
    const saved = within(
      screen.getByRole("table", { name: "2 listings are in your catalog" }),
    );
    expect(saved.getByRole("link", { name: "Vanguard" })).toBeVisible();
    expect(saved.getByText("9, 11")).toBeVisible();
    expect(saved.getByText("New bloom")).toBeVisible();
    expect(saved.getByText("Imported")).toBeVisible();
    expect(saved.queryByText("Not imported")).not.toBeInTheDocument();
  });

  it("shows large imports in batches without changing the saved count", async () => {
    const user = userEvent.setup();
    const importedRows = Array.from({ length: 601 }, (_, index) => ({
      ...row,
      id: `source-row-${index + 1}`,
      sourceRow: index + 1,
      title: `Bloom ${index + 1}`,
    }));
    render(
      <DashboardImportAlreadyExistingRows
        rows={[]}
        importedRows={importedRows}
      />,
    );
    expect(screen.getByText("Bloom 100")).toBeVisible();
    expect(screen.queryByText("Bloom 101")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show 100 more" }));
    expect(screen.getByText("Bloom 101")).toBeVisible();
    expect(screen.queryByText("Bloom 201")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "601 listings are in your catalog" }),
    ).toBeVisible();
  });
});
