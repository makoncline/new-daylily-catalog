"use client";

import { type ReactNode, useEffect, useMemo, useState } from "react";
import { CatalogContact } from "@/components/catalog-contact";
import { CatalogSearchHeading } from "@/components/catalog-search-heading";
import { trackPlaygroundStage } from "@/app/catalog-importer/preview/events";
import { CartItems } from "@/components/cart-items";
import { CatalogSearchResults } from "@/components/public-catalog-search/public-catalog-search-content";
import { CatalogSearchGrid } from "@/components/public-catalog-search/public-catalog-search-table";
import type { PublicCatalogSearchMode } from "@/components/public-catalog-search/public-catalog-search-types";
import { useCatalogSearch } from "@/components/public-catalog-search/use-catalog-search";
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCartDescription } from "@/lib/utils";
import { sortTitlesLettersBeforeNumbers } from "@/lib/utils/sort-utils";
import type { TempPreviewRow } from "../_lib/temp-list";
import {
  PlaygroundListingCard,
  PlaygroundListingDialog,
} from "./playground-listing";

export function PlaygroundBuyerPreview({
  rows,
  duplicates,
  guest,
  trackPrepared,
  toolbar,
  scopeAction,
  share,
  error,
}: {
  rows: TempPreviewRow[];
  duplicates: number;
  guest: boolean;
  trackPrepared?: (
    stage: "playground_buyer_preview" | "playground_request_viewed",
  ) => void;
  toolbar: ReactNode;
  scopeAction?: ReactNode;
  share: ReactNode;
  error: string | null;
}) {
  const [mode, setMode] = useState<PublicCatalogSearchMode>("basic");
  const [viewing, setViewing] = useState<string | null>(null);
  const [quantities, setQuantities] = useState(new Map<string, number>());
  const [review, setReview] = useState(false);
  const listings = useMemo(
    () => sortTitlesLettersBeforeNumbers([...rows]),
    [rows],
  );
  const search = useCatalogSearch({
    listings,
    getRowId: (row) => row.listing.id,
    storageKey: "playground-buyer",
    syncUrl: false,
  });
  const byId = useMemo(
    () => new Map(rows.map((row) => [row.listing.id, row])),
    [rows],
  );
  const active = viewing ? byId.get(viewing) : null;
  if (viewing && !active) setViewing(null);
  const items = [...quantities].flatMap(([id, quantity]) => {
    const listing = byId.get(id)?.listing;
    return listing && listing.price !== null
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
  if (items.length !== quantities.size) {
    setQuantities(new Map(items.map((item) => [item.id, item.quantity])));
    if (!items.length) setReview(false);
  }
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  useEffect(() => {
    if (guest) trackPlaygroundStage("playground_buyer_preview");
    trackPrepared?.("playground_buyer_preview");
  }, [guest, trackPrepared]);

  function change(id: string, quantity: number) {
    const next = new Map(quantities);
    if (quantity > 0) next.set(id, quantity);
    else next.delete(id);
    setQuantities(next);
    if (!next.size) setReview(false);
  }

  function cartFor({ listing }: TempPreviewRow) {
    const quantity = quantities.get(listing.id) ?? 0;
    return {
      quantity,
      onAdd: () => change(listing.id, quantity + 1),
    };
  }

  return (
    <section aria-label="Buyer preview" className="space-y-4 pb-16">
      {toolbar}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {duplicates > 0 && (
        <p className="text-muted-foreground text-sm">
          {duplicates.toLocaleString()}{" "}
          {duplicates === 1 ? "duplicate needs" : "duplicates need"} review
          before publishing.
        </p>
      )}
      <CatalogSearchHeading title="Your catalog" action={scopeAction}>
        <CatalogContact
          showTopButton
          itemCount={count}
          cartLabel={count ? `View request (${count})` : undefined}
          open={review}
          onOpenChange={(open) => {
            if (open && count > 0) {
              if (guest) trackPlaygroundStage("playground_request_viewed");
              trackPrepared?.("playground_request_viewed");
            }
            setReview(open);
          }}
        >
          <DialogContent className="h-auto max-h-[92dvh] w-[calc(100%-1.5rem)] rounded-xl max-sm:p-4">
            <DialogHeader className="pr-6 text-left">
              <DialogTitle>
                {count ? "Buyer request" : "Contact seller"}
              </DialogTitle>
              <DialogDescription>
                {count
                  ? "Buyers can email you this list."
                  : "Buyers can email you about availability, shipping or pickup."}{" "}
                Nothing is sent in this preview.
              </DialogDescription>
            </DialogHeader>
            <CartItems
              items={items}
              onQuantityChange={change}
              onRemove={(id) => change(id, 0)}
            />
            {share}
          </DialogContent>
        </CatalogContact>
      </CatalogSearchHeading>
      <CatalogSearchResults
        {...search}
        mode={mode}
        setMode={setMode}
        isLoading={false}
        totalListingsCount={rows.length}
      >
        {(desktopColumns) => (
          <CatalogSearchGrid
            table={search.table}
            desktopColumns={desktopColumns}
          >
            {(row, priority) => (
              <PlaygroundListingCard
                row={row}
                priority={priority}
                cart={cartFor(row)}
                onOpen={() => setViewing(row.listing.id)}
              />
            )}
          </CatalogSearchGrid>
        )}
      </CatalogSearchResults>
      {active && (
        <PlaygroundListingDialog
          row={active}
          cart={cartFor(active)}
          onClose={() => setViewing(null)}
        />
      )}
    </section>
  );
}
