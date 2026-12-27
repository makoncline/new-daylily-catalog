"use client";

import { useEffect, useRef, useState } from "react";
import { trackPlaygroundStage } from "@/app/catalog-importer/preview/events";
import { ArrowLeft, Check, ShoppingCart } from "lucide-react";
import { Input } from "@/components/ui/input";
import { normalizeSearchText } from "@/lib/search-normalization";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { CatalogListingCard } from "@/components/catalog-listing-card";
import { CartItems } from "@/components/cart-items";
import { getCultivarImage } from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";
import { formatCartDescription } from "@/lib/utils";
import { PlaygroundProPrice } from "./playground-pro-price";
import type { TempPreviewRow } from "../_lib/temp-list";

const pageSize = 6;

type PreviewProps = {
  rows: TempPreviewRow[];
  duplicates: number;
  priced: number;
  guest: boolean;
  onPublish: () => void;
};

export function PlaygroundBuyerPreview(props: PreviewProps) {
  const dialog = useRef<HTMLDivElement>(null);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="text-primary font-medium underline underline-offset-4"
        >
          Preview as buyer
        </button>
      </DialogTrigger>
      <DialogContent
        ref={dialog}
        className="flex max-h-dvh max-w-3xl flex-col overflow-hidden"
        onOpenAutoFocus={(event) => {
          if (props.rows.length <= pageSize || !dialog.current) return;
          event.preventDefault();
          dialog.current.focus();
        }}
      >
        <BuyerRequest {...props} />
      </DialogContent>
    </Dialog>
  );
}

function BuyerRequest({
  rows,
  duplicates,
  priced,
  onPublish,
  guest,
}: PreviewProps) {
  const [quantities, setQuantities] = useState(new Map<string, number>());
  const [review, setReview] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [search, setSearch] = useState("");
  const searchable = rows.length > pageSize;
  const term = searchable ? normalizeSearchText(search) : "";
  const flowers = term
    ? rows.filter(({ listing }) =>
        normalizeSearchText(listing.name).includes(term),
      )
    : rows;
  const items = rows.flatMap(({ listing }) => {
    const quantity = quantities.get(listing.id);
    return quantity && listing.price !== null
      ? [
          {
            id: listing.id,
            title: listing.name,
            price: listing.price,
            publicDescription: formatCartDescription(listing.description),
            quantity,
          },
        ]
      : [];
  });
  const reviewing = review && items.length > 0;

  useEffect(() => {
    if (guest)
      trackPlaygroundStage(
        reviewing ? "playground_request_viewed" : "playground_buyer_preview",
      );
  }, [guest, reviewing]);

  function filterByName(value: string) {
    setSearch(value);
    setLimit(pageSize);
  }

  function change(id: string, quantity: number) {
    const next = new Map(quantities);
    if (quantity > 0) next.set(id, quantity);
    else next.delete(id);
    setQuantities(next);
    if (!next.size) setReview(false);
  }

  return (
    <>
      <div className="space-y-1 pr-6">
        <DialogTitle>Buyer preview</DialogTitle>
        <DialogDescription>
          {reviewing
            ? "Buyers email you this list. Nothing is sent in preview."
            : !priced
              ? "Add a price in Playground to try the cart."
              : priced < rows.length
                ? "Pick priced flowers to try a request. Nothing is sent."
                : "Pick daylilies to try a request. Nothing is sent."}
        </DialogDescription>
      </div>
      {!reviewing && searchable && (
        <Input
          type="search"
          autoComplete="off"
          className="h-10 shrink-0"
          aria-label="Search flowers"
          placeholder="Search flowers"
          value={search}
          onChange={(event) => filterByName(event.target.value)}
        />
      )}
      <div
        className="min-h-0 overflow-y-auto overscroll-contain"
        key={reviewing ? "request" : `flowers-${term}`}
      >
        {reviewing ? (
          <CartItems
            items={items}
            onQuantityChange={change}
            onRemove={(id) => change(id, 0)}
          />
        ) : (
          <>
            {duplicates > 0 && (
              <p className="text-muted-foreground mb-3 text-sm">
                {duplicates.toLocaleString()}{" "}
                {duplicates === 1 ? "listing needs" : "listings need"} review
                before import.
              </p>
            )}
            {flowers.length === 0 && (
              <div className="space-y-2 py-4 text-center">
                <p role="status">No flowers found.</p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => filterByName("")}
                >
                  Clear search
                </Button>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {flowers.slice(0, limit).map(({ listing, match }) => {
                const added = quantities.has(listing.id);
                return (
                  <CatalogListingCard.Root
                    className="cursor-auto"
                    key={listing.id}
                  >
                    <CatalogListingCard.Media
                      image={getCultivarImage(match)}
                      alt={listing.name}
                    >
                      <CatalogListingCard.Price price={listing.price} />
                    </CatalogListingCard.Media>
                    <CatalogListingCard.Content>
                      <CatalogListingCard.Title title={listing.name} />
                      {(match?.hybridizer ?? match?.year) ? (
                        <CatalogListingCard.Meta
                          text={`${match.hybridizer ?? "Unknown"}, ${match.year ?? "Year Unknown"}`}
                        />
                      ) : null}
                      <CatalogListingCard.Description
                        text={listing.description}
                      />
                    </CatalogListingCard.Content>
                    {listing.price !== null && (
                      <CatalogListingCard.Footer className="justify-start">
                        <Button
                          variant="secondary"
                          type="button"
                          data-sentry-element="PreviewCartToggle"
                          aria-pressed={added}
                          aria-label={
                            added
                              ? `Remove ${listing.name} from cart`
                              : `Add ${listing.name} to cart`
                          }
                          onClick={() => change(listing.id, added ? 0 : 1)}
                        >
                          {added ? <Check /> : <ShoppingCart />}
                          {added ? "Added" : "Add to cart"}
                        </Button>
                      </CatalogListingCard.Footer>
                    )}
                  </CatalogListingCard.Root>
                );
              })}
            </div>
            {flowers.length > limit && (
              <Button
                type="button"
                variant="outline"
                className="mt-4 w-full"
                onClick={() => setLimit(limit + pageSize)}
              >
                Show more flowers
              </Button>
            )}
          </>
        )}
      </div>
      {!priced && (
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Back to catalog
          </Button>
        </DialogClose>
      )}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {reviewing ? (
            <>
              <Button
                type="button"
                variant="link"
                onClick={() => setReview(false)}
              >
                <ArrowLeft />
                Back to flowers
              </Button>
              <div className="flex w-full flex-col gap-2 text-center sm:w-auto">
                <PlaygroundProPrice />
                <DialogClose asChild>
                  <Button type="button" onClick={onPublish}>
                    Publish with Pro
                  </Button>
                </DialogClose>
              </div>
            </>
          ) : (
            <Button
              type="button"
              className="w-full"
              onClick={() => setReview(true)}
            >
              <ShoppingCart />
              View request ({items.length})
            </Button>
          )}
        </div>
      )}
    </>
  );
}
