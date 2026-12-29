import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CatalogSearchHeader } from "@/app/(public)/[userSlugOrId]/_components/catalog-search-header";

vi.mock("@/components/floating-cart-button", () => ({
  FloatingCartButton: ({
    showTopButton,
    userName,
  }: {
    showTopButton?: boolean;
    userName?: string;
  }) => (
    <button type="button">
      {showTopButton ? `Contact Seller ${userName ?? ""}`.trim() : "Cart"}
    </button>
  ),
}));

describe("CatalogSearchHeader", () => {
  it.each([null, "  "])("shows a public name for a blank title %j", (title) => {
    render(<CatalogSearchHeader profile={{ id: "user-1", title }} />);

    expect(screen.getByRole("heading")).toHaveTextContent(/^Daylily Catalog$/);
  });

  it("renders garden name and top contact CTA without search filler", () => {
    render(
      <CatalogSearchHeader
        profile={{
          id: "user-1",
          title: "Seeded Daylily Garden",
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Seeded Daylily Garden" }),
    ).toBeVisible();
    expect(
      screen.queryByText("Search and filter listings from this garden."),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /Contact Seller/i }),
    ).toBeVisible();
  });
});
