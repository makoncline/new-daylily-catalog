// @vitest-environment node

import type { Metadata } from "next";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { generateCatalogsPageMetadata } from "@/app/(public)/catalogs/_seo/metadata";
import { generateMetadata as generateCultivarSearchMetadata } from "@/app/(public)/cultivars/page";
import { buildPublicPageMetadata } from "@/app/(public)/_seo/public-seo";
import { generateHomePageJsonLd } from "@/app/(public)/_seo/json-ld";
import { generateHomePageMetadata } from "@/app/(public)/_seo/metadata";
import { metadata as membershipMetadata } from "@/app/start-membership/page";
import {
  generateCollectionMetadata,
  generateProfileMetadata,
} from "@/app/(public)/[userSlugOrId]/_seo/metadata";
import { getSocialCardImageUrl } from "@/lib/social-card";
import { getCultivarPageMetadata } from "@/app/(public)/cultivar/[cultivarNormalizedName]/_lib/cultivar-page-route";
import { buildCultivarMetaDescription } from "@/app/(public)/cultivar/[cultivarNormalizedName]/_lib/cultivar-meta-description";
import { metadata as privacyMetadata } from "@/app/(public)/privacy/page";
import { metadata as supportMetadata } from "@/app/(public)/support/page";
import { metadata as termsMetadata } from "@/app/(public)/terms/page";

const cultivarMocks = vi.hoisted(() => ({
  getPublicCultivarPage: vi.fn(),
}));

vi.mock("@/server/db/public-cultivar-read-model", () => ({
  getPublicCultivarPage: cultivarMocks.getPublicCultivarPage,
}));

vi.mock("@/config/feature-flags", () => ({
  isPublicCultivarSearchEnabled: () => true,
}));

function getOpenGraphImageUrl(metadata: Metadata) {
  const images = metadata.openGraph?.images;
  const image = Array.isArray(images) ? images[0] : images;
  if (!image) return null;
  if (typeof image === "string" || image instanceof URL)
    return image.toString();
  return image.url.toString();
}

const profile = {
  id: "seller-1",
  title: "Mountain View Daylilies",
  slug: "mountain-view",
  description: "A high-country collection of distinctive daylilies.",
  location: "Colorado",
  images: [
    {
      id: "profile-image-1",
      url: "https://media.daylilycatalog.com/profile.webp",
    },
  ],
  lists: [
    {
      id: "list-1",
      title: "Late Bloomers",
      description: "Color for the final weeks of the daylily season.",
      listingCount: 12,
    },
  ],
};

async function expectShareImage(page: Metadata, image: string) {
  expect(page.openGraph?.images).toMatchObject([
    { url: image, type: "image/png", width: 1200, height: 630 },
  ]);
  expect(page.twitter?.images).toEqual([image]);
  expect(await sharp(`public${image}`).metadata()).toMatchObject({
    format: "png",
    width: 1200,
    height: 630,
  });
}

