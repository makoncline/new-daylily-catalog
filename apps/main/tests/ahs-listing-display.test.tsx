import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type RouterOutputs } from "@/trpc/react";
import { AhsListingDisplay } from "@/components/ahs-listing-display";
import { CultivarSocialCard } from "@/components/cultivar-social-card";

type AhsListing = NonNullable<
  RouterOutputs["public"]["getListing"]["ahsListing"]
>;

function createAhsListing(overrides: Partial<AhsListing> = {}): AhsListing {
  return {
    id: "ahs-1",
    name: "Aces Full",
    ahsImageUrl: null,
    hybridizer: "Hansen-D.",
    year: "2010",
    scapeHeight: null,
    bloomSize: null,
    bloomSeason: null,
    form: null,
    ploidy: null,
    foliageType: null,
    bloomHabit: null,
    budcount: null,
    branches: null,
    sculpting: null,
    foliage: null,
    flower: null,
    fragrance: null,
    parentage: null,
    color: null,
    ...overrides,
  };
}

describe("AhsListingDisplay", () => {
  it.each([
    ["Hansen-D.", "2010", "Aces Full(Hansen-D., 2010)"],
    ["Hansen-D.", null, "Aces Full(Hansen-D.)"],
    ["unknown", "2010", "Aces Full(2010)"],
    ["unknown", null, "Aces Full"],
  ])(
    "shows only known cultivar details for %s and %s",
    (hybridizer, year, text) => {
      const { container } = render(
        <AhsListingDisplay
          ahsListing={createAhsListing({ hybridizer, year })}
        />,
      );
      expect(container.textContent).toBe(text);
    },
  );

  it("does not render a cultivar link", () => {
    render(<AhsListingDisplay ahsListing={createAhsListing()} />);

    expect(
      screen.queryByRole("link", { name: "View linked cultivar page" }),
    ).toBeNull();
  });
});

it("prints known credits and the rebloom trait once on sale cards", () => {
  const { container } = render(
    <CultivarSocialCard
      title="Aces Full"
      variant="print"
      ahsListing={createAhsListing({
        hybridizer: "unknown",
        bloomHabit: "Diurnal, Reblooms",
      })}
      extraDetails={{ flowerShow: null, awards: null, rebloom: "Yes" }}
    />,
  );
  expect(container.textContent).toContain("2010");
  expect(container.textContent).not.toMatch(/unknown/i);
  expect(container.textContent).toContain("Diurnal");
  expect(container.textContent?.match(/rebloom/gi)).toHaveLength(1);
});
