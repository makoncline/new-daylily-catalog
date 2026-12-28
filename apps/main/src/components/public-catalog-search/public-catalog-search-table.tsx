"use client";

import type { ReactNode } from "react";
import { type Table } from "@tanstack/react-table";
import { CatalogListingGrid } from "@/components/catalog-listing-grid";
import { ListingCard, ListingCardAction } from "@/components/listing-card";
import { useListingDialogQueryState } from "@/hooks/use-listing-dialog-query-state";
import { type PublicCatalogListing } from "./public-catalog-search-types";

interface PublicCatalogSearchTableProps {
  table: Table<PublicCatalogListing>;
  desktopColumns: 2 | 3;
}

export function PublicCatalogSearchTable({
  table,
  desktopColumns,
}: PublicCatalogSearchTableProps) {
  const { openListing } = useListingDialogQueryState();
  return (
    <CatalogSearchGrid table={table} desktopColumns={desktopColumns}>
      {(listing, priority) => (
        <ListingCard listing={listing} priority={priority}>
          <ListingCardAction
            onClick={() => openListing(listing.id)}
            aria-label={`View ${listing.title}`}
          />
        </ListingCard>
      )}
    </CatalogSearchGrid>
  );
}

export function CatalogSearchGrid<TData>({
  table,
  desktopColumns,
  children,
}: {
  table: Table<TData>;
  desktopColumns: 2 | 3;
  children: (listing: TData, priority: boolean) => ReactNode;
}) {
  const rows = table.getRowModel().rows;

  return (
    <CatalogListingGrid desktopColumns={desktopColumns}>
      {rows.map((row, index) => (
        <div key={row.id} className="min-w-0">
          {children(row.original, index < desktopColumns)}
        </div>
      ))}
    </CatalogListingGrid>
  );
}