describe("social sharing metadata", () => {
  it("shares the price list preview on Home and Start Membership", async () => {
    const home = await generateHomePageMetadata("https://daylilycatalog.com");
    const image = "/assets/share/price-list-to-catalog.png";
    expect(home.imageUrl).not.toBe(image);
    await expectShareImage(home, image);
    await expectShareImage(membershipMetadata, image);
  });

  it("shares the grower search image for the catalog directory", async () => {
    const catalogs = await generateCatalogsPageMetadata(
      "https://daylilycatalog.com",
    );
    await expectShareImage(catalogs, "/assets/share/find-a-grower.png");
  });

  it("omits app rich results without verified reviews", async () => {
    const jsonLd = await generateHomePageJsonLd({
      description: "Daylily catalog software for growers.",
      url: "https://daylilycatalog.com",
    });

    expect(jsonLd.map((schema) => schema["@type"])).not.toContain(
      "SoftwareApplication",
    );
  });

  it("uses stable renderer-versioned image URLs", () => {
    expect(
      getSocialCardImageUrl({
        baseUrl: "https://daylilycatalog.com",
        id: "seller-1",
        kind: "catalog",
      }),
    ).toBe("https://daylilycatalog.com/api/og/catalog/seller-1?v=2");
  });

  it("uses the cultivar PNG for Open Graph and Twitter sharing", async () => {
    cultivarMocks.getPublicCultivarPage.mockResolvedValue({
      summary: {
        name: "Millions of Peaches",
        hybridizer: "Kay Cline",
        year: "2021",
      },
      cultivar: { ahsListing: null },
      offers: { summary: { gardensCount: 0, offersCount: 0 } },
      heroImages: [{ url: "https://media.daylilycatalog.com/cultivar.webp" }],
    });

    const metadata = await getCultivarPageMetadata("millions-of-peaches");

    expect(getOpenGraphImageUrl(metadata)).toContain(
      "/api/og/cultivar/millions-of-peaches?v=9",
    );
    expect(metadata.twitter?.images).toEqual([getOpenGraphImageUrl(metadata)]);
  });

  it("keeps the complete cultivar search Open Graph metadata", async () => {
    const metadata = await generateCultivarSearchMetadata({
      searchParams: Promise.resolve({}),
    });

    expect(metadata.openGraph?.description).toBe(metadata.description);
    await expectShareImage(metadata, "/assets/share/find-cultivars.png");
  });

  it("keeps fixed public pages social-complete", () => {
    [privacyMetadata, supportMetadata, termsMetadata].forEach((metadata) => {
      expect(metadata.openGraph?.description).toBe(metadata.description);
      expect(metadata.openGraph?.url).toBe(metadata.url);
      expect(getOpenGraphImageUrl(metadata)).not.toBeNull();
      expect(metadata.twitter?.description).toBe(metadata.description);
    });
  });

  it("uses the site name once for a catalog without a garden name", async () => {
    const metadata = await generateProfileMetadata(
      { ...profile, title: "  ", description: null },
      "https://daylilycatalog.com",
    );

    expect(metadata.title).toBe("Daylily Catalog");
    expect(metadata.description.match(/daylily catalog/gi)).toHaveLength(1);
    expect(metadata.openGraph?.title).toBe(metadata.title);
    expect(metadata.alternates?.canonical).toBe("/mountain-view");
  });

  it("uses a catalog card without replacing the structured-data image", async () => {
    const metadata = await generateProfileMetadata(
      profile,
      "https://daylilycatalog.com",
    );

    expect(metadata.title).toBe("Mountain View Daylilies | Daylily Catalog");
    expect(metadata.imageUrl).toBe(profile.images[0]!.url);
    expect(getOpenGraphImageUrl(metadata)).toBe(
      "https://daylilycatalog.com/api/og/catalog/seller-1?v=2",
    );
    expect(metadata.description?.length).toBeGreaterThanOrEqual(110);
    expect(metadata.description?.length).toBeLessThanOrEqual(160);
    expect(metadata.openGraph?.description).toBe(metadata.description);
  });

  it("completes short profile descriptions and truncates at word boundaries", async () => {
    const shortMetadata = await generateProfileMetadata(
      { ...profile, description: "Where nature grows with you." },
      "https://daylilycatalog.com",
    );
    const longMetadata = await generateProfileMetadata(
      { ...profile, description: "cultivar ".repeat(30).trim() },
      "https://daylilycatalog.com",
    );
    const blankMetadata = await generateProfileMetadata(
      { ...profile, description: null, location: null, title: "X" },
      "https://daylilycatalog.com",
    );

    expect(shortMetadata.description).toContain("Where nature grows with you.");
    expect(shortMetadata.description?.length).toBeGreaterThanOrEqual(110);
    expect(shortMetadata.description?.length).toBeLessThanOrEqual(160);
    expect(longMetadata.description?.endsWith("cultivar...")).toBe(true);
    expect(blankMetadata.description?.length).toBeGreaterThanOrEqual(110);
    expect(blankMetadata.description?.length).toBeLessThanOrEqual(160);
  });

  it("builds useful cultivar descriptions within the search snippet limit", () => {
    const ahsListing = {
      bloomSeason: "Midseason",
      bloomSize: "4 in",
      foliageType: "Semi-Evergreen",
      hybridizer: "Cline",
      name: "Coffee Frenzy",
      ploidy: "Diploid",
      scapeHeight: "42 in",
      year: "2014",
    };
    const description = buildCultivarMetaDescription({
      ahsListing,
      gardensCount: 2,
      hybridizer: "Cline",
      name: "Coffee Frenzy",
      offersCount: 4,
      year: "2014",
    });

    expect(description).toContain("Coffee Frenzy (Cline, 2014)");
    expect(description).toContain("height 42 in");
    expect(description).toContain("4 public offers from 2 grower catalogs");
    expect(description.length).toBeGreaterThanOrEqual(110);
    expect(description.length).toBeLessThanOrEqual(155);

    const generatedNoOfferDescription = buildCultivarMetaDescription({
      ahsListing,
      gardensCount: 0,
      hybridizer: "Cline",
      name: "Coffee Frenzy",
      offersCount: 0,
      year: "2014",
    });
    expect(generatedNoOfferDescription).toContain(
      "No current public grower offers are listed.",
    );
    expect(generatedNoOfferDescription).not.toContain("availability");

    const fallbackDescription = buildCultivarMetaDescription({
      ahsListing: null,
      gardensCount: 0,
      hybridizer: null,
      name: "Unknown Cultivar",
      offersCount: 0,
      year: null,
    });
    expect(fallbackDescription).toContain(
      "No current public grower offers are listed.",
    );
    expect(fallbackDescription).not.toContain("availability");
    expect(fallbackDescription.length).toBeGreaterThanOrEqual(110);
    expect(fallbackDescription.length).toBeLessThanOrEqual(155);
  });

  it("builds distinct list and for-sale previews", () => {
    const listMetadata = generateCollectionMetadata(
      profile,
      { lists: "list-1", mode: "advanced" },
      "https://daylilycatalog.com",
    );
    const forSaleMetadata = generateCollectionMetadata(
      profile,
      { price: "true", mode: "advanced" },
      "https://daylilycatalog.com",
    );

    expect(listMetadata?.title).toBe("Late Bloomers | Mountain View Daylilies");
    expect(getOpenGraphImageUrl(listMetadata!)).toBe(
      "https://daylilycatalog.com/api/og/list/list-1?v=2",
    );
    expect(getOpenGraphImageUrl(forSaleMetadata!)).toBe(
      "https://daylilycatalog.com/api/og/for-sale/seller-1?v=2",
    );
    expect(listMetadata?.robots).toBe("noindex, nofollow");
  });

  it("preserves the same collection preview on live buyer links", () => {
    const origin = "https://daylilycatalog.com";
    for (const filter of [{ price: "true" }, { lists: "list-1" }]) {
      const expected = generateCollectionMetadata(profile, filter, origin);
      expect(expected).not.toBeNull();
      expect(
        generateCollectionMetadata(profile, { ...filter, live: "1" }, origin),
      ).toEqual(expected);
      expect(
        generateCollectionMetadata(
          profile,
          { ...filter, live: ["1", "0"] },
          origin,
        ),
      ).toBeNull();
    }
  });

  it("does not label combined filters as a broader collection", () => {
    expect(
      generateCollectionMetadata(
        profile,
        { lists: "list-1", price: "true" },
        "https://daylilycatalog.com",
      ),
    ).toBeNull();
  });

  it("lets listing pages supply their generated preview image", () => {
    const metadata = buildPublicPageMetadata({
      canonicalPath: "/mountain-view/ruby-throat",
      description: "A saturated red daylily with a vivid green throat.",
      imageAlt: "Ruby Throat daylily listing",
      imageUrl: "https://media.daylilycatalog.com/ruby-throat.webp",
      pageUrl: "https://daylilycatalog.com/mountain-view/ruby-throat",
      socialImageUrl: "https://daylilycatalog.com/api/og/listing/listing-1?v=2",
      title: "Ruby Throat",
    });

    expect(getOpenGraphImageUrl(metadata)).toBe(
      "https://daylilycatalog.com/api/og/listing/listing-1?v=2",
    );
  });
});
