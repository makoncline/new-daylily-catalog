import { describe, expect, it } from "vitest";
import { generateProfilePageJsonLd } from "@/app/(public)/[userSlugOrId]/_seo/json-ld";

type ProfileInput = Parameters<typeof generateProfilePageJsonLd>[0];
type ListingsInput = Parameters<typeof generateProfilePageJsonLd>[1];
type MetadataInput = Parameters<typeof generateProfilePageJsonLd>[2];

describe("profile page json-ld", () => {
  it("adds complete offers to nested Product nodes", async () => {
    const profile = {
      id: "user-1",
      title: "Rolling Oaks Daylilies",
      lists: [
        {
          id: "list-1",
          title: "For Sale",
          description: null,
        },
      ],
      listingCount: 1,
    } as unknown as ProfileInput;

    const listings = [
      {
        id: "listing-1",
        title: "Starman",
        price: 125,
        images: [{ url: "https://example.com/starman.jpg" }],
        lists: [{ id: "list-1" }],
      },
    ] as unknown as ListingsInput;

    const metadata = {
      title: "Rolling Oaks Daylilies | Daylily Catalog",
      description: "Catalog",
      imageUrl: "https://example.com/cover.jpg",
      pageUrl: "https://daylily-catalog.com/rolling-oaks",
    } as MetadataInput;

    const jsonLd = await generateProfilePageJsonLd(profile, listings, metadata);
    expect(jsonLd).toMatchObject({
      name: metadata.title,
      mainEntity: { name: profile.title },
    });
    const mainEntity = jsonLd.mainEntity as {
      makesOffer?: Array<{
        availability?: string;
        itemOffered?: {
          offers?: { price?: string };
        };
      }>;
      hasOfferCatalog?: Array<{
        collectionSize?: number;
        itemListElement?: Array<{
          item?: {
            offers?: { availability?: string };
          };
        }>;
      }>;
    };

    expect(mainEntity.makesOffer?.[0]?.itemOffered?.offers?.price).toBe(
      "125.00",
    );
    expect(mainEntity.makesOffer?.[0]?.availability).toBe(
      "https://schema.org/InStock",
    );
    expect(
      mainEntity.hasOfferCatalog?.[0]?.itemListElement?.[0]?.item?.offers
        ?.availability,
    ).toBe("https://schema.org/InStock");
    expect(mainEntity.hasOfferCatalog?.[0]?.collectionSize).toBeUndefined();
    expect(jsonLd.interactionStatistic).toBeUndefined();
  });

  it("omits makesOffer for listings without sellable product data", async () => {
    const profile = {
      id: "user-1",
      title: "Rolling Oaks Daylilies",
      lists: [],
    } as unknown as ProfileInput;

    const listings = [
      {
        id: "listing-no-price",
        title: "No Price Listing",
        price: null,
        images: [{ url: "https://example.com/no-price.jpg" }],
        lists: [],
      },
      {
        id: "listing-zero-price",
        title: "Zero Price Listing",
        price: 0,
        images: [{ url: "https://example.com/zero-price.jpg" }],
        lists: [],
      },
      {
        id: "listing-negative-price",
        title: "Negative Price Listing",
        price: -10,
        images: [{ url: "https://example.com/negative-price.jpg" }],
        lists: [],
      },
      {
        id: "listing-no-image",
        title: "No Image Listing",
        price: 90,
        images: [],
        lists: [],
      },
    ] as unknown as ListingsInput;

    const metadata = {
      title: "Rolling Oaks Daylilies",
      description: "Catalog",
      imageUrl: "https://example.com/cover.jpg",
      pageUrl: "https://daylily-catalog.com/rolling-oaks",
    } as MetadataInput;

    const jsonLd = await generateProfilePageJsonLd(profile, listings, metadata);
    const mainEntity = jsonLd.mainEntity as {
      makesOffer?: unknown[];
    };

    expect(mainEntity.makesOffer).toBeUndefined();
  });
});
