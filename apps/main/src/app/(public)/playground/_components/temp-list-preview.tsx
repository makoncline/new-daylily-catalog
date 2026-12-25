"use client";

import { useMemo, useState, useRef } from "react";
import {
  Download,
  Pencil,
  ChevronDown,
  RotateCcw,
  Printer,
  Check,
  SlidersHorizontal,
  LayoutGrid,
  Table2,
} from "lucide-react";
import { toast } from "sonner";
import { CatalogListingCard } from "@/components/catalog-listing-card";
import { CatalogListingGrid } from "@/components/catalog-listing-grid";
import { PublicCatalogSearchAdvancedPanel } from "@/components/public-catalog-search/public-catalog-search-advanced-panel";
import {
  buildPublicCatalogSearchFacetOptions,
  buildPublicCatalogSearchListOptions,
} from "@/components/public-catalog-search/public-catalog-search-registry";
import type { PublicCatalogSearchMode } from "@/components/public-catalog-search/public-catalog-search-types";
import type { RowSelectionState } from "@tanstack/react-table";
import { CatalogListSelect } from "./catalog-list-select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CatalogInlineField } from "./catalog-inline-field";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getCandidateMeta,
  getCultivarImage,
} from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";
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
  getTempInlineFieldProps,
  getTempListColumns,
  tempListColumnNames,
  tempListVisibleColumns,
} from "./temp-list-columns";
import { downloadCatalogImportFile } from "@/lib/catalog-importer-file";
import {
  createTempListSpreadsheet,
  getTempDescription,
  type TempListing,
  type TempPreviewRow,
} from "../_lib/temp-list";
import styles from "../playground.module.css";
import { PlaygroundImport } from "./playground-import";
import { TempCatalogPrint } from "./temp-catalog-print";

