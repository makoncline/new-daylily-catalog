"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  type CatalogImportComparableListing,
  type CatalogImportExistingListing,
  type CatalogImportExistingListingMatch,
  getCatalogImportExistingListingDifferences,
} from "@/lib/catalog-import-existing-listings";
import {
  type CatalogImportRow,
  prepareCatalogImportListing,
} from "@/lib/catalog-importer";
import { formatPrice } from "@/lib/utils";
import { IMPORT_BATCH_SIZE } from "./dashboard-import-config";

export interface DashboardImportExistingMatchRow {
  comparable: CatalogImportComparableListing;
  match: Exclude<CatalogImportExistingListingMatch, { kind: "none" }>;
  row: CatalogImportRow;
}

interface ResultRow {
  sourceRows: number[];
  incoming: CatalogImportComparableListing;
  existing?: CatalogImportExistingListing;
  status: "Already existed" | "Imported" | "Not imported";
}

export function DashboardImportAlreadyExistingRows({
  importedRows = [],
  rows,
}: {
  importedRows?: CatalogImportRow[];
  rows: DashboardImportExistingMatchRow[];
}) {
  const saved = new Map<string, ResultRow>();
  const possible: ResultRow[] = [];
  const imported = new Map(importedRows.map((row) => [row.id, row]));
  let possibleCount = 0;

  for (const { comparable, match, row } of rows) {
    imported.delete(row.id);
    if (match.kind === "possible") {
      possibleCount++;
      for (const existing of match.listings) {
        possible.push({
          sourceRows: [row.sourceRow],
          incoming: comparable,
          existing,
          status: "Not imported",
        });
      }
      continue;
    }

    const existing = match.listings[0]!;
    const previous = saved.get(existing.id);
    if (previous) {
      previous.sourceRows.push(row.sourceRow);
    } else {
      saved.set(existing.id, {
        sourceRows: [row.sourceRow],
        incoming: comparable,
        existing,
        status: "Already existed",
      });
    }
  }
  const savedRows = [...saved.values()];
  for (const row of imported.values()) {
    savedRows.push({
      sourceRows: [row.sourceRow],
      incoming: prepareCatalogImportListing(row),
      status: "Imported",
    });
  }

  return (
    <>
      {possibleCount > 0 ? (
        <ResultTable
          heading={
            possibleCount === 1
              ? "1 row has a possible match"
              : `${possibleCount.toLocaleString()} rows have possible matches`
          }
          description="The import skips possible matches. Open a listing to review or edit it."
          rows={possible}
        />
      ) : null}
      {savedRows.length > 0 ? (
        <ResultTable
          heading={
            savedRows.length === 1
              ? "1 listing is in your catalog"
              : `${savedRows.length.toLocaleString()} listings are in your catalog`
          }
          rows={savedRows}
        />
      ) : null}
    </>
  );
}

function ResultTable({
  heading,
  description,
  rows,
}: {
  heading: string;
  description?: string;
  rows: ResultRow[];
}) {
  const headingId = useId();
  const [visibleCount, setVisibleCount] = useState(IMPORT_BATCH_SIZE);
  const nextCount = Math.min(IMPORT_BATCH_SIZE, rows.length - visibleCount);

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby={headingId}
    >
      <div>
        <h3 id={headingId} className="font-medium">
          {heading}
        </h3>
        {description ? (
          <p className="text-muted-foreground text-sm">{description}</p>
        ) : null}
      </div>
      <div className="max-h-96 overflow-auto rounded-md border">
        <Table
          aria-labelledby={headingId}
          className="table-fixed"
          containerClassName="overflow-visible"
        >
          <TableHeader className="bg-background max-lg:sr-only lg:sticky lg:top-0 lg:z-10">
            <TableRow>
              <TableHead scope="col" className="w-16">
                Row
              </TableHead>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col" className="w-36">
                Status
              </TableHead>
              <TableHead scope="col" className="w-40">
                Price
              </TableHead>
              <TableHead scope="col">Description</TableHead>
              <TableHead scope="col">Private note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, visibleCount).map((result) => (
              <ListingRow
                key={`${result.sourceRows[0]}-${result.existing?.id ?? "imported"}`}
                result={result}
              />
            ))}
          </TableBody>
        </Table>
        {nextCount > 0 ? (
          <div className="flex justify-center py-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setVisibleCount(visibleCount + nextCount)}
            >
              Show {nextCount.toLocaleString()} more
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ResultCell({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <TableCell className="min-w-0 align-top wrap-anywhere">
      <p
        aria-hidden="true"
        className="text-muted-foreground text-xs font-medium lg:hidden"
      >
        {label}
      </p>
      {children}
    </TableCell>
  );
}

function ComparedValue({
  value,
  incoming,
}: {
  value: string | null;
  incoming?: string | null;
}) {
  return (
    <>
      <p className="line-clamp-2" title={value ?? undefined}>
        {incoming !== undefined ? "Catalog " : null}
        {value?.trim() ? value : "—"}
      </p>
      {incoming !== undefined ? (
        <p className="line-clamp-2" title={incoming ?? undefined}>
          Incoming {incoming?.trim() ? incoming : "—"}
        </p>
      ) : null}
    </>
  );
}

function priceLabel(price: number | null) {
  return price === null ? "No price" : formatPrice(price);
}

function ListingRow({ result }: { result: ResultRow }) {
  const { existing, incoming, sourceRows, status } = result;
  const listing = existing ?? incoming;
  const differences = existing
    ? getCatalogImportExistingListingDifferences(incoming, existing)
    : [];

  return (
    <TableRow className="grid grid-cols-2 lg:table-row">
      <ResultCell label="Row">
        <span className="text-muted-foreground font-mono text-xs">
          {sourceRows.join(", ")}
        </span>
      </ResultCell>
      <ResultCell label="Name">
        {existing ? (
          <Link
            className="text-primary inline-flex items-center gap-1 font-medium underline underline-offset-4"
            href={`/dashboard/listings?editing=${encodeURIComponent(existing.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            prefetch={false}
            aria-description="Opens in a new tab"
          >
            {existing.title}
            <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
          </Link>
        ) : (
          <span className="font-medium">{listing.title}</span>
        )}
        {differences.includes("name") ? <p>Incoming {incoming.title}</p> : null}
      </ResultCell>
      <ResultCell label="Status">
        <span>{status}</span>
        {differences.length > 0 ? (
          <p className="text-muted-foreground text-xs">
            Different {differences.join(", ")}
          </p>
        ) : null}
      </ResultCell>
      <ResultCell label="Price">
        <div className="tabular-nums">
          {differences.includes("price") ? (
            <ComparedValue
              value={priceLabel(listing.price)}
              incoming={priceLabel(incoming.price)}
            />
          ) : listing.price === null ? (
            "—"
          ) : (
            formatPrice(listing.price)
          )}
        </div>
      </ResultCell>
      <ResultCell label="Description">
        <ComparedValue
          value={listing.description}
          incoming={
            differences.includes("description")
              ? incoming.description
              : undefined
          }
        />
      </ResultCell>
      <ResultCell label="Private note">
        <ComparedValue
          value={listing.privateNote}
          incoming={
            differences.includes("private note")
              ? incoming.privateNote
              : undefined
          }
        />
      </ResultCell>
    </TableRow>
  );
}
