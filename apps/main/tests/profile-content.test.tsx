import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type RouterOutputs } from "@/trpc/react";
import { ProfileContent } from "@/app/(public)/[userSlugOrId]/_components/profile-content";

const profile: RouterOutputs["public"]["getProfile"] = {
  id: "user-1",
  slug: "seeded-daylily",
  title: "Seeded Daylily Garden",
  description: null,
  location: null,
  images: [],
  listingCount: 10,
  createdAt: new Date("2025-01-01T00:00:00.000Z"),
  updatedAt: new Date("2025-01-02T00:00:00.000Z"),
  _count: { listings: 10 },
  listCount: 0,
  lists: [],
  hasActiveSubscription: false,
  content: null,
};

describe("ProfileContent", () => {
  it("links to the sale collection without advertising empty sections", () => {
    render(
      <ProfileContent
        initialProfile={profile}
        currentPage={1}
        forSaleCount={10}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Seeded Daylily Garden" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Contact Seller" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "10 listings" })).toHaveAttribute(
      "href",
      "#listings",
    );
    expect(screen.getByRole("link", { name: "Lists" })).toHaveAttribute(
      "href",
      "/seeded-daylily#lists",
    );
    expect(screen.queryByText("0 lists")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /^(Images|About)$/ }),
    ).not.toBeInTheDocument();
    expect(document.querySelector("#images, #about")).toBeNull();
  });

  it.each([
    { blocks: [] },
    { blocks: [{ type: "paragraph", data: { text: "  " } }] },
  ])("omits a blank biography %j and empty list links", (content) => {
    render(
      <ProfileContent
        initialProfile={{ ...profile, content }}
        currentPage={1}
        forSaleCount={0}
      />,
    );

    expect(
      screen.queryByRole("link", { name: /^(Lists|About)$/ }),
    ).not.toBeInTheDocument();
    expect(document.querySelector("#about")).toBeNull();
    expect(screen.getByRole("link", { name: "Listings" })).toHaveAttribute(
      "href",
      "#listings",
    );
  });

  it("keeps the gallery, bio, and links to real lists on later pages", async ({
    onTestFinished,
  }) => {
    vi.stubGlobal("matchMedia", () => new EventTarget());
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    render(
      <ProfileContent
        initialProfile={{
          ...profile,
          images: [
            { id: "image-1", url: "/photo.jpg" },
            { id: "image-2", url: "/garden.jpg" },
          ],
          content: {
            blocks: [
              { type: "table", data: { content: [["Spring shipping"]] } },
            ],
          },
          listCount: 1,
        }}
        currentPage={3}
        forSaleCount={0}
      />,
    );

    expect(screen.getByRole("link", { name: "Images" })).toHaveAttribute(
      "href",
      "#images",
    );
    expect(document.getElementById("images")).toContainElement(
      screen.getByAltText("Seeded Daylily Garden garden image"),
    );
    const thumbnails = screen.getAllByRole("button", {
      name: "Seeded Daylily Garden thumbnail",
    });
    fireEvent.click(thumbnails[1]!);
    expect(
      screen
        .getByAltText("Seeded Daylily Garden garden image")
        .getAttribute("src"),
    ).toContain("garden.jpg");
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute(
      "href",
      "#about",
    );
    await waitFor(() => {
      expect(
        within(document.getElementById("about")!).getByText("Spring shipping"),
      ).toBeVisible();
    });
    expect(screen.getByRole("link", { name: "1 list" })).toHaveAttribute(
      "href",
      "/seeded-daylily#lists",
    );
    expect(screen.getByRole("link", { name: "Lists" })).toHaveAttribute(
      "href",
      "/seeded-daylily#lists",
    );
    expect(screen.getByRole("link", { name: "Search/filter" })).toHaveAttribute(
      "href",
      "/seeded-daylily/search?page=3",
    );
  });
});
