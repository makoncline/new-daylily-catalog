"use client";

import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { TABLE_CONFIG } from "@/config/constants";
import { useDataTable } from "@/hooks/use-data-table";
import {
  type CatalogSearchListingRow,
  createPublicCatalogSearchColumns,
} from "./public-catalog-search-columns";
import {
  buildPublicCatalogSearchColumnNames,
  buildPublicCatalogSearchFacetOptions,
  buildPublicCatalogSearchListOptions,
} from "./public-catalog-search-registry";
import type {
  PublicCatalogListing,
  PublicCatalogLists,
  PublicCatalogSearchMode,
} from "./public-catalog-search-types";

const columnNames = buildPublicCatalogSearchColumnNames();

function scrollToResultsSummary() {
  document
    .getElementById("public-search-results-summary")
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function useCatalogSearch<TListing extends CatalogSearchListingRow>({
  listings,
  lists,
  getRowId,
  storageKey,
  syncUrl,
}: {
  listings: TListing[];
  lists?: CatalogSearchListingRow["lists"];
  getRowId: (listing: TListing) => string;
  storageKey: string;
  syncUrl: boolean;
}) {
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const columns = useMemo(
    () => createPublicCatalogSearchColumns<TListing>(),
    [],
  );
  const table = useDataTable({
    data: listings,
    columns,
    columnNames,
    storageKey,
    syncUrl,
    initialStateOverrides: {
      pagination: {
        pageIndex: TABLE_CONFIG.PAGINATION.DEFAULT_PAGE_INDEX,
        pageSize: TABLE_CONFIG.PAGINATION.DEFAULT_PAGE_SIZE,
      },
    },
    config: { getRowId, autoResetPageIndex: !syncUrl },
  });
  const listOptions = useMemo(
    () => buildPublicCatalogSearchListOptions(lists, listings),
    [lists, listings],
  );
  const facetOptions = useMemo(
    () => buildPublicCatalogSearchFacetOptions(listings),
    [listings],
  );

  return {
    table,
    listOptions,
    facetOptions,
    panelCollapsed,
    setPanelCollapsed,
    scrollToResultsSummary,
  };
}

export function usePublicCatalogSearch(
  listings: PublicCatalogListing[],
  lists: PublicCatalogLists,
) {
  const search = useCatalogSearch({
    listings,
    lists,
    getRowId: (listing) => listing.id,
    storageKey: "public-catalog-listings-table",
    syncUrl: true,
  });
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const mode: PublicCatalogSearchMode =
    searchParams.get("mode") === "advanced" ? "advanced" : "basic";

  function setMode(nextMode: PublicCatalogSearchMode) {
    const params = new URLSearchParams(searchParams.toString());
    if (nextMode === "advanced") {
      params.set("mode", "advanced");
    } else {
      params.delete("mode");
    }

    const query = params.toString();
    void router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }

  return { ...search, mode, setMode };
}
