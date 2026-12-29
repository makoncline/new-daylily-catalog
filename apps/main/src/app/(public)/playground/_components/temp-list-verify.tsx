"use client";

import type { ReactNode } from "react";
import styles from "../playground.module.css";
import { ChevronDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatPrice } from "@/lib/utils";
import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import {
  catalogCapacityMessage,
  type TempListing,
  type TempImportIssue,
  type TempListingDraft,
} from "../_lib/temp-list";

import type { TempReviewRow } from "../_lib/temp-list-review";
import { MatchReviewTable, IssueReviewTable } from "./temp-list-review-rows";

function listingFields(listing: TempListing) {
  return [
    {
      label: "Price",
      value: listing.price === null ? "" : formatPrice(listing.price),
    },
    { label: "Description", value: listing.description },
    { label: "Private note", value: listing.privateNote },
    { label: "Lists", value: (listing.lists ?? []).join("\n") },
    ...(listing.extraFields ?? []),
  ].filter(({ value }) => value.trim());
}

function ReviewTable({
  rows,
  disabled,
  onRemove,
}: {
  rows: TempReviewRow[];
  disabled: boolean;
  onRemove: (id: string) => void;
}) {
  const fields = rows.map(({ listing }) => listingFields(listing));
  const columns = [
    ...new Set(fields.flatMap((row) => row.map(({ label }) => label))),
  ];
  return (
    <Table
      aria-label="Reviewed entries"
      containerClassName={`${styles.reviewTable} max-h-96`}
    >
      <TableHeader className="sticky top-0 z-10">
        <TableRow>
          {["Name", ...columns, "Remove"].map((label, index) => (
            <TableHead key={index}>
              <div className="bg-secondary -mx-2 flex min-h-10 items-center px-2 whitespace-nowrap">
                <span
                  className={
                    index === columns.length + 1 ? "sr-only" : undefined
                  }
                >
                  {label}
                </span>
              </div>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, index) => (
          <TableRow key={row.listing.id}>
            <TableCell className="min-w-40">
              <span className="font-medium">{row.listing.name}</span>
            </TableCell>
            {columns.map((label) => (
              <TableCell
                key={label}
                className="max-w-64 min-w-24 break-words whitespace-pre-wrap"
              >
                {fields[index]
                  ?.filter((field) => field.label === label)
                  .map((field) => field.value)
                  .join(" · ")}
              </TableCell>
            ))}
            <TableCell className="w-px">
              <Button
                variant="ghost"
                size="icon"
                disabled={disabled}
                aria-label={`Remove ${row.listing.name} from batch`}
                onClick={() => onRemove(row.listing.id)}
              >
                <X />
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function TempListVerify({
  reviewRef,
  headerAction,
  rows,
  issues,
  duplicates,
  disabled,
  remaining,
  onAccept,
  onKeepUnlinked,
  onRecheck,
  onEditName,
  onCorrectIssue,
  onEditIssue,
  onRemove,
  onRemoveIssue,
  onAddReady,
  onClear,
}: {
  rows: TempReviewRow[];
  reviewRef: React.RefObject<HTMLElement | null>;
  headerAction?: ReactNode;
  issues: TempImportIssue[];
  duplicates: ReadonlySet<string>;
  disabled: boolean;
  remaining: number;
  onAccept: (id: string, candidate: CultivarMatchCandidate) => void;
  onKeepUnlinked: (ids: ReadonlySet<string>) => void;
  onEditName: (id: string, name: string) => void;
  onEditIssue: (id: string, draft: TempListingDraft) => void;
  onRecheck: (id: string, name: string) => Promise<void>;
  onCorrectIssue: (
    issue: TempImportIssue,
    draft: TempListingDraft,
  ) => Promise<void>;
  onRemove: (id: string) => void;
  onRemoveIssue: (id: string) => void;
  onAddReady: () => void;
  onClear: () => void;
}) {
  const unique = rows.filter((row) => !duplicates.has(row.listing.id));
  const ready = unique.filter(
    (row) => row.match !== null || row.keepUnlinked === true,
  );
  const potential = unique.filter(
    (row) => !row.match && !row.keepUnlinked && row.candidates.length,
  );
  const unmatched = unique.filter(
    (row) => !row.match && !row.keepUnlinked && !row.candidates.length,
  );
  const unlinked = [...potential, ...unmatched].filter(
    ({ draftName, listing }) =>
      draftName === undefined || draftName.trim() === listing.name,
  );
  const skipped = rows.filter((row) => duplicates.has(row.listing.id));
  const unresolved = potential.length + unmatched.length + issues.length;
  const matchActions = {
    disabled,
    onAccept,
    onKeepUnlinked: (id: string) => onKeepUnlinked(new Set([id])),
    onRecheck,
    onEditName,
    onRemove,
  };
  const addLabel = `Add ${ready.length.toLocaleString()} ${ready.length === 1 ? "flower" : "flowers"}`;
  const statusMessage = unresolved
    ? ready.length
      ? "Add ready flowers now or finish review first."
      : issues.length
        ? "Fix the invalid entries below before adding them."
        : "Choose a match or keep a name unlinked."
    : ready.length
      ? null
      : "These flowers are already in your catalog or this batch.";
  const onlyReady = ready.length > 0 && !unresolved && !skipped.length;
  return (
    <section
      ref={reviewRef}
      tabIndex={-1}
      className={
        headerAction
          ? "flex min-w-0 scroll-mt-28 flex-col gap-4 outline-none"
          : "flex min-w-0 scroll-mt-28 flex-col gap-5 border-t pt-5 outline-none"
      }
      aria-label="Verify names"
    >
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold">Review flowers</h2>
          <div className="flex items-center gap-2">
            {headerAction ?? (
              <>
                {onlyReady && (
                  <Button
                    disabled={disabled || ready.length > remaining}
                    onClick={onAddReady}
                  >
                    {addLabel}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={onClear}
                >
                  Clear batch
                </Button>
              </>
            )}
          </div>
        </div>
        {headerAction && onlyReady && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={disabled || ready.length > remaining}
              onClick={onAddReady}
            >
              {addLabel}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={onClear}
            >
              Clear batch
            </Button>
          </div>
        )}
        {statusMessage && (
          <p role="status" className="text-muted-foreground mt-1 text-sm">
            {statusMessage}
          </p>
        )}
      </div>
      {onlyReady ? (
        <div className="flex min-w-0 flex-col gap-2">
          {ready.length > remaining && (
            <p role="alert">
              {catalogCapacityMessage(remaining)} Remove rows before adding this
              batch.
            </p>
          )}
          <ReviewTable rows={ready} disabled={disabled} onRemove={onRemove} />
        </div>
      ) : ready.length ? (
        <Collapsible defaultOpen={!unresolved} asChild>
          <section className="flex min-w-0 flex-col gap-2" aria-label="Ready">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="group focus-visible:outline-ring flex min-h-11 items-center gap-2 rounded-sm text-left focus-visible:outline-2 disabled:pointer-events-none disabled:opacity-50"
                    disabled={disabled}
                  >
                    Ready ({ready.length})
                    <ChevronDown
                      aria-hidden="true"
                      className="size-4 transition-transform group-data-[state=open]:rotate-180"
                    />
                  </button>
                </CollapsibleTrigger>
              </h2>
              <Button
                disabled={disabled || ready.length > remaining}
                onClick={onAddReady}
              >
                {addLabel}
              </Button>
            </div>
            {ready.length > remaining && (
              <p role="alert">
                {catalogCapacityMessage(remaining)} Remove rows before adding
                this batch.
              </p>
            )}
            <CollapsibleContent>
              <ReviewTable
                rows={ready}
                disabled={disabled}
                onRemove={onRemove}
              />
            </CollapsibleContent>
          </section>
        </Collapsible>
      ) : null}
      {unlinked.length > 1 && (
        <div>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() =>
              onKeepUnlinked(new Set(unlinked.map(({ listing }) => listing.id)))
            }
          >
            Keep {unlinked.length} names unlinked
          </Button>
        </div>
      )}
      {potential.length ? (
        <section
          className="flex min-w-0 flex-col gap-2"
          aria-label="Potential matches"
        >
          <h2 className="text-lg font-semibold">
            Potential matches ({potential.length})
          </h2>
          <MatchReviewTable rows={potential} {...matchActions} />
        </section>
      ) : null}
      {unmatched.length ? (
        <section className="flex min-w-0 flex-col gap-2" aria-label="No match">
          <h2 className="text-lg font-semibold">
            No match ({unmatched.length})
          </h2>
          <MatchReviewTable rows={unmatched} {...matchActions} />
        </section>
      ) : null}
      {issues.length ? (
        <section
          className="flex min-w-0 flex-col gap-2"
          aria-label="Invalid data"
        >
          <h2 className="text-lg font-semibold">
            Invalid data ({issues.length})
          </h2>
          <IssueReviewTable
            issues={issues}
            disabled={disabled}
            onCorrect={onCorrectIssue}
            onEdit={onEditIssue}
            onRemove={onRemoveIssue}
          />
        </section>
      ) : null}
      {skipped.length ? (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" className="group" disabled={disabled}>
              {skipped.length}{" "}
              {skipped.length === 1 ? "duplicate" : "duplicates"} · skipped
              <ChevronDown
                data-icon="inline-end"
                className="transition-transform group-data-[state=open]:rotate-180"
              />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2">
            <ReviewTable
              rows={skipped}
              disabled={disabled}
              onRemove={onRemove}
            />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </section>
  );
}
