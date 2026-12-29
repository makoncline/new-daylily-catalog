"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { requestCultivarMatches } from "@/lib/catalog-importer-match-client";
import { normalizeCultivarName } from "@/lib/utils/cultivar-utils";
import { getTempMeasurements } from "../_lib/temp-list";
import { CultivarOption } from "./cultivar-option";
import { useQuery } from "@tanstack/react-query";
import { useDebouncedCallback } from "use-debounce";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Check, Search, X } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { PlaygroundExamples } from "./playground-examples";
import { getQueryClient } from "@/trpc/query-client";
import {
  parseCatalogPriceAmount,
  type CultivarMatchCandidate,
} from "@/lib/catalog-importer";
import type { CultivarSearchResponse } from "@/app/(public)/cultivars/_components/cultivar-search-page-client";
import { getCandidateMeta } from "@/app/(public)/catalog-importer/_lib/catalog-importer-presentation";

function readFlowerLink(params: URLSearchParams) {
  if (
    params.has("catalog") ||
    params.getAll("flower").length !== 1 ||
    params.getAll("reference").length !== 1
  )
    return;
  const name = params.get("flower")?.trim();
  const id = params.get("reference")?.trim();
  if (!name || name.length > 160 || !id || id.length > 200) return;
  return { name, id };
}

export function OpenLinkedFlower({ onOpen }: { onOpen: () => void }) {
  const flower = readFlowerLink(useSearchParams());
  useEffect(() => {
    if (flower?.id) onOpen();
  }, [flower?.id, onOpen]);
  return null;
}

export function clearFlowerLink() {
  const url = new URL(window.location.href);
  if (!readFlowerLink(url.searchParams)) return;
  url.searchParams.delete("flower");
  url.searchParams.delete("reference");
  window.history.replaceState(null, "", url);
}

function LinkedFlowerForm({
  cultivar,
  disabled,
  onAdd,
}: {
  cultivar: CultivarMatchCandidate;
  disabled: boolean;
  onAdd: (price: number | null) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);

  return (
    <form
      className="grid min-w-0 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !input.current) return;
        const value = input.current.value.trim();
        const price = parseCatalogPriceAmount(value);
        if (value && price === null) {
          setInvalid(true);
          input.current.focus();
          return;
        }
        onAdd(price);
      }}
    >
      <Field orientation="horizontal" data-invalid={invalid}>
        <FieldLabel htmlFor={id}>Your price (optional)</FieldLabel>
        <InputGroup className="h-11 w-32">
          <InputGroupAddon aria-hidden="true">$</InputGroupAddon>
          <InputGroupInput
            id={id}
            ref={input}
            inputMode="decimal"
            autoComplete="off"
            disabled={disabled}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={() => setInvalid(false)}
          />
        </InputGroup>
      </Field>
      {invalid && (
        <FieldError id={`${id}-error`}>
          Enter 0 or a price like 12.50.
        </FieldError>
      )}
      <CultivarOption
        type="submit"
        cultivar={cultivar}
        disabled={disabled}
        aria-label={`Add ${cultivar.displayName}`}
      >
        {[getCandidateMeta(cultivar), getTempMeasurements(cultivar)]
          .filter(Boolean)
          .join(" · ")}
        <span className="text-primary mt-1 block text-sm font-semibold">
          Add to catalog
        </span>
      </CultivarOption>
    </form>
  );
}

export function TempListCultivarSearch({
  disabled,
  onSelect,
  onAddUnlinked,
  showExamples = false,
  linkedIds,
}: {
  onAddUnlinked?: (name: string, example?: boolean) => void;
  showExamples?: boolean;
  linkedIds?: ReadonlySet<string>;
  disabled: boolean;
  onSelect: (
    cultivar: CultivarMatchCandidate,
    example?: boolean,
    price?: number | null,
  ) => void;
}) {
  const searchId = useId();
  const params = useSearchParams();
  const adding = Boolean(onAddUnlinked);
  const [typed, setInput] = useState<string | null>(null);
  const linked = adding && typed === null ? readFlowerLink(params) : null;
  const reference = linked?.id;
  const input = typed ?? linked?.name ?? "";
  const name = input.trim();
  const [example, setExample] = useState(false);
  const [debounced, setQuery] = useState("");
  const query = linked?.name ?? debounced;
  const current = query === name && (!!reference || query.length >= 3);
  const inputRef = useRef<HTMLInputElement>(null);
  const updateQuery = useDebouncedCallback(setQuery, 250);
  const resultsRef = useRef<HTMLDivElement>(null);

  const search = useQuery(
    {
      queryKey: ["temp-list-search", query, adding, reference],
      queryFn: async ({ signal }) => {
        if (reference) {
          const [result] = await requestCultivarMatches({
            names: [query],
            cultivarReferenceIds: [reference],
            includeCandidates: false,
            signal,
          });
          const flower = result?.exactMatch;
          return flower?.cultivarReferenceId === reference &&
            flower.normalizedName === normalizeCultivarName(query)
            ? [flower]
            : [];
        }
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
            awardNames: [
              ...new Set(result.traits.awards.map((award) => award.name)),
            ].join("|"),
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
      enabled: !disabled && current,
      staleTime: 0,
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    getQueryClient(),
  );
  const normalizedName = normalizeCultivarName(name);
  const linkedFlower =
    reference && !linkedIds?.has(reference) ? search.data?.[0] : undefined;
  const canKeepName =
    !reference &&
    name.length > 0 &&
    query === name &&
    (name.length < 3 ||
      (search.isSuccess &&
        !search.isFetching &&
        !search.data.some(
          (flower) => flower.normalizedName === normalizedName,
        )));

  function resetSearch() {
    if (reference) clearFlowerLink();
    updateQuery.cancel();
    setInput("");
    setExample(false);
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
                if (reference) clearFlowerLink();
                setInput(event.target.value);
                setExample(false);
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
      {showExamples && !disabled && !name ? (
        <PlaygroundExamples
          onSelect={(flower) => onSelect(flower, true)}
          onSearch={(name) => {
            setExample(true);
            updateQuery.cancel();
            setInput(name);
            setQuery(name);
            inputRef.current?.focus();
          }}
        />
      ) : null}
      <div
        aria-live="polite"
        className="flex flex-wrap items-center gap-2 empty:hidden"
      >
        {!name ? null : !reference && name.length < 3 ? (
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
          <p className="text-muted-foreground text-sm">
            {reference
              ? "Could not verify this flower. Search by name."
              : "No matches. Try another name."}
          </p>
        ) : null}
        {onAddUnlinked && canKeepName ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            aria-description={`Use the name “${name}”.`}
            disabled={disabled}
            onClick={() => {
              onAddUnlinked(name, example);
              resetSearch();
            }}
          >
            Add without a cultivar link
          </Button>
        ) : null}
      </div>
      {current && !search.isFetching && search.data?.length ? (
        <div
          ref={resultsRef}
          className="grid gap-2 sm:grid-cols-2"
          role="group"
          aria-label="Cultivar results"
          onKeyDown={(event) => {
            if (event.target instanceof HTMLInputElement) return;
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
          {linkedFlower ? (
            <LinkedFlowerForm
              key={linkedFlower.cultivarReferenceId}
              cultivar={linkedFlower}
              disabled={disabled}
              onAdd={(price) => {
                onSelect(linkedFlower, false, price);
                resetSearch();
              }}
            />
          ) : (
            <>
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
                    onSelect(cultivar, example);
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
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
