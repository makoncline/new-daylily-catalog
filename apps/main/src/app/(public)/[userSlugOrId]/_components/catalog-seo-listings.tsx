import { getPublicCatalogSearchPath } from "@/lib/public-catalog-url-state";
import Link from "next/link";
import { type RouterOutputs } from "@/trpc/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { H2, Muted, P } from "@/components/typography";
import { getPublicGardenName } from "@/lib/profile-content";
import { CatalogSeoListingsGrid } from "./catalog-seo-listings-grid";
import { CatalogSeoPagination } from "./catalog-seo-pagination";

type Listing = RouterOutputs["public"]["getListings"][number];
type Profile = RouterOutputs["public"]["getProfile"];
type ProfileLists = NonNullable<Profile>["lists"];

interface CatalogSeoListingsProps {
  live?: boolean;
  canonicalUserSlug: string;
  gardenTitle: string | null;
  listings: Listing[];
  profileLists: ProfileLists;
  page: number;
  totalPages: number;
  totalCount: number;
  forSaleCount: number;
}

export function CatalogSeoListings({
  live = false,
  canonicalUserSlug,
  gardenTitle,
  listings,
  profileLists,
  page,
  totalPages,
  totalCount,
  forSaleCount,
}: CatalogSeoListingsProps) {
  const showListSummaries =
    page === 1 && (profileLists.length > 0 || forSaleCount > 0);
  const searchHref = getPublicCatalogSearchPath(
    canonicalUserSlug,
    live,
    page > 1 ? { page: String(page) } : undefined,
  );
  return (
    <div className="space-y-8">
      {showListSummaries && (
        <div id="lists" className="space-y-4">
          <H2 className="text-2xl">Lists</H2>

          <div className="grid gap-4 sm:grid-cols-2">
            {forSaleCount > 0 && (
              <Link
                href={getPublicCatalogSearchPath(canonicalUserSlug, live, {
                  price: "true",
                })}
                prefetch={false}
              >
                <Card className="group h-full transition-all hover:shadow-md">
                  <CardHeader className="flex flex-row items-center justify-between gap-y-0 pb-4">
                    <CardTitle className="group-hover:text-primary text-lg font-semibold">
                      For Sale
                    </CardTitle>
                    <Badge variant="secondary" className="h-7">
                      {forSaleCount} listings
                    </Badge>
                  </CardHeader>
                  <CardContent>
                    <P className="text-muted-foreground line-clamp-2 leading-relaxed">
                      Browse only listings currently marked for sale.
                    </P>
                  </CardContent>
                </Card>
              </Link>
            )}

            {profileLists.map((list) => (
              <Link
                key={list.id}
                href={getPublicCatalogSearchPath(canonicalUserSlug, live, {
                  lists: list.id,
                })}
                prefetch={false}
              >
                <Card className="group h-full transition-all hover:shadow-md">
                  <CardHeader className="flex flex-row items-center justify-between gap-y-0 pb-4">
                    <CardTitle className="group-hover:text-primary text-lg font-semibold">
                      {list.title}
                    </CardTitle>
                    <Badge variant="secondary" className="h-7">
                      {list.listingCount} listings
                    </Badge>
                  </CardHeader>
                  {list.description && (
                    <CardContent>
                      <P className="text-muted-foreground line-clamp-2 leading-relaxed">
                        {list.description}
                      </P>
                    </CardContent>
                  )}
                </Card>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div id="listings" className="space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <div className="flex items-baseline gap-2">
              <H2 className="text-2xl">Listings</H2>
              <Muted>{totalCount.toLocaleString()} total</Muted>
            </div>
            <a
              href="#profile"
              className="text-primary font-semibold wrap-anywhere underline underline-offset-4"
            >
              {getPublicGardenName(gardenTitle)}
            </a>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <Button asChild size="sm" variant="outline">
                <Link href={searchHref} prefetch={false}>
                  Search and filter listings
                </Link>
              </Button>
            </div>

            <div className="flex justify-start sm:justify-end">
              <CatalogSeoPagination
                canonicalUserSlug={canonicalUserSlug}
                page={page}
                totalPages={totalPages}
                prevTestId="legacy-top-page-prev"
                indicatorTestId="legacy-top-page-indicator"
                nextTestId="legacy-top-page-next"
                goToPageTestId="legacy-top-page-go-to"
              />
            </div>
          </div>
        </div>

        {listings.length > 0 ? (
          <CatalogSeoListingsGrid
            canonicalUserSlug={canonicalUserSlug}
            listings={listings}
          />
        ) : (
          <div className="rounded-lg border border-dashed p-8 text-center">
            <Muted>No listings available.</Muted>
          </div>
        )}

        <div className="flex justify-start">
          <CatalogSeoPagination
            canonicalUserSlug={canonicalUserSlug}
            page={page}
            totalPages={totalPages}
            prevTestId="legacy-page-prev"
            indicatorTestId="legacy-page-indicator"
            nextTestId="legacy-page-next"
            goToPageTestId="legacy-page-go-to"
          />
        </div>
      </div>
    </div>
  );
}
