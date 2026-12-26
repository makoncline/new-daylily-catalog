"use client";

import { useId } from "react";
import { ClipboardList, FileSpreadsheet, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import {
  createTempListing,
  tempListingInputSchema,
  catalogCapacityMessage,
  type TempInputBatch,
} from "../_lib/temp-list";
import type { CatalogInputDraft } from "../_lib/catalog-input";
import { TempListCultivarSearch } from "./temp-list-cultivar-search";
import { TempListSpreadsheetInput } from "./temp-list-spreadsheet-input";

export function TempListInput({
  disabled,
  checking = false,
  sheetNeedsReview = false,
  remaining,
  reviewing,
  hasCatalog,
  draft,
  onAdd,
  onSelect,
  onAddUnlinked,
  onAddExamples,
  linkedIds,
  onSourceChange,
  onDraftChange,
}: {
  disabled: boolean;
  checking?: boolean;
  sheetNeedsReview?: boolean;
  remaining: number;
  reviewing: boolean;
  hasCatalog: boolean;
  draft: CatalogInputDraft;
  onDraftChange: (change: Partial<CatalogInputDraft>) => void;
  onAdd: (batch: TempInputBatch) => Promise<boolean>;
  onSelect: (cultivar: CultivarMatchCandidate) => void;
  onAddUnlinked: (name: string) => void;
  onAddExamples?: (flowers: CultivarMatchCandidate[]) => void;
  linkedIds: ReadonlySet<string>;
  onSourceChange: () => void;
}) {
  const namesId = useId();
  const errorId = `${namesId}-error`;
  const { names } = draft;
  const entries = names
    .split(/\r\n|\n|\r/)
    .map((name) => name.trim())
    .filter(Boolean);
  const invalidName = entries
    .map((name) => tempListingInputSchema.shape.name.safeParse(name))
    .find((result) => !result.success);
  const pasteError = names.includes("\t")
    ? "This looks like several columns. Upload the spreadsheet to keep all its data."
    : entries.length > remaining
      ? catalogCapacityMessage(remaining)
      : (invalidName?.error?.issues[0]?.message ?? null);

  return (
    <section
      className="flex min-w-0 flex-col gap-5"
      aria-label="Add flowers"
      aria-busy={checking}
    >
      {remaining <= 100 && !(draft.input === "paste" && pasteError) && (
        <p role="status" className="text-muted-foreground text-sm">
          {catalogCapacityMessage(remaining)}
        </p>
      )}
      <Tabs
        className={
          hasCatalog && draft.input === "single"
            ? "lg:flex lg:items-start"
            : undefined
        }
        value={draft.input}
        onValueChange={(input) => {
          if (
            input === "single" ||
            input === "paste" ||
            input === "spreadsheet"
          )
            onDraftChange({ input });
        }}
      >
        <TabsList
          aria-label="Input type"
          className="grid h-auto w-full grid-cols-3 sm:w-fit [&>button]:min-h-10 [&>button]:min-w-0"
        >
          <TabsTrigger value="single" disabled={disabled}>
            <Search
              aria-hidden="true"
              className="mr-2 hidden size-4 sm:block"
            />
            Search
          </TabsTrigger>
          <TabsTrigger value="paste" disabled={disabled}>
            <ClipboardList
              aria-hidden="true"
              className="mr-2 hidden size-4 sm:block"
            />
            Paste names
          </TabsTrigger>
          <TabsTrigger value="spreadsheet" disabled={disabled}>
            <FileSpreadsheet
              aria-hidden="true"
              className="mr-2 hidden size-4 sm:block"
            />
            Upload file
          </TabsTrigger>
        </TabsList>
        <TabsContent
          value="single"
          className={
            hasCatalog ? "mt-3 min-w-0 flex-1 lg:mt-0 lg:ml-4" : "mt-3"
          }
        >
          <TempListCultivarSearch
            disabled={disabled || remaining === 0}
            onSelect={onSelect}
            onAddUnlinked={onAddUnlinked}
            onAddExamples={onAddExamples}
            linkedIds={linkedIds}
          />
        </TabsContent>
        <TabsContent value="paste" className="mt-4 max-w-3xl">
          <form
            className="flex flex-col items-start gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (disabled || pasteError || !entries.length) return;
              void onAdd({ listings: entries.map(createTempListing) });
            }}
          >
            <p className="text-muted-foreground text-sm">
              {reviewing
                ? "Changing the names starts a new review."
                : "Enter one name per line."}
            </p>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={namesId} className="sr-only">
                  Cultivar names
                </FieldLabel>

                <Textarea
                  id={namesId}
                  aria-invalid={Boolean(pasteError)}
                  aria-describedby={pasteError ? errorId : undefined}
                  aria-label="Cultivar names"
                  className="min-h-40"
                  placeholder={
                    "One name per line\nStella de Oro\nHappy Returns"
                  }
                  value={names}
                  maxLength={1_005_000}
                  disabled={disabled}
                  onChange={(event) => {
                    onSourceChange();
                    onDraftChange({ names: event.target.value });
                  }}
                />
              </Field>
            </FieldGroup>

            {pasteError ? (
              <FieldError id={errorId}>{pasteError}</FieldError>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={
                  disabled ||
                  remaining === 0 ||
                  !entries.length ||
                  Boolean(pasteError)
                }
              >
                {checking ? "Checking…" : "Check names"}
              </Button>
              {entries.length > 0 && !pasteError && (
                <p role="status" className="text-muted-foreground text-sm">
                  {entries.length} {entries.length === 1 ? "name" : "names"} to
                  check
                </p>
              )}
            </div>
          </form>
        </TabsContent>
        <TabsContent
          value="spreadsheet"
          forceMount
          className="mt-4 data-[state=inactive]:hidden"
        >
          <TempListSpreadsheetInput
            disabled={disabled || remaining === 0}
            checking={checking}
            remaining={remaining}
            reviewing={reviewing}
            sheetDraft={draft.sheet}
            onSheetChange={(sheet) => onDraftChange({ sheet })}
            onAdd={sheetNeedsReview ? undefined : onAdd}
            onSourceChange={onSourceChange}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}
