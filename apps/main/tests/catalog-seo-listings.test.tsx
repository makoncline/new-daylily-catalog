import { render, screen, within } from "@testing-library/react";
import { type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CatalogSeoListings } from "@/app/(public)/[userSlugOrId]/_components/catalog-seo-listings";
import { type RouterOutputs } from "@/trpc/react";

vi.mock("next/link", () => ({
  default: ({
    prefetch,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props} data-prefetch={String(prefetch)} />
  ),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useParams: () => ({
    userSlugOrId: "rollingoaksdaylilies",
  }),
  useRouter: () => ({
    push: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-listing-dialog-query-state", () => ({
  useListingDialogQueryState: () => ({
    viewingId: null,
    closeListing: vi.fn(),
  }),
}));

type Listing = RouterOutputs["public"]["getListings"][number];

function createListing(id: string, title: string, slug: string): Listing {
  return {
    id,
    title,
    slug,
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    description: null,
    price: null,
    userId: "user-1",
    user: {
      profile: {
        slug: "rollingoaksdaylilies",
        title: "Rolling Oaks Daylilies",
      },
    },
    userSlug: "rollingoaksdaylilies",
    sellerTitle: "Rolling Oaks Daylilies",
    lists: [],
    images: [],
    ahsListing: null,
    cultivarReference: null,
    cultivarReferenceImage: null,
  } as unknown as Listing;
}

describe("CatalogSeoListings", () => {
  it("keeps the shared catalog live in the first HTML for listings and pagination", ({
    onTestFinished,
  }) => {
    const previous = window.location.href;
    window.history.replaceState(null, "", "/cedar-hill?live=1&ref=message");
    onTestFinished(() => window.history.replaceState(null, "", previous));

    const html = renderToStaticMarkup(
      <CatalogSeoListings
        canonicalUserSlug="cedar-hill"
        gardenTitle="Cedar Hill"
        listings={[createListing("7", "Ruby Spider", "ruby-spider")]}
        profileLists={[]}
        page={1}
        totalPages={2}
        totalCount={13}
        forSaleCount={0}
      />,
    );
    expect(html).toContain('href="/cedar-hill/ruby-spider?live=1"');
    expect(html).toContain('href="/cedar-hill/page/2?live=1#listings"');
    expect(html).not.toContain("ref=message");
  });

  it("renders canonical listing links with an ID fallback", () => {
    render(
      <CatalogSeoListings
        canonicalUserSlug="rollingoaksdaylilies"
        gardenTitle="Rolling Oaks Daylilies"
        listings={[
          createListing("listing-1", "A Green Desire", "a-green-desire"),
          createListing("listing-2", "Seedling 24-7", ""),
        ]}
        profileLists={[]}
        page={1}
        totalPages={1}
        totalCount={2}
        forSaleCount={0}
      />,
    );

    const section = within(document.getElementById("listings")!);
    expect(
      section.getByRole("link", { name: "Rolling Oaks Daylilies" }),
    ).toHaveAttribute("href", "#profile");
    expect(
      screen.getByRole("link", { name: "View A Green Desire" }),
    ).toHaveAttribute("href", "/rollingoaksdaylilies/a-green-desire");
    expect(
      screen.getByRole("link", { name: "View Seedling 24-7" }),
    ).toHaveAttribute("href", "/rollingoaksdaylilies/listing-2");
  });

  it.each([null, "  "])(
    "keeps an account ID out of a blank garden name %j",
    (title) => {
      render(
        <CatalogSeoListings
          canonicalUserSlug="user-1"
          gardenTitle={title}
          listings={[]}
          profileLists={[]}
          page={1}
          totalPages={1}
          totalCount={0}
          forSaleCount={0}
        />,
      );

      expect(
        screen.getByRole("link", { name: "Daylily Catalog" }),
      ).toHaveAttribute("href", "#profile");
      expect(document.body).not.toHaveTextContent("user-1");
    },
  );

  it("renders list cards that link to catalog search with list filter", () => {
    render(
      <CatalogSeoListings
        canonicalUserSlug="rollingoaksdaylilies"
        gardenTitle="Rolling Oaks Daylilies"
        listings={[]}
        profileLists={[
          {
            id: "5",
            title: "General Listing",
            description: "Registered daylilies",
            listingCount: 1610,
          },
          {
            id: "4",
            title: "Kay Cline Seedlings",
            description: "Unregistered seedlings",
            listingCount: 1109,
          },
        ]}
        page={1}
        totalPages={245}
        totalCount={2931}
        forSaleCount={1200}
      />,
    );

    expect(
      screen.getByRole("link", { name: /General Listing/i }),
    ).toHaveAttribute("href", "/rollingoaksdaylilies/search?lists=5");
    expect(
      screen.getByRole("link", { name: /General Listing/i }),
    ).toHaveAttribute("data-prefetch", "false");
    expect(
      screen.getByRole("link", { name: /Kay Cline Seedlings/i }),
    ).toHaveAttribute("href", "/rollingoaksdaylilies/search?lists=4");
  });

  it("renders for sale card first in the lists section", () => {
    render(
      <CatalogSeoListings
        canonicalUserSlug="rollingoaksdaylilies"
        gardenTitle="Rolling Oaks Daylilies"
        listings={[]}
        profileLists={[
          {
            id: "5",
            title: "General Listing",
            description: "Registered daylilies",
            listingCount: 1610,
          },
          {
            id: "4",
            title: "Kay Cline Seedlings",
            description: "Unregistered seedlings",
            listingCount: 1109,
          },
        ]}
        page={1}
        totalPages={245}
        totalCount={2931}
        forSaleCount={917}
      />,
    );

    const listsSection = document.getElementById("lists");
    expect(listsSection).not.toBeNull();
    const listLinks = within(listsSection!).getAllByRole("link");

    expect(listLinks[0]).toHaveAttribute(
      "href",
      "/rollingoaksdaylilies/search?price=true",
    );
    expect(within(listLinks[0]!).getByText("For Sale")).toBeVisible();
  });

  it("uses page-only search href for the search CTA", () => {
    render(
      <CatalogSeoListings
        canonicalUserSlug="rollingoaksdaylilies"
        gardenTitle="Rolling Oaks Daylilies"
        listings={[]}
        profileLists={[]}
        page={3}
        totalPages={245}
        totalCount={2931}
        forSaleCount={1200}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Search and filter listings" }),
    ).toHaveAttribute("href", "/rollingoaksdaylilies/search?page=3");
    expect(
      screen.getByRole("link", { name: "Search and filter listings" }),
    ).toHaveAttribute("data-prefetch", "false");
  });

  it("anchors pagination links to listings section", () => {
    render(
      <CatalogSeoListings
        canonicalUserSlug="rollingoaksdaylilies"
        gardenTitle="Rolling Oaks Daylilies"
        listings={[]}
        profileLists={[]}
        page={3}
        totalPages={245}
        totalCount={2931}
        forSaleCount={1200}
      />,
    );

    expect(document.getElementById("lists")).toBeNull();
    expect(screen.getByTestId("legacy-page-prev")).toHaveAttribute(
      "href",
      "/rollingoaksdaylilies/page/2#listings",
    );
    expect(screen.getByTestId("legacy-page-next")).toHaveAttribute(
      "href",
      "/rollingoaksdaylilies/page/4#listings",
    );
    expect(screen.getByTestId("legacy-page-next")).toHaveAttribute(
      "data-prefetch",
      "false",
    );
    expect(screen.getByTestId("legacy-top-page-prev")).toHaveAttribute(
      "href",
      "/rollingoaksdaylilies/page/2#listings",
    );
    expect(screen.getByTestId("legacy-top-page-next")).toHaveAttribute(
      "href",
      "/rollingoaksdaylilies/page/4#listings",
    );
  });

  it("renders a for sale card linking to search with sale filter when for sale listings exist", () => {
    render(
      <CatalogSeoListings
        canonicalUserSlug="rollingoaksdaylilies"
        gardenTitle="Rolling Oaks Daylilies"
        listings={[]}
        profileLists={[]}
        page={1}
        totalPages={245}
        totalCount={2931}
        forSaleCount={917}
      />,
    );

    expect(screen.getByRole("link", { name: /for sale/i })).toHaveAttribute(
      "href",
      "/rollingoaksdaylilies/search?price=true",
    );
    expect(screen.getByText("917 listings")).toBeVisible();
  });

  it("does not render a for sale card when no for sale listings exist", () => {
    render(
      <CatalogSeoListings
        canonicalUserSlug="rollingoaksdaylilies"
        gardenTitle="Rolling Oaks Daylilies"
        listings={[]}
        profileLists={[]}
        page={1}
        totalPages={245}
        totalCount={2931}
        forSaleCount={0}
      />,
    );

    expect(document.getElementById("lists")).toBeNull();
    expect(
      screen.queryByRole("link", { name: /for sale/i }),
    ).not.toBeInTheDocument();
  });
});
