"use client";

import type { ReactNode } from "react";
import type { Table } from "@tanstack/react-table";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function getHiddenSelectionCount<TData>(table: Table<TData>) {
  return (
    table.getSelectedRowModel().rows.length -
    table.getFilteredSelectedRowModel().rows.length
  );
}

export function ListingSelectionToolbar<TData>({
  table,
  viewingSelected,
  onViewSelected,
  compact = false,
  pending,
  children,
}: {
  table: Table<TData>;
  viewingSelected: boolean;
  onViewSelected: () => void;
  compact?: boolean;
  pending?: string;
  children: ReactNode;
}) {
  const selected = table.getSelectedRowModel().rows;
  const matches = table.getFilteredRowModel().rows;
  const hiddenCount = getHiddenSelectionCount(table);
  const isPending = !!pending;
  const count = selected.length.toLocaleString();
  const buttonSize = compact ? "compact" : "sm";
  const viewLabel = viewingSelected ? "Back to results" : "View selected";
  const canSelectAll =
    !viewingSelected &&
    table.getPageCount() > 1 &&
    !table.getIsAllRowsSelected();
  const selectAllLabel = `Select all ${matches.length.toLocaleString()} matching listings`;
  function selectAllMatches() {
    table.setRowSelection(
      Object.fromEntries(matches.map(({ id }) => [id, true])),
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          "flex flex-wrap items-center gap-2",
          compact &&
            "bg-secondary text-secondary-foreground justify-between gap-1 rounded-lg px-1 sm:py-1",
        )}
      >
        {!compact && canSelectAll && (
          <Button
            size="sm"
            variant="link"
            disabled={isPending}
            onClick={selectAllMatches}
          >
            {selectAllLabel}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant={compact ? "ghost" : "outline"}
              size={buttonSize}
              className="h-11 sm:h-9"
              disabled={isPending || !selected.length}
            >
              {compact ? `${count} selected` : `Bulk actions (${count})`}
              <ChevronDown data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            {compact && canSelectAll && (
              <>
                <DropdownMenuItem
                  className="min-h-11"
                  onSelect={selectAllMatches}
                >
                  {selectAllLabel}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {children}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className={cn("flex items-center gap-2", compact && "gap-0")}>
          <Button
            size={buttonSize}
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={isPending}
            aria-label={viewLabel}
            onClick={() => {
              table.firstPage();
              onViewSelected();
            }}
          >
            {compact ? (viewingSelected ? "Back" : "View") : viewLabel}
          </Button>
          <Button
            size={buttonSize}
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={isPending}
            aria-label="Clear selection"
            onClick={() => table.resetRowSelection()}
          >
            {compact ? "Clear" : "Clear selection"}
          </Button>
        </div>
      </div>
      {pending ? (
        <span role="status">{pending}</span>
      ) : hiddenCount > 0 ? (
        <p className="text-muted-foreground text-sm">
          Hidden by your filters: {hiddenCount.toLocaleString()} selected.
        </p>
      ) : null}
    </div>
  );
}
