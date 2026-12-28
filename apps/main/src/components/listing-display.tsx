"use client";

import type { ReactNode } from "react";
import { ImageGallery } from "@/components/image-gallery";
import type { OptimizedImageSource } from "@/components/optimized-image";
import { AhsListingDisplay } from "@/components/ahs-listing-display";
import type { AhsDisplayListing } from "@/lib/utils/ahs-display";
import { formatAhsListingSummary, formatPrice } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { H1, H2, Muted, P } from "@/components/typography";
import { ImagePlaceholder } from "./image-placeholder";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { type RouterOutputs } from "@/trpc/react";
import { AddToCartButton } from "@/components/add-to-cart-button";
import { useDisplayAhsListing } from "@/hooks/use-display-ahs-listing";
import { toCultivarRouteSegment } from "@/lib/utils/cultivar-utils";
import { CopyListingLinkButton } from "@/components/copy-listing-link-button";
import { getPublicListingPath } from "@/lib/public-catalog-url-state";
import { useLiveCatalog } from "@/hooks/use-live-catalog";

type Listing = RouterOutputs["public"]["getListings"][number];

export interface ListingViewProps {
  listing: Pick<Listing, "title" | "price" | "description" | "lists"> & {
    images: OptimizedImageSource[];
    cultivarReference: { normalizedName: string | null } | null;
    cultivarReferenceImage: OptimizedImageSource | null;
  };
  displayAhsListing: AhsDisplayListing | null;
}

export interface ListingDisplayProps {
  listing: Listing;
  variant?: "page" | "dialog";
}

export function ListingDisplay({
  listing,
  variant = "dialog",
}: ListingDisplayProps) {
  const listingHref = getPublicListingPath({
    listingId: listing.id,
    listingSlug: listing.slug,
    sellerSlug: listing.userSlug,
    live: useLiveCatalog(),
  });

  return (
    <ListingDetails
      listing={listing}
      displayAhsListing={useDisplayAhsListing(listing)}
      variant={variant}
      cartAction={<AddToCartButton listing={listing} />}
      links={
        <div className="flex shrink-0 items-center gap-1">
          {variant !== "page" && (
            <Link
              href={listingHref}
              target="_blank"
              rel="noopener noreferrer"
              title="Open listing page"
            >
              <ExternalLink className="text-muted-foreground hover:text-foreground size-5 transition-colors" />
              <span className="sr-only">Open listing page</span>
            </Link>
          )}
          <CopyListingLinkButton
            listingId={listing.id}
            listingUrl={listingHref}
            sellerId={listing.userId}
            pageType={variant === "page" ? "public_listing" : "catalog_modal"}
            className="size-7"
          />
        </div>
      }
    />
  );
}

export function ListingDetails({
  listing,
  displayAhsListing,
  variant = "dialog",
  cartAction,
  links,
}: ListingViewProps & {
  variant?: ListingDisplayProps["variant"];
  cartAction: ReactNode;
  links?: ReactNode;
}) {
  const cultivarRouteSegment = toCultivarRouteSegment(
    listing.cultivarReference?.normalizedName,
  );
  const cultivarHref = cultivarRouteSegment
    ? `/cultivar/${cultivarRouteSegment}`
    : null;
  const HeadingComponent = variant === "page" ? H1 : H2;
  const trimmedDescription = listing.description?.trim();
  const buyerDescription =
    trimmedDescription && trimmedDescription.length > 0
      ? trimmedDescription
      : formatAhsListingSummary(displayAhsListing);

  return (
    <div className="space-y-8">
      {listing.images.length > 0 ? (
        <ImageGallery
          images={listing.images}
          className="max-w-full"
          listingTitle={listing.title}
          listingName={displayAhsListing?.name ?? undefined}
        />
      ) : (
        <ImagePlaceholder />
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <HeadingComponent>{listing.title}</HeadingComponent>
          {links}
        </div>
        {/* Price and Add to Cart */}
        {listing.price !== null && (
          <div className="flex flex-wrap items-center gap-4">
            <P className="text-primary text-lg font-medium">
              {formatPrice(listing.price)}
            </P>
            {cartAction}
          </div>
        )}
        {/* Lists/Badges */}
        {listing.lists.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {listing.lists.map((list) => (
              <Badge key={list.id} variant="secondary">
                {list.title}
              </Badge>
            ))}
          </div>
        )}
      </div>

      {buyerDescription && (
        <P className="text-muted-foreground">{buyerDescription}</P>
      )}

      {displayAhsListing && (
        <>
          <Separator />
          <Muted>Daylily Database Data</Muted>
          <AhsListingDisplay
            ahsListing={displayAhsListing}
            cultivarHref={cultivarHref}
            cultivarReferenceImage={listing.cultivarReferenceImage}
          />
        </>
      )}
    </div>
  );
}

export function ListingDisplaySkeleton() {
  return (
    <div className="space-y-8">
      <Skeleton className="aspect-3/2 w-full rounded-lg" />
      <div className="space-y-4">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-20 w-full" />
      </div>
    </div>
  );
}
