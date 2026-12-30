"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import {
  Download,
  Ellipsis,
  LoaderCircle,
  RotateCcw,
  Printer,
  SlidersHorizontal,
  LayoutGrid,
  Table2,
} from "lucide-react";
import { toast } from "sonner";
import { PlaygroundListingCard } from "./playground-listing";
import { PlaygroundBuyerPreview } from "./playground-buyer-preview";
import { selectPlaygroundListingsForImport } from "../_lib/playground-import";
import { CatalogListingGrid } from "@/components/catalog-listing-grid";
import { PublicCatalogSearchAdvancedPanel } from "@/components/public-catalog-search/public-catalog-search-advanced-panel";
import {
  buildPublicCatalogSearchFacetOptions,
  buildPublicCatalogSearchListOptions,
} from "@/components/public-catalog-search/public-catalog-search-registry";
import type { PublicCatalogSearchMode } from "@/components/public-catalog-search/public-catalog-search-types";
import { ListingSelectionToolbar } from "@/components/listing-selection-toolbar";
import type { useListingSelection } from "@/hooks/use-listing-selection";
import { CatalogListSelect } from "./catalog-list-select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import styles from "../playground.module.css";
import { Toggle } from "@/components/ui/toggle";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useIsMobile } from "@/hooks/use-mobile";
import { useDataTable } from "@/hooks/use-data-table";
import {
  DataTable,
  DataTablePagination,
  DataTableViewOptions,
} from "@/components/data-table";
import { DataTableLayout } from "@/components/data-table/data-table-layout";
import {
  getTempListActions,
  getTempListColumns,
  tempListColumnNames,
  tempListVisibleColumns,
} from "./temp-list-columns";
import { downloadTempListSpreadsheet } from "../_lib/temp-list-downloads";
import { type TempListing, type TempPreviewRow } from "../_lib/temp-list";
import {
  PlaygroundImport,
  type usePlaygroundViewer,
} from "./playground-import";
import { TempCatalogPrint } from "./temp-catalog-print";

function hasUnresolvedLink({ listing, match }: TempPreviewRow) {
  return Boolean(listing.cultivarReferenceId && !match);
}

