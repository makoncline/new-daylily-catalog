"use client";

import { Suspense, useId, useState } from "react";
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
import {
  pastedColumns,
  readPastedColumns,
} from "../_lib/temp-list-sheet-source";
import { TempListCultivarSearch } from "./temp-list-cultivar-search";
import { TempListSpreadsheetInput } from "./temp-list-spreadsheet-input";

export function TempListInput({
  disabled: blocked,
  checking = false,
  sheetNeedsReview = false,
  remaining,
  reviewing,
  hasCatalog,
  draft,
  onAdd,
  onSelect,
  onAddUnlinked,
  linkedIds,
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
  onSelect: (cultivar: CultivarMatchCandidate, example?: boolean) => void;
  onAddUnlinked: (name: string, example?: boolean) => void;
  linkedIds: ReadonlySet<string>;
}) {
  const namesId = useId();
  const errorId = `${namesId}-error`;
  const { names } = draft;
  const [reading, setReading] = useState(false);
  const [pasteProblem, setPasteProblem] = useState<string | null>(null);
  const disabled = blocked || reading;
  const columns = pastedColumns(names);
  const prices = Array.isArray(columns) ? columns : null;
  const pasted = draft.sheet?.workbook.source === "manual";
  const entries = (typeof columns === "string" ? "" : names)
    .split(/\r\n|\n|\r/)
    .map((name) => name.trim())
    .filter(Boolean);
  const invalidName = entries
    .map((name) => tempListingInputSchema.shape.name.safeParse(name))
    .find((result) => !result.success);
  const reviewWarning =
    "Finish or clear the current review before pasting columns.";
  const sheetWarning = pasted
    ? "Select Undo paste on Upload file to edit the pasted cells."
    : "Remove the open spreadsheet on Upload file before using these columns.";
  const inputError =
    pasteProblem ??
    (columns && reviewing ? reviewWarning : null) ??
    (columns && draft.sheet ? sheetWarning : null) ??
    (entries.length > remaining
      ? catalogCapacityMessage(remaining)
      : invalidName?.error?.issues[0]?.message);
  const pasteError =
    inputError ??
    (prices?.some(
      (row) =>
        row.warning !== null ||
        !tempListingInputSchema.shape.price.safeParse(row.price).success,
    )
      ? "Check the dollar amounts. Use one price per line, as in $12.50. Only SF, DF, single fan or double fan can follow the price."
      : null);

  function checkNames() {
    void onAdd({ listings: entries.map(createTempListing) });
  }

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
          <Suspense fallback={<div className="bg-muted min-h-12 rounded-lg" />}>
            <TempListCultivarSearch
              disabled={disabled || remaining === 0}
              onSelect={onSelect}
              onAddUnlinked={onAddUnlinked}
              showExamples={
                !hasCatalog && !reviewing && !draft.sheet && !names.trim()
              }
              linkedIds={linkedIds}
            />
          </Suspense>
        </TabsContent>
        <TabsContent value="paste" className="mt-4 max-w-3xl">
          <form
            className="flex flex-col items-start gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (disabled || pasteError || !remaining) return;
              if (prices) {
                void onAdd({
                  listings: prices.map(({ name, price, description }) => ({
                    ...createTempListing(name),
                    price,
                    description,
                  })),
                });
              } else if (typeof columns === "string") {
                try {
                  const sheet = readPastedColumns(names, columns);
                  onDraftChange({ input: "spreadsheet", sheet });
                } catch (error) {
                  setPasteProblem(
                    error instanceof Error
                      ? error.message
                      : "Check the pasted columns.",
                  );
                }
              } else if (entries.length) {
                checkNames();
              }
            }}
          >
            <p className="text-muted-foreground text-sm">
              {reviewing
                ? "Changing the names starts a new review."
                : "Paste one name per line, with or without prices. You can also paste spreadsheet rows."}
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
                  placeholder={"Stella de Oro $8\nHappy Returns $12.50"}
                  value={names}
                  maxLength={1_005_000}
                  disabled={disabled}
                  readOnly={pasted}
                  onPaste={(event) => {
                    const text = event.clipboardData.getData("text/plain");
                    const { selectionStart, selectionEnd, maxLength } =
                      event.currentTarget;
                    if (
                      text.length +
                        names.length -
                        (selectionEnd - selectionStart) >
                      maxLength
                    ) {
                      event.preventDefault();
                      setPasteProblem(
                        "Paste fewer rows or upload the spreadsheet.",
                      );
                    }
                  }}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (reviewing && pastedColumns(value)) {
                      setPasteProblem(reviewWarning);
                      return;
                    }
                    setPasteProblem(null);
                    onDraftChange({ names: value });
                  }}
                />
              </Field>
            </FieldGroup>

            {pasteError ? (
              <FieldError id={errorId}>{pasteError}</FieldError>
            ) : prices?.some((row) => row.description) ? (
              <p role="status" className="text-muted-foreground text-sm">
                Select “Check names and prices” to include fan sizes in the
                descriptions buyers see.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={
                  disabled ||
                  remaining === 0 ||
                  (!columns && !entries.length) ||
                  Boolean(pasteError)
                }
              >
                {checking
                  ? "Checking…"
                  : prices
                    ? "Check names and prices"
                    : columns
                      ? "Use these columns"
                      : "Check names"}
              </Button>
              {prices && !inputError && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled}
                  onClick={checkNames}
                >
                  Use full names
                </Button>
              )}
              {!columns && entries.length > 0 && !pasteError && (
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
            key={pasted ? "paste" : "file"}
            disabled={disabled || remaining === 0}
            checking={checking}
            reading={reading}
            setReading={setReading}
            remaining={remaining}
            reviewing={reviewing}
            sheetDraft={draft.sheet}
            onSheetChange={(sheet) =>
              onDraftChange(
                !sheet && pasted ? { input: "paste", sheet } : { sheet },
              )
            }
            onAdd={sheetNeedsReview ? undefined : onAdd}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}