export function TempListPreview({
  rows,
  showCards,
  busy,
  storageError,
  loadError,
  pendingReviewCount = 0,
  waitingForMatches,
  onEdit,
  onUpdate,
  onRemove,
  onAddToList,
  onReset,
}: {
  rows: TempPreviewRow[];
  showCards: boolean;
  busy: boolean;
  storageError: string | null;
  loadError?: string;
  pendingReviewCount?: number;
  waitingForMatches?: boolean;
  onEdit: (listing: TempListing) => void;
  onUpdate: (listing: TempListing) => boolean;
  onRemove: (ids: string[]) => boolean;
  onAddToList: (ids: string[], title: string) => boolean;
  onReset: () => void;
}) {
  const listNames = JSON.stringify(
    [...new Set(rows.flatMap((row) => row.listing.lists ?? []))].sort(),
  );
  // Keep cell components mounted when an edit does not change the list options.
  const lists = useMemo<string[]>(
    () => JSON.parse(listNames) as string[],
    [listNames],
  );
  const fields = useMemo(
    () => getTempListColumns(onUpdate, lists),
    [onUpdate, lists],
  );
  const columns = useMemo(
    () => [
      ...fields,
      getTempListActions(
        onUpdate,
        (id) => onRemove([id]),
        busy ? undefined : onEdit,
      ),
    ],
    [fields, onUpdate, onRemove, onEdit, busy],
  );
  const isMobile = useIsMobile();
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [showSelected, setShowSelected] = useState(false);
  const selected = useMemo(
    () => rows.filter((row) => selection[row.listing.id]),
    [rows, selection],
  );
  const viewingSelected = showSelected && selected.length > 0;
  const [addingToList, setAddingToList] = useState(false);
  const [targetList, setTargetList] = useState<string[]>([]);
  const [preferredView, setView] = useLocalStorage<
    "spreadsheet" | "listings" | null
  >("temp-catalog-view", null);
  const view =
    preferredView ?? (isMobile || showCards ? "listings" : "spreadsheet");
  const [filtersOpen, setFiltersOpen] = useState(rows.length > 5);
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
      state: { rowSelection: selection },
      onRowSelectionChange: setSelection,
      manualFiltering: viewingSelected,
    },
  });
  const sortedRows = table.getSortedRowModel().rows;
  const filtered = useMemo(
    () => sortedRows.map((row) => row.original),
    [sortedRows],
  );
  const hasSubset = filtered.length !== rows.length;
  const hasPrivateNotes = rows.some(({ listing }) =>
    listing.privateNote.trim(),
  );
  const visible = filtered.slice(0, shown);
  const missingDetails = filtered.some(
    ({ listing, match }) => listing.cultivarReferenceId && !match,
  );

  const printDisabled = !filtered.length || busy || missingDetails;
  const printing = previewRows === filtered;

  async function downloadSpreadsheet() {
    setDownloading(true);
    try {
      await downloadCatalogImportFile({
        fileName: "playground-catalog.xlsx",
        spreadsheet: createTempListSpreadsheet(rows),
      });
      toast.success(
        "Spreadsheet downloaded. Use Upload file to reopen it here.",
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

  const filters = (
    <PublicCatalogSearchAdvancedPanel
      advancedSectionsColumns={3}
      table={table}
      listOptions={buildPublicCatalogSearchListOptions(
        lists.map((title) => ({ id: title, title })),
        rows,
      )}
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Your catalog ({rows.length})
          </h2>
          <p
            role="status"
            className="text-muted-foreground mt-1 flex items-center gap-1.5 text-sm"
          >
            {storageError ? (
              "Changes may be lost. Download a copy."
            ) : (
              <>
                <Check aria-hidden="true" className="size-4" /> Saved in this
                browser only
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="max-sm:h-11"
            aria-describedby={hasPrivateNotes ? "spreadsheet-notes" : undefined}
            disabled={downloading}
            onClick={() => void downloadSpreadsheet()}
          >
            <Download
              className={hasSubset ? "max-sm:hidden" : "max-[360px]:hidden"}
              aria-hidden="true"
            />
            {downloading ? (
              "Preparing…"
            ) : hasSubset ? (
              <span>
                Download all {rows.length}
                <span className="max-sm:sr-only"> listings</span>
              </span>
            ) : (
              <span>
                Download<span className="max-sm:sr-only"> spreadsheet</span>
              </span>
            )}
          </Button>
          <Button
            className="max-sm:h-11"
            ref={printButton}
            variant="outline"
            disabled={!printing && printDisabled}
            aria-expanded={printing}
            aria-controls={printing ? "playground-print" : undefined}
            onClick={() => setPreviewRows(printing ? null : filtered)}
          >
            <Printer
              className={hasSubset ? "max-sm:hidden" : "max-[360px]:hidden"}
              aria-hidden="true"
            />
            {hasSubset ? (
              <span>
                Print {filtered.length}
                <span className="max-sm:sr-only">
                  {" "}
                  filtered {filtered.length === 1 ? "card" : "cards"}
                </span>
              </span>
            ) : (
              "Print cards"
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="max-sm:size-11"
            aria-label="Reset catalog"
            title="Reset catalog"
            disabled={busy}
            onClick={onReset}
          >
            <RotateCcw aria-hidden="true" />
          </Button>
        </div>
      </div>
      {hasPrivateNotes ? (
        <p id="spreadsheet-notes" className="text-sm font-medium">
          This spreadsheet includes your private notes.
        </p>
      ) : null}
      <PlaygroundImport
        rows={rows}
        disabled={busy || !!storageError || !!loadError || !!waitingForMatches}
        pendingReviewCount={pendingReviewCount}
      />
      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                Bulk actions ({selected.length})
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onSelect={() => {
                    setTargetList([]);
                    setAddingToList(true);
                  }}
                >
                  Add to list
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    if (!onRemove(selected.map((row) => row.listing.id)))
                      return;
                    setSelection({});
                    setShowSelected(false);
                  }}
                >
                  Remove selected
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="outline"
            onClick={() => {
              setShowSelected(!viewingSelected);
              table.firstPage();
            }}
          >
            {viewingSelected ? "Back to results" : "Show selected"}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setSelection({});
              setShowSelected(false);
            }}
          >
            Clear selection
          </Button>
        </div>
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
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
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
          <div className="flex flex-wrap items-center gap-2">
            {hasSubset && (
              <p
                className="text-muted-foreground text-sm tabular-nums"
                role="status"
              >
                {filtered.length} of {rows.length}{" "}
                {rows.length === 1 ? "listing" : "listings"}
              </p>
            )}
            {!viewingSelected && (
              <Button
                variant={filtersOpen ? "secondary" : "ghost"}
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
              <DataTableViewOptions table={table} />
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
          rows={filtered}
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
          <CatalogListingGrid className="gap-4 xl:grid-cols-4">
            {visible.map(({ listing, match }) => {
              const image = getCultivarImage(match);
              return (
                <CatalogListingCard.Root
                  key={listing.id}
                  className={styles.listing}
                >
                  <CatalogListingCard.Action
                    data-sentry-element="EditCatalogListing"
                    aria-label={`Edit ${listing.name}`}
                    disabled={busy}
                    onClick={() => onEdit(listing)}
                  />
                  {image && (
                    <CatalogListingCard.Media
                      image={image}
                      alt={listing.name}
                    />
                  )}
                  <CatalogListingCard.Content
                    className={
                      image
                        ? "min-w-0 gap-1 max-sm:p-0"
                        : "col-span-2 min-w-0 gap-1 max-sm:p-0"
                    }
                  >
                    <CatalogListingCard.Title title={listing.name} />
                    <p className="text-muted-foreground text-sm">
                      {match
                        ? getCandidateMeta(match) || "Linked cultivar"
                        : listing.cultivarReferenceId
                          ? "Details unavailable"
                          : "No cultivar link"}
                    </p>
                    <CatalogListingCard.Description
                      lines={2}
                      text={getTempDescription(listing, match)}
                    />
                  </CatalogListingCard.Content>
                  <CatalogListingCard.Footer
                    className={
                      image
                        ? "gap-2 max-sm:col-start-2 max-sm:mt-2 max-sm:p-0"
                        : "col-span-2 gap-2 max-sm:mt-2 max-sm:p-0"
                    }
                  >
                    <div className="relative z-20">
                      <CatalogInlineField
                        {...getTempInlineFieldProps(listing, "price", onUpdate)}
                        emptyLabel="Add price"
                        disabled={busy}
                        className="bg-muted rounded-lg text-center font-medium"
                      />
                    </div>
                    <span className="text-primary flex items-center gap-1.5 text-sm font-medium">
                      <Pencil className="size-3" aria-hidden="true" />
                      <span>
                        Edit<span className="max-sm:sr-only"> listing</span>
                      </span>
                    </span>
                  </CatalogListingCard.Footer>
                </CatalogListingCard.Root>
              );
            })}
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
    </section>
  );
}
