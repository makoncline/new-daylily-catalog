"use client";

import { useId, useRef, useState } from "react";
import { CultivarOption } from "./cultivar-option";
import { useQuery } from "@tanstack/react-query";
import { useDebouncedCallback } from "use-debounce";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Check, Search, X } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { PlaygroundExamples } from "./playground-examples";
import { getQueryClient } from "@/trpc/query-client";
import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import type { CultivarSearchResponse } from "@/app/(public)/cultivars/_components/cultivar-search-page-client";
import { getCandidateMeta } from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";

export function TempListCultivarSearch({
  disabled,
  onSelect,
  onAddUnlinked,
  onAddExamples,
  linkedIds,
}: {
  onAddUnlinked?: (name: string) => void;
  onAddExamples?: (flowers: CultivarMatchCandidate[]) => void;
  linkedIds?: ReadonlySet<string>;
  disabled: boolean;
  onSelect: (cultivar: CultivarMatchCandidate) => void;
}) {
  const searchId = useId();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const updateQuery = useDebouncedCallback(setQuery, 250);
  const resultsRef = useRef<HTMLDivElement>(null);
  const search = useQuery(
    {
      queryKey: ["temp-list-search", query, Boolean(onAddUnlinked)],
      queryFn: async ({ signal }) => {
        const params = new URLSearchParams({
          cultivarName: query,
          mode: "summary",
          limit: "8",
        });
        const response = await fetch(`/api/v1/cultivars/search?${params}`, {
          signal,
        });
        const data = (await response.json()) as CultivarSearchResponse & {
          message?: string;
        };
        if (!response.ok) {
          throw new Error(
            response.status === 404 && onAddUnlinked
              ? "Search is unavailable. Use Paste names to check a full name."
              : (data.message ?? "Could not search cultivars."),
          );
        }
        return data.results.map(
          (result): CultivarMatchCandidate => ({
            ...result.traits,
            awardNames: result.traits.awards
              .map((award) => award.name)
              .join(", "),
            confidence: 100,
            cultivarReferenceId: result.cultivarReferenceId,
            displayName: result.name,
            imageAsset: result.imageAsset,
            imageUrl: result.imageUrl,
            listingCount: result.listingSummary.forSaleListings,
            normalizedName: result.normalizedName,
          }),
        );
      },
      enabled: !disabled && query.length >= 3 && query === input.trim(),
      staleTime: 0,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    getQueryClient(),
  );
  const current = query === input.trim() && query.length >= 3;

  function resetSearch() {
    updateQuery.cancel();
    setInput("");
    setQuery("");
    inputRef.current?.focus();
  }

  return (
    <div className="flex flex-col gap-3">
      <Field>
        <FieldLabel htmlFor={searchId} className="sr-only">
          Search cultivars
        </FieldLabel>
        <div className="bg-background rounded-lg">
          <InputGroup className="min-h-12">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              ref={inputRef}
              id={searchId}
              placeholder="Search by cultivar name…"
              maxLength={160}
              autoComplete="off"
              disabled={disabled}
              value={input}
              onKeyDown={(event) => {
                if (event.key === "Escape" && input) {
                  event.preventDefault();
                  event.stopPropagation();
                  resetSearch();
                }
                if (event.key === "ArrowDown" && resultsRef.current) {
                  event.preventDefault();
                  resultsRef.current.querySelector("button")?.focus();
                }
              }}
              onChange={(event) => {
                setInput(event.target.value);
                updateQuery(event.target.value.trim());
              }}
            />
            {input && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-sm"
                  aria-label="Clear search"
                  onClick={resetSearch}
                >
                  <X aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>
      </Field>
      {onAddExamples && !disabled && !input.trim() ? (
        <PlaygroundExamples
          onAdd={onAddExamples}
          onSearch={(name) => {
            updateQuery.cancel();
            setInput(name);
            setQuery(name);
            inputRef.current?.focus();
          }}
        />
      ) : null}
      <div aria-live="polite" className="empty:hidden">
        {!input.trim() ? null : input.trim().length < 3 ? (
          <p className="text-muted-foreground text-sm">
            Type at least 3 characters to search.
          </p>
        ) : !current || search.isFetching ? (
          <p className="text-muted-foreground text-sm">Searching…</p>
        ) : search.error ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-destructive text-sm">
              {search.error.message}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => void search.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : search.data?.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-muted-foreground text-sm">
              No matches. Try another name.
            </p>
            {onAddUnlinked ? (
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  onAddUnlinked(query);
                  resetSearch();
                }}
              >
                Add without a cultivar link
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {current && !search.isFetching && search.data?.length ? (
        <div
          ref={resultsRef}
          className="grid gap-2 sm:grid-cols-2"
          role="group"
          aria-label="Cultivar results"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              resetSearch();
              return;
            }
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const buttons = Array.from(
              event.currentTarget.querySelectorAll("button"),
            );
            const index = buttons.findIndex(
              (button) => button === event.target,
            );
            if (index === 0 && event.key === "ArrowUp")
              inputRef.current?.focus();
            else buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
          }}
        >
          {onAddUnlinked ? (
            <p
              role="status"
              className="text-muted-foreground text-sm sm:col-span-2"
            >
              {search.data.every((flower) =>
                linkedIds?.has(flower.cultivarReferenceId),
              )
                ? search.data.length === 1
                  ? "This flower is already in your catalog."
                  : "All matches are already in your catalog."
                : `${search.data.length} ${search.data.length === 1 ? "match" : "matches"}. Select a flower to add it.`}
            </p>
          ) : null}
          {search.data.map((cultivar) => (
            <CultivarOption
              key={cultivar.cultivarReferenceId}
              cultivar={cultivar}
              disabled={disabled}
              aria-label={
                linkedIds?.has(cultivar.cultivarReferenceId)
                  ? `${cultivar.displayName} already in catalog`
                  : `${onAddUnlinked ? "Add" : "Link"} ${cultivar.displayName}`
              }
              aria-disabled={linkedIds?.has(cultivar.cultivarReferenceId)}
              onClick={() => {
                if (linkedIds?.has(cultivar.cultivarReferenceId)) return;
                onSelect(cultivar);
                resetSearch();
              }}
            >
              {linkedIds?.has(cultivar.cultivarReferenceId) ? (
                <span className="text-primary flex items-center gap-1">
                  <Check aria-hidden="true" /> In your catalog
                </span>
              ) : (
                getCandidateMeta(cultivar)
              )}
            </CultivarOption>
          ))}
        </div>
      ) : null}
    </div>
  );
}
