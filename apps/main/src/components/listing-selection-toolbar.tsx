"use client";

import type { ReactNode } from "react";
import type { Table } from "@tanstack/react-table";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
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
  pending,
  children,
}: {
  table: Table<TData>;
  viewingSelected: boolean;
  onViewSelected: () => void;
  pending?: string;
  children: ReactNode;
}) {
  const selected = table.getSelectedRowModel().rows;
  const matches = table.getFilteredRowModel().rows;
  const hiddenCount = getHiddenSelectionCount(table);
  const isPending = !!pending;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {!viewingSelected &&
          table.getPageCount() > 1 &&
          !table.getIsAllRowsSelected() && (
            <Button
              size="sm"
              variant="link"
              disabled={isPending}
              onClick={() =>
                table.setRowSelection(
                  Object.fromEntries(matches.map(({ id }) => [id, true])),
                )
              }
            >
              Select all {matches.length.toLocaleString()} matching listings
            </Button>
          )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-11 sm:h-9"
              disabled={isPending || !selected.length}
            >
              Bulk actions ({selected.length.toLocaleString()})
              <ChevronDown data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            {children}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={isPending}
            onClick={() => {
              table.firstPage();
              onViewSelected();
            }}
          >
            {viewingSelected ? "Back to results" : "View selected"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={isPending}
            onClick={() => table.resetRowSelection()}
          >
            Clear selection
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
