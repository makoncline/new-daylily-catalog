"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { type ReactNode, Suspense } from "react";
import { NoResults } from "@/app/(public)/[userSlugOrId]/_components/no-results";
import { DataTablePagination } from "@/components/data-table/data-table-pagination";
import { H2, Muted } from "@/components/typography";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { usePublicCatalogSearch } from "./use-catalog-search";
import { PublicCatalogSearchAdvancedPanel } from "./public-catalog-search-advanced-panel";
import type { PublicCatalogSearchComposerContext } from "./public-catalog-search-composable";
import { PublicCatalogSearchTable } from "./public-catalog-search-table";
import {
  type PublicCatalogListing,
  type PublicCatalogSearchContentProps,
  type PublicCatalogSearchMode,
} from "./public-catalog-search-types";
import { type PublicCatalogSearchControllerState } from "./public-catalog-search-controller";

interface CatalogSearchResultsProps<TData>
  extends PublicCatalogSearchComposerContext<TData> {
  children: (desktopColumns: 2 | 3) => ReactNode;
  mode: PublicCatalogSearchMode;
  panelCollapsed: boolean;
  setPanelCollapsed: (collapsed: boolean) => void;
  setMode: (mode: PublicCatalogSearchMode) => void;
  scrollToResultsSummary: () => void;
  isLoading: boolean;
  totalListingsCount: number;
  isRefreshingCatalogData?: boolean;
  onRefreshCatalogData?: () => void;
}

type PublicCatalogSearchContentWithControllerProps =
  PublicCatalogSearchContentProps & {
    controller?: PublicCatalogSearchControllerState;
  };

export function CatalogSearchResults<TData>({
  children,
  table,
  listOptions,
  facetOptions,
  mode,
  panelCollapsed,
  setPanelCollapsed,
  setMode,
  scrollToResultsSummary,
  isLoading,
  totalListingsCount,
  isRefreshingCatalogData = false,
  onRefreshCatalogData,
}: CatalogSearchResultsProps<TData>) {
  const hasFilters =
    table.getState().globalFilter !== "" ||
    table.getState().columnFilters.length > 0;

  return (
    <div className="space-y-8">
      <div id="listings" className="space-y-4">
        <div id="data-table" className="flex items-center justify-between">
          <div
            id="public-search-results-summary"
            className="flex items-baseline gap-2"
          >
            <H2 className="text-2xl">Listings</H2>
            <Muted>{totalListingsCount.toLocaleString()} total</Muted>
          </div>

          <div className="flex items-center gap-3">
            {onRefreshCatalogData && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRefreshCatalogData}
                disabled={isRefreshingCatalogData}
                aria-label="Refresh catalog data"
                data-testid="catalog-search-refresh"
                data-state={isRefreshingCatalogData ? "refreshing" : "idle"}
              >
                <RefreshCw
                  className={cn(
                    "mr-2 size-4",
                    isRefreshingCatalogData && "animate-spin",
                  )}
                />
                Refresh data
              </Button>
            )}

            {isLoading && (
              <div className="text-muted-foreground flex items-center gap-2 text-sm">
                <Loader2 className="size-4 animate-spin" />
                <span>Loading more listings…</span>
              </div>
            )}
            {isRefreshingCatalogData && (
              <div className="text-muted-foreground text-sm">
                Refreshing cached results…
              </div>
            )}
          </div>
        </div>

        <div
          className={cn(
            "grid grid-cols-1 gap-4 lg:items-start",
            panelCollapsed
              ? "lg:grid-cols-[auto_minmax(0,1fr)]"
              : "lg:grid-cols-[320px_minmax(0,1fr)]",
          )}
        >
          <div className="lg:sticky lg:top-24">
            <PublicCatalogSearchAdvancedPanel
              table={table}
              listOptions={listOptions}
              facetOptions={facetOptions}
              mode={mode}
              onModeChange={setMode}
              collapsed={panelCollapsed}
              onCollapsedChange={setPanelCollapsed}
              onSearchSubmit={scrollToResultsSummary}
            />
          </div>

          <div className="space-y-4">
            {table.getRowModel().rows.length === 0 ? (
              <NoResults filtered={hasFilters} />
            ) : (
              <>
                {children(panelCollapsed ? 3 : 2)}
                <DataTablePagination table={table} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function PublicCatalogSearchContentView(
  props: Omit<CatalogSearchResultsProps<PublicCatalogListing>, "children">,
) {
  return (
    <CatalogSearchResults {...props}>
      {(desktopColumns) => (
        <PublicCatalogSearchTable
          table={props.table}
          desktopColumns={desktopColumns}
        />
      )}
    </CatalogSearchResults>
  );
}

function PublicCatalogSearchUncontrolledContent({
  lists,
  listings,
  ...props
}: PublicCatalogSearchContentProps) {
  const search = usePublicCatalogSearch(listings, lists);
  return <PublicCatalogSearchContentView {...search} {...props} />;
}

export function PublicCatalogSearchContent({
  controller,
  ...props
}: PublicCatalogSearchContentWithControllerProps) {
  if (controller) {
    return (
      <PublicCatalogSearchContentView
        {...controller}
        isLoading={props.isLoading}
        totalListingsCount={props.totalListingsCount}
        isRefreshingCatalogData={
          props.isRefreshingCatalogData ?? controller.isRefreshingCatalogData
        }
        onRefreshCatalogData={
          props.onRefreshCatalogData ?? controller.refreshCatalogData
        }
      />
    );
  }

  return (
    <Suspense fallback={null}>
      <PublicCatalogSearchUncontrolledContent {...props} />
    </Suspense>
  );
}