export function TempListPreview({
  viewer,
  selection,
  checkedIds,
  buyerView,
  onBuyerViewChange,
  rows,
  showCards,
  busy: catalogBusy,
  storageError,
  loadError,
  review,
  waitingForMatches,
  onEdit,
  onUpdate,
  onRemove,
  onAddToList,
  onReset,
  onAnotherSheet,
}: {
  viewer: ReturnType<typeof usePlaygroundViewer>;
  selection: ReturnType<typeof useListingSelection>;
  checkedIds?: ReadonlySet<string>;
  buyerView: boolean;
  onBuyerViewChange: (next: boolean) => void;
  rows: TempPreviewRow[];
  showCards: boolean;
  busy: boolean;
  storageError: string | null;
  loadError?: string;
  review?: React.ComponentProps<typeof PlaygroundImport>["review"];
  waitingForMatches?: boolean;
  onEdit: (listing: TempListing, scopeIds?: ReadonlySet<string>) => void;
  onUpdate: (listing: TempListing) => boolean;
  onRemove: (ids: string[]) => boolean;
  onAddToList: (ids: string[], title: string) => boolean;
  onReset: () => void;
  onAnotherSheet?: () => void;
}) {
  const isMember = viewer.state === "pro";
  const busy = catalogBusy || !!waitingForMatches;
  const listOptions = useMemo(
    () =>
      buildPublicCatalogSearchListOptions(undefined, rows).sort((a, b) =>
        a.label.localeCompare(b.label),
      ),
    [rows],
  );
  const listNames = JSON.stringify(listOptions.map((option) => option.label));
  // Keep cell components mounted when an edit does not change the list options.
  const lists = useMemo<string[]>(
    () => JSON.parse(listNames) as string[],
    [listNames],
  );
  const [priceErrors, setPriceErrors] = useState(0);
  const editDisabled = busy || priceErrors > 0;
  const priceErrorRef = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    setPriceErrors((count) => count + 1);
    return () => setPriceErrors((count) => count - 1);
  }, []);
  const fields = useMemo(
    () => getTempListColumns(onUpdate, lists, priceErrorRef),
    [onUpdate, lists, priceErrorRef],
  );
  const scopeIdsRef = useRef<ReadonlySet<string> | undefined>(undefined);
  const openListingEditor = useCallback(
    (listing: TempListing) => onEdit(listing, scopeIdsRef.current),
    [onEdit],
  );
  const columns = useMemo(
    () => [
      ...fields,
      getTempListActions(
        onUpdate,
        (id) => onRemove([id]),
        editDisabled ? undefined : openListingEditor,
      ),
    ],
    [fields, onUpdate, onRemove, openListingEditor, editDisabled],
  );
  const isMobile = useIsMobile();
  const {
    rowSelection,
    viewingSelected: showSelected,
    changeSelection,
    toggleSelectedView,
  } = selection;
  const selected = useMemo(
    () => rows.filter((row) => rowSelection[row.listing.id]),
    [rows, rowSelection],
  );
  const viewingSelected = showSelected && selected.length > 0;
  const [addingToList, setAddingToList] = useState(false);
  const [targetList, setTargetList] = useState<string[]>([]);
  const [preferredView, setView] = useLocalStorage<
    "spreadsheet" | "listings" | null
  >("temp-catalog-view", null);
  const view =
    preferredView ?? (isMobile || showCards ? "listings" : "spreadsheet");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [mode, setMode] = useLocalStorage<PublicCatalogSearchMode>(
    "temp-list-search-mode",
    "basic",
  );
  const [downloading, setDownloading] = useState(false);
  const [previewRows, setPreviewRows] = useState<TempPreviewRow[] | null>(null);
  const printButton = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState(18);
  const facetOptions = useMemo(
    () => buildPublicCatalogSearchFacetOptions(rows),
    [rows],
  );
  const table = useDataTable({
    columns,
    data: viewingSelected ? selected : rows,
    storageKey: "temp-list-inline-table",
    syncUrl: false,
    columnNames: tempListColumnNames,
    pinnedColumns: isMobile
      ? { left: [], right: [] }
      : { left: ["select", "images", "title"], right: ["actions"] },
    initialStateOverrides: {
      pagination: { pageIndex: 0, pageSize: 25 },
      columnVisibility: Object.fromEntries(
        columns.map((column) => [
          column.id!,
          tempListVisibleColumns.includes(column.id!),
        ]),
      ),
    },
    config: {
      getRowId: (row) => row.listing.id,
      autoResetPageIndex: true,
      state: { rowSelection },
      onRowSelectionChange: (updater) =>
        changeSelection(updater, table.firstPage),
      manualFiltering: viewingSelected,
      enableColumnFilters: !viewingSelected,
    },
  });
  const sortedRows = table.getSortedRowModel().rows;
  const filtered = useMemo(
    () => sortedRows.map((row) => row.original),
    [sortedRows],
  );
  const tableState = table.getState();
  const isFiltered =
    tableState.columnFilters.length > 0 || Boolean(tableState.globalFilter);
  const hasChecked = !!checkedIds?.size;
  const isFilterNarrowed =
    !hasChecked && isFiltered && filtered.length < rows.length;
  const isScoped = hasChecked || isFilterNarrowed;
  const scopeIds = useMemo(() => {
    if (checkedIds?.size) return checkedIds;
    if (isFilterNarrowed)
      return new Set(filtered.map(({ listing }) => listing.id));
    return undefined;
  }, [checkedIds, isFilterNarrowed, filtered]);
  scopeIdsRef.current = scopeIds;
  const scopeRows = useMemo(
    () => (hasChecked ? (viewingSelected ? filtered : selected) : filtered),
    [hasChecked, viewingSelected, filtered, selected],
  );
  const hasSubset = filtered.length !== rows.length;
  const hasPrivateNotes = rows.some(({ listing }) =>
    listing.privateNote.trim(),
  );
  const downloadLabel = isScoped
    ? `Download all ${rows.length} listings`
    : "Download spreadsheet";
  const visible = filtered.slice(0, shown);
  const printDisabled =
    !scopeRows.length || busy || scopeRows.some(hasUnresolvedLink);
  const printing = previewRows === scopeRows;

  async function downloadSpreadsheet() {
    viewer.trackPrepared?.("playground_download_clicked");
    setDownloading(true);
    try {
      await downloadTempListSpreadsheet(rows);
      toast.success(
        "Spreadsheet downloaded. Use Upload file to reopen it here.",
        { className: styles.managerNotice },
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "The download failed. Try again.",
      );
    } finally {
      setDownloading(false);
    }
  }

  const catalog = useMemo(
    () => selectPlaygroundListingsForImport(rows, scopeIds),
    [rows, scopeIds],
  );
  useEffect(() => {
    if (buyerView && !busy && !catalog.previewRows.length) {
      onBuyerViewChange(false);
    }
  }, [buyerView, busy, catalog.previewRows.length, onBuyerViewChange]);
  function clearScope() {
    if (hasChecked) selection.clearSelection();
    if (isFiltered) {
      table.resetColumnFilters();
      table.setGlobalFilter("");
    }
    table.firstPage();
  }
  const scopeKey = hasChecked
    ? "checked"
    : isFilterNarrowed
      ? filtered.length > 0
        ? "filtered"
        : "empty"
      : "all";
  const unresolved =
    catalog.skipped > 0 && !loadError
      ? catalog.rows.find(hasUnresolvedLink)
      : undefined;
  const offer = (
    <PlaygroundImport
      key={scopeKey}
      viewer={viewer}
      selection={catalog}
      shareOnly={buyerView}
      disabled={busy || !!storageError || !!loadError}
      signInDisabled={catalogBusy || !!storageError}
      hasPriceError={priceErrors > 0}
      review={review}
    />
  );

  const buyerCount = catalog.previewRows.length;
  const toolbar = (
    <div
      className={`${styles.toolbar} sticky top-0 z-30 flex flex-wrap items-center justify-between gap-1 py-2 sm:gap-3`}
    >
      <div
        role="group"
        aria-label="Catalog mode"
        className="bg-muted inline-flex shrink-0 rounded-xl p-1"
      >
        {(["Manage", "Buyer view"] as const).map((label) => {
          const buyer = label === "Buyer view";
          return (
            <Toggle
              key={label}
              pressed={buyer === buyerView}
              className="text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground h-10 rounded-lg px-2 data-[state=on]:shadow-sm max-[360px]:px-1.5 sm:h-9 sm:px-4"
              disabled={buyer && !buyerView && (editDisabled || !buyerCount)}
              onPressedChange={(pressed) => {
                if (pressed) onBuyerViewChange(buyer);
              }}
            >
              {buyer && !buyerView && isScoped ? (
                <span>
                  Buyer<span className="max-[360px]:sr-only"> view</span> (
                  {buyerCount.toLocaleString()})
                </span>
              ) : (
                label
              )}
            </Toggle>
          );
        })}
      </div>
      {!isMember && offer}
      {!busy && catalog.skipped > 0 && (buyerView || !loadError) && (
        <div role="status" className="text-muted-foreground basis-full text-sm">
          Buyer view hides {catalog.skipped.toLocaleString()}{" "}
          {catalog.skipped === 1 ? "listing that needs" : "listings that need"}{" "}
          review. {loadError && "Retry loading cultivar details in Manage."}
          {unresolved &&
            (buyerView ? (
              "A saved cultivar link is unavailable. Check it in Manage."
            ) : (
              <Button
                type="button"
                variant="link"
                size="sm"
                disabled={editDisabled}
                onClick={() => openListingEditor(unresolved.listing)}
              >
                Check cultivar link
              </Button>
            ))}
        </div>
      )}
    </div>
  );

  if (buyerView) {
    return (
      <PlaygroundBuyerPreview
        rows={catalog.previewRows}
        duplicates={catalog.duplicates}
        guest={viewer.isOrganicGuest(rows)}
        trackPrepared={viewer.trackPrepared}
        toolbar={toolbar}
        scopeAction={
          isScoped ? (
            <Button type="button" variant="link" size="sm" onClick={clearScope}>
              {scopeRows.length < rows.length
                ? `Show all ${rows.length.toLocaleString()}`
                : "Clear selection"}
            </Button>
          ) : undefined
        }
        share={offer}
        error={viewer.error}
      />
    );
  }

  const filters = (
    <PublicCatalogSearchAdvancedPanel
      advancedSectionsColumns={3}
      table={table}
      listOptions={listOptions}
      facetOptions={facetOptions}
      mode={mode}
      onModeChange={setMode}
      collapsed={false}
      onCollapsedChange={(collapsed) => setFiltersOpen(!collapsed)}
      showCultivarFacets
      toolbarFilterIds={["price", "hasPhoto", "lists"]}
    />
  );

  return (
    <section
      className="flex min-w-0 flex-col gap-3"
      aria-label="Playground catalog preview"
    >
      {toolbar}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <div className="flex items-center gap-2 max-[365px]:gap-1">
          <h2 className="text-lg font-semibold tracking-tight max-[365px]:text-base sm:text-2xl">
            {isMember ? "Temporary list" : "Your catalog"} ({rows.length})
          </h2>
          {!isMember && !storageError && (
            <span className="bg-muted text-muted-foreground rounded-md px-1.5 py-1 text-xs font-medium">
              Draft
            </span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="compact"
            ref={printButton}
            variant="ghost"
            disabled={!printing && printDisabled}
            aria-expanded={printing}
            aria-controls={printing ? "playground-print" : undefined}
            onClick={() => {
              if (!printing) viewer.trackPrepared?.("playground_print_opened");
              setPreviewRows(printing ? null : scopeRows);
            }}
          >
            <Printer aria-hidden="true" />
            <span>
              <span className="max-[365px]:sr-only">Print</span>
              {isScoped && scopeRows.length > 0 && ` ${scopeRows.length}`}
              <span className="max-sm:sr-only">
                {isScoped && scopeRows.length === 1 ? " card" : " cards"}
              </span>
            </span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="max-sm:size-11 [&_svg]:size-5"
                aria-label="Catalog options"
                title="Catalog options"
              >
                {downloading ? (
                  <LoaderCircle aria-hidden="true" className="animate-spin" />
                ) : (
                  <Ellipsis aria-hidden="true" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                className="min-h-11"
                aria-label={downloadLabel}
                aria-describedby={
                  hasPrivateNotes ? "spreadsheet-notes" : undefined
                }
                disabled={downloading}
                onSelect={() => void downloadSpreadsheet()}
              >
                <Download aria-hidden="true" />
                <span>
                  {downloading ? "Preparing…" : downloadLabel}
                  {hasPrivateNotes && (
                    <span
                      id="spreadsheet-notes"
                      className="text-muted-foreground block text-xs"
                    >
                      Includes private notes.
                    </span>
                  )}
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="min-h-11"
                disabled={busy}
                onSelect={onReset}
              >
                <RotateCcw aria-hidden="true" />
                Reset catalog
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {storageError && (
        <p role="status" className="text-destructive text-sm">
          Changes may be lost. Download a copy.
        </p>
      )}
      {onAnotherSheet && (
        <Button
          variant="outline"
          disabled={busy}
          className="self-start max-sm:h-11"
          onClick={onAnotherSheet}
        >
          Add another sheet
        </Button>
      )}
      {selected.length > 0 ? (
        <ListingSelectionToolbar
          compact
          table={table}
          viewingSelected={viewingSelected}
          onViewSelected={toggleSelectedView}
        >
          <DropdownMenuGroup>
            <DropdownMenuItem
              className="min-h-11"
              onSelect={() => {
                setTargetList([]);
                setAddingToList(true);
              }}
            >
              Add to list
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-11"
              onSelect={() => {
                if (onRemove(selected.map((row) => row.listing.id)))
                  table.resetRowSelection();
              }}
            >
              Remove selected
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </ListingSelectionToolbar>
      ) : null}
      <Dialog open={addingToList} onOpenChange={setAddingToList}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add {selected.length} to list</DialogTitle>
            <DialogDescription className="sr-only">
              Choose or create a list for the selected listings.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-48 overflow-y-auto text-sm">
            {selected.map((row) => (
              <p key={row.listing.id} className="py-1">
                {row.listing.name}
              </p>
            ))}
          </div>
          <CatalogListSelect
            options={lists}
            values={targetList}
            onChange={setTargetList}
            multiple={false}
            label="Choose a list"
          />
          {storageError ? (
            <p role="alert" className="text-destructive text-sm">
              {storageError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddingToList(false)}>
              Cancel
            </Button>
            <Button
              disabled={!targetList.length}
              onClick={() => {
                if (
                  onAddToList(
                    selected.map((row) => row.listing.id),
                    targetList[0]!,
                  )
                )
                  setAddingToList(false);
              }}
            >
              Add to list
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Tabs
        value={view}
        onValueChange={(value) => {
          if (value === "spreadsheet" || value === "listings") setView(value);
        }}
        className="min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <TabsList
            aria-label="Catalog view"
            className="h-auto [&>button]:min-h-9"
          >
            <TabsTrigger value="listings">
              <LayoutGrid
                aria-hidden="true"
                className="mr-2 hidden size-4 sm:block"
              />
              Cards
            </TabsTrigger>
            <TabsTrigger value="spreadsheet">
              <Table2
                aria-hidden="true"
                className="mr-2 hidden size-4 sm:block"
              />
              Table
            </TabsTrigger>
          </TabsList>
          <div className="flex flex-wrap items-center gap-1 sm:gap-2">
            {hasSubset && !filtersOpen && !viewingSelected && (
              <div className="flex items-center gap-2">
                <p
                  className="text-muted-foreground text-sm tabular-nums"
                  role="status"
                >
                  {filtered.length} of {rows.length}{" "}
                  {rows.length === 1 ? "listing" : "listings"}
                </p>
                {isFiltered && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => {
                      table.resetColumnFilters();
                      table.setGlobalFilter("");
                      table.firstPage();
                    }}
                  >
                    Show all
                  </Button>
                )}
              </div>
            )}
            {!viewingSelected && (
              <Button
                variant={filtersOpen ? "secondary" : "ghost"}
                size="compact"
                aria-expanded={filtersOpen}
                aria-controls="playground-filters"
                onClick={() => setFiltersOpen(!filtersOpen)}
              >
                <SlidersHorizontal aria-hidden="true" />
                <span>
                  <span className="max-sm:sr-only">Search and </span>
                  <span className="max-sm:capitalize">filters</span>
                </span>
              </Button>
            )}
            {view === "spreadsheet" ? (
              <DataTableViewOptions table={table} compact />
            ) : null}
          </div>
        </div>
        <div
          id="playground-filters"
          hidden={viewingSelected || !filtersOpen}
          className="mt-3"
        >
          {filters}
        </div>
        <TempCatalogPrint
          open={printing}
          disabled={printDisabled}
          rows={scopeRows}
          onClose={() => {
            setPreviewRows(null);
            printButton.current?.focus();
          }}
        />
        {filtered.length === 0 ? (
          <Empty className="mt-4">
            <EmptyHeader>
              <EmptyTitle>No listings match these filters</EmptyTitle>
              <EmptyDescription>
                Clear the filters to see your full list.
              </EmptyDescription>
            </EmptyHeader>
            <Button
              variant="outline"
              onClick={() => {
                table.resetColumnFilters();
                table.setGlobalFilter("");
              }}
            >
              Clear filters
            </Button>
          </Empty>
        ) : null}
        <TabsContent value="listings" className="mt-4">
          <CatalogListingGrid>
            {visible.map((row, index) => (
              <PlaygroundListingCard
                key={row.listing.id}
                row={row}
                priority={index < 3}
                disabled={editDisabled}
                onOpen={() => openListingEditor(row.listing)}
              />
            ))}
          </CatalogListingGrid>
        </TabsContent>
        {filtered.length > 0 ? (
          <TabsContent value="spreadsheet" className="mt-4">
            <DataTableLayout
              table={table}
              pagination={
                <DataTablePagination table={table} showSelectionCount={false} />
              }
            >
              <DataTable table={table} />
            </DataTableLayout>
          </TabsContent>
        ) : null}
      </Tabs>
      {view !== "spreadsheet" && visible.length < filtered.length ? (
        <Button
          variant="outline"
          className="self-center"
          onClick={() => setShown(shown + 18)}
        >
          Show more ({filtered.length - visible.length} remaining)
        </Button>
      ) : null}
      {isMember && offer}
    </section>
  );
}
