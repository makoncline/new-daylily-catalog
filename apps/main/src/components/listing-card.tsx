"use client";

import { type ReactNode, type Ref } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ListChecks, Link2 } from "lucide-react";
import { type RouterOutputs } from "@/trpc/react";
import {
  formatHybridizerAndYear,
  getListingCardDescription,
} from "@/lib/utils";
import { toCultivarRouteSegment } from "@/lib/utils/cultivar-utils";
import { ImagePopover } from "@/components/image-popover";
import { AddToCartButton } from "@/components/add-to-cart-button";
import { useDisplayAhsListing } from "@/hooks/use-display-ahs-listing";
import { CatalogListingCard } from "@/components/catalog-listing-card";
import type { ListingViewProps } from "@/components/listing-display";
import Link from "next/link";

type ListingCardProps = {
  listing: RouterOutputs["public"]["getListings"][number];
  className?: string;
  priority?: boolean;
  children: ReactNode;
};

export function ListingCard({ listing, ...props }: ListingCardProps) {
  return (
    <ListingCardView
      {...props}
      listing={listing}
      displayAhsListing={useDisplayAhsListing(listing)}
      cartAction={<AddToCartButton listing={listing} />}
    />
  );
}

export function ListingCardView({
  listing,
  displayAhsListing,
  cartAction,
  footer,
  priceRef,
  className,
  priority = false,
  children,
}: ListingViewProps &
  Omit<ListingCardProps, "listing"> & {
    cartAction?: ReactNode;
    footer?: ReactNode;
    priceRef?: Ref<HTMLDivElement>;
  }) {
  const cultivarRouteSegment = toCultivarRouteSegment(
    listing.cultivarReference?.normalizedName,
  );
  const firstImage = listing.images[0];
  const hasMultipleImages = listing.images.length > 1;
  const showCart = listing.price !== null && cartAction;
  const metadata = formatHybridizerAndYear(displayAhsListing);
  const description = getListingCardDescription(
    listing.description,
    displayAhsListing,
  );

  return (
    <CatalogListingCard.Root className={className}>
      {children}

      <CatalogListingCard.Media
        image={firstImage ?? null}
        alt={listing.title}
        priority={priority}
      >
        <CatalogListingCard.Price price={listing.price} ref={priceRef} />

        {/* Images Preview */}
        {hasMultipleImages && (
          <div className="absolute bottom-2 left-2 z-20">
            <ImagePopover
              images={listing.images}
              size="sm"
              className="hover:bg-secondary"
            />
          </div>
        )}

        {/* AHS Link Badge */}
        {displayAhsListing && (
          <div className="absolute right-2 bottom-2 z-20">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  {cultivarRouteSegment ? (
                    <Link
                      href={`/cultivar/${cultivarRouteSegment}`}
                      prefetch={false}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Badge variant="secondary" className="hover:bg-secondary">
                        <Link2 className="size-3" />
                        <span className="sr-only">
                          View linked cultivar page
                        </span>
                      </Badge>
                    </Link>
                  ) : (
                    <Badge variant="secondary" className="hover:bg-secondary">
                      <Link2 className="size-3" />
                    </Badge>
                  )}
                </TooltipTrigger>
                <TooltipContent side="top" align="end" className="p-2">
                  <div className="flex flex-col gap-1">
                    <span className="text-muted-foreground text-xs">
                      linked to
                    </span>
                    <span className="font-medium">
                      {displayAhsListing.name}
                    </span>
                  </div>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        )}
      </CatalogListingCard.Media>

      <CatalogListingCard.Content>
        <CatalogListingCard.Title title={listing.title} />
        {metadata && <CatalogListingCard.Meta text={metadata} />}
        {description && <CatalogListingCard.Description text={description} />}
      </CatalogListingCard.Content>

      {listing.lists.length > 0 || showCart || footer ? (
        <CatalogListingCard.Footer className="flex-wrap justify-start gap-3">
          {showCart && <div className="relative z-20">{cartAction}</div>}
          {footer}

          {listing.lists.length > 0 ? (
            <div className="relative z-20 flex items-center gap-2">
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger>
                    <Badge
                      variant="secondary"
                      className="flex cursor-pointer items-center gap-1 text-xs"
                    >
                      <ListChecks className="size-3" />
                      <span>
                        {listing.lists.length}{" "}
                        {listing.lists.length === 1 ? "list" : "lists"}
                      </span>
                    </Badge>
                  </TooltipTrigger>
                  <TooltipContent side="top" align="start" className="p-0">
                    <div className="flex max-w-[300px] flex-col gap-2 p-2">
                      {listing.lists.map((list) => (
                        <div
                          key={list.id}
                          className="flex items-center justify-between gap-4"
                        >
                          <span className="font-medium">{list.title}</span>
                        </div>
                      ))}
                    </div>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          ) : null}
        </CatalogListingCard.Footer>
      ) : null}
    </CatalogListingCard.Root>
  );
}

export const ListingCardAction = CatalogListingCard.Action;
