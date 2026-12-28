"use client";

import * as React from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DoubleArrowLeftIcon,
  DoubleArrowRightIcon,
} from "@radix-ui/react-icons";
import { type Table } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { P, Muted } from "@/components/typography";
import { APP_CONFIG } from "@/config/constants";

interface DataTablePaginationProps<TData> {
  table: Table<TData>;
  pageSizeOptions?: number[];
  showSelectionCount?: boolean;
}

export function DataTablePaginationSkeleton() {
  return (
    <div className="flex items-center gap-4">
      <div className="flex-1" />
      <Skeleton className="h-8 w-36" />
      <Skeleton className="h-8 w-12" />
      <Skeleton className="h-8 w-12" />
    </div>
  );
}

export function DataTablePagination<TData>({
  table,
  pageSizeOptions = APP_CONFIG.TABLE.PAGINATION.PAGE_SIZE_OPTIONS,
  showSelectionCount = true,
}: DataTablePaginationProps<TData>) {
  const { pageSize, pageIndex } = table.getState().pagination;
  const numSelected = table.getFilteredSelectedRowModel().rows.length;
  const totalCount = table.getFilteredRowModel().rows.length;
  const pageCount = Math.ceil(totalCount / pageSize);

  const scrollToTable = React.useCallback(() => {
    const tableElement = document.getElementById("data-table");
    // WebKit cancels a smooth scroll if the new rows change the page height.
    requestAnimationFrame(() => {
      tableElement?.scrollIntoView({ behavior: "smooth" });
    });
  }, []);

  return (
    <div className="flex">
      <div className="flex-1" />
      <div className="flex flex-col gap-4 px-2 sm:flex-row sm:items-center sm:justify-between">
        {showSelectionCount && numSelected > 0 && (
          <Muted className="text-sm">
            {numSelected} of {totalCount} row(s) selected.
          </Muted>
        )}
        <div className="flex flex-col items-end gap-4 sm:flex-row sm:gap-6 lg:gap-8">
          <div className="flex items-center gap-x-2">
            <P className="text-sm font-medium">Rows per page</P>
            <Select
              value={`${pageSize}`}
              onValueChange={(value) => {
                table.setPageSize(Number(value));
                scrollToTable();
              }}
            >
              <SelectTrigger
                className="w-20"
                aria-label="Rows per page"
                data-testid="pager-per-page"
              >
                <SelectValue>{pageSize}</SelectValue>
              </SelectTrigger>
              <SelectContent side="top">
                <SelectGroup>
                  {pageSizeOptions.map((size) => (
                    <SelectItem key={size} value={`${size}`}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <div
              className="flex w-28 items-center justify-center text-sm font-medium"
              data-testid="pager-page-indicator"
            >
              Page {pageIndex + 1} of {pageCount}
            </div>

            <div className="flex items-center gap-x-2">
              <Button
                variant="outline"
                size="icon"
                className="hidden lg:flex"
                onClick={() => {
                  table.firstPage();
                  scrollToTable();
                }}
                disabled={!table.getCanPreviousPage()}
                data-testid="pager-first"
              >
                <span className="sr-only">Go to first page</span>
                <DoubleArrowLeftIcon aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => {
                  table.previousPage();
                  scrollToTable();
                }}
                disabled={!table.getCanPreviousPage()}
                data-testid="pager-prev"
              >
                <span className="sr-only">Go to previous page</span>
                <ChevronLeftIcon aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => {
                  table.nextPage();
                  scrollToTable();
                }}
                disabled={!table.getCanNextPage()}
                data-testid="pager-next"
              >
                <span className="sr-only">Go to next page</span>
                <ChevronRightIcon aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="hidden lg:flex"
                onClick={() => {
                  table.lastPage();
                  scrollToTable();
                }}
                disabled={!table.getCanNextPage()}
                data-testid="pager-last"
              >
                <span className="sr-only">Go to last page</span>
                <DoubleArrowRightIcon aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
