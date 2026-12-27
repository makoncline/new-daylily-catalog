"use client";

import styles from "../playground.module.css";
import { useId, useState } from "react";
import { FileUp } from "lucide-react";
import { countTempSheetRows } from "../_lib/temp-list-values";
import { useDropzone } from "react-dropzone";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cellToText, type ParsedSpreadsheet } from "@/lib/catalog-importer";
import {
  MAX_CATALOG_IMPORT_FILE_BYTES,
  parseCatalogImportFile,
} from "@/lib/catalog-importer-file";
import type { CatalogSpreadsheetInput } from "../_lib/catalog-input";
import { cn } from "@/lib/utils";
import {
  catalogCapacityMessage,
  TEMP_LIST_CULTIVAR_HEADERS,
  type TempInputBatch,
} from "../_lib/temp-list";
import {
  dashboardListExample,
  findFanSizeColumn,
  findSoldOutRows,
  getTempSheetColumns,
  getTempPriceColumns,
  isTempListExport,
  readTempListSheet,
  selectTempSheet,
  suggestTempColumnMapping,
} from "../_lib/temp-list-spreadsheet";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const FIELDS = [
  { key: "title", label: "Cultivar name" },
  { key: "price", label: "Price" },
  { key: "description", label: "Description" },
  { key: "privateNote", label: "Private note" },
  { key: "lists", label: "Lists" },
  { key: "cultivarReferenceId", label: "Cultivar ID" },
] as const;

export function TempListSpreadsheetInput({
  disabled,
  checking = false,
  remaining,
  reviewing,
  sheetDraft,
  reading,
  setReading,
  onAdd,
  onSheetChange,
}: {
  disabled: boolean;
  checking?: boolean;
  remaining: number;
  reviewing: boolean;
  sheetDraft: CatalogSpreadsheetInput | null;
  reading: boolean;
  setReading: (reading: boolean) => void;
  onSheetChange: (sheet: CatalogSpreadsheetInput | null) => void;
  onAdd?: (batch: TempInputBatch) => Promise<boolean>;
}) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const workbook = sheetDraft?.workbook;
  const sheetIndex = sheetDraft?.index ?? 0;
  const header = sheetDraft?.header ?? null;
  const mapping = sheetDraft?.mapping;
  const [error, setError] = useState<string | null>(null);
  const sheet = workbook?.sheets[sheetIndex];
  const dataRows = sheet?.rows.slice((header ?? -1) + 1) ?? [];
  const sourceColumns = sheet ? getTempSheetColumns(sheet, header) : [];
  const exported = isTempListExport(sourceColumns);
  const fanSize =
    sheet && mapping ? findFanSizeColumn(sheet, header, mapping) : null;
  const listExample =
    sheet && mapping && dashboardListExample(sheet, header, mapping.lists);
  const needsListChoice = Boolean(listExample && !sheetDraft?.listSeparator);
  const columns = sourceColumns
    .filter(
      ({ label }) =>
        !exported ||
        (label !== "Cultivar URL" &&
          !TEMP_LIST_CULTIVAR_HEADERS.some((header) => header === label)),
    )
    .map((column) => ({
      ...column,
      sample: cellToText(
        dataRows.find((row) => cellToText(row[column.index]))?.[column.index],
      ),
      field:
        FIELDS.find(({ key }) => mapping?.[key] === column.index)?.key ??
        (column.index === fanSize && mapping?.fanSize === fanSize
          ? "fanSize"
          : "extra"),
    }));
  const prices = sheet ? getTempPriceColumns(sheet, header).choices : [];
  const priceChoices = columns.filter(
    ({ index, field }) =>
      (field === "extra" || field === "price") && prices.includes(index),
  );
  const needsPriceChoice =
    priceChoices.length > 0 &&
    mapping?.price == null &&
    !sheetDraft?.omitPrices;
  const soldOut =
    sheet && mapping ? findSoldOutRows(sheet, header, mapping) : undefined;
  const skipRows = sheetDraft?.includeSoldOut ? undefined : soldOut;
  const skippedLabel =
    skipRows?.size === 1
      ? `Row ${Array.from(skipRows)[0]! + 1}`
      : "Skipped rows";
  const rowCount =
    dataRows.filter((row) => row.some((cell) => cellToText(cell))).length -
    (skipRows?.size ?? 0);
  const busy = disabled || reading;
  const mappingHelp = !onAdd
    ? "Check the cultivar name column before matching."
    : rowCount === 0
      ? skipRows?.size
        ? "All rows are marked sold out."
        : "No rows to check. Check the sheet and header row."
      : mapping?.title == null
        ? "Choose “Cultivar name” for the column with flower names."
        : null;
  const capacityError =
    rowCount > remaining
      ? `This sheet has ${rowCount.toLocaleString("en-US")} ${rowCount === 1 ? "row" : "rows"}. ${remaining <= 100 ? "Choose a smaller sheet or remove flowers from your catalog." : catalogCapacityMessage(remaining)}`
      : null;

  function selectSheet(next: ParsedSpreadsheet, index: number) {
    onSheetChange(selectTempSheet(next, index));
    setError(null);
  }

  async function loadFile(file: File) {
    setReading(true);
    setError(null);
    try {
      const next = await parseCatalogImportFile(file, {
        countRows: countTempSheetRows,
      });
      selectSheet(next, 0);
    } catch (failure) {
      const message =
        failure instanceof Error
          ? failure.message
          : "Could not read this file.";
      setError(file.name + ": " + message);
    } finally {
      setReading(false);
    }
  }

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    accept: {
      "text/csv": [".csv"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
    },
    maxFiles: 1,
    multiple: false,
    maxSize: MAX_CATALOG_IMPORT_FILE_BYTES,
    disabled: busy,
    onDropRejected: () => {
      setError("Choose one CSV or XLSX file, no larger than 10 MB.");
    },
    onDropAccepted: ([file]) => {
      if (file) void loadFile(file);
    },
  });

  async function addSheet() {
    if (
      !onAdd ||
      !sheet ||
      !mapping ||
      busy ||
      !rowCount ||
      needsListChoice ||
      needsPriceChoice
    )
      return;
    setError(null);
    try {
      const batch = readTempListSheet(sheet, header, mapping, {
        splitCommas: Boolean(
          listExample && sheetDraft?.listSeparator === "comma",
        ),
        skipRows,
      });
      const count = batch.listings.length + (batch.issues?.length ?? 0);
      if (!count) throw new Error("There are no named entries in this sheet.");
      if (count > remaining) throw new Error(catalogCapacityMessage(remaining));
      await onAdd(batch);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not add this sheet.",
      );
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <input {...getInputProps()} />
      {workbook && sheet ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 font-medium break-all">
              {workbook.fileName}
              {workbook.sheets.length === 1 &&
                /\.xlsx$/i.test(workbook.fileName) && (
                  <span className="text-muted-foreground ml-2">
                    {sheet.name}
                  </span>
                )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" disabled={busy} onClick={open}>
                Choose another file
              </Button>
              {!reviewing ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={reading || checking}
                  onClick={() => {
                    onSheetChange(null);
                    setError(null);
                  }}
                >
                  {workbook.source === "manual" ? "Undo paste" : "Remove file"}
                </Button>
              ) : null}
            </div>
          </div>
          {reviewing && (
            <p className="text-muted-foreground text-sm">
              Changing the file or columns starts a new review.
            </p>
          )}
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              {workbook.sheets.length > 1 ? (
                <Field>
                  <FieldLabel htmlFor={`${inputId}-sheet`}>Sheet</FieldLabel>
                  <Select
                    value={String(sheetIndex)}
                    disabled={busy}
                    onValueChange={(value) =>
                      selectSheet(workbook, Number(value))
                    }
                  >
                    <SelectTrigger id={`${inputId}-sheet`} aria-label="Sheet">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {workbook.sheets.map((item, index) => (
                          <SelectItem key={index} value={String(index)}>
                            {item.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor={`${inputId}-header`}>
                  Header row
                </FieldLabel>
                <Select
                  value={header === null ? "none" : String(header)}
                  disabled={busy}
                  onValueChange={(value) => {
                    const next = value === "none" ? null : Number(value);
                    onSheetChange({
                      workbook,
                      index: sheetIndex,
                      header: next,
                      mapping: suggestTempColumnMapping(sheet, next),
                    });
                    setError(null);
                  }}
                >
                  <SelectTrigger
                    id={`${inputId}-header`}
                    aria-label="Header row"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="none">No header row</SelectItem>
                      {sheet.rows.map((_, index) => (
                        <SelectItem key={index} value={String(index)}>
                          Row {index + 1}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </FieldGroup>

          <Table
            aria-label="Column mapping"
            className="table-fixed"
            containerClassName={`${styles.reviewTable} max-h-80 scroll-pt-12`}
          >
            <TableHeader className="sticky top-0 z-10">
              <TableRow>
                <TableHead>
                  <div className="bg-secondary -mx-2 grid min-h-10 items-center gap-3 px-2 sm:grid-cols-2">
                    <span>Your column</span>
                    <span className="hidden sm:block">Example</span>
                  </div>
                </TableHead>
                <TableHead className="w-44 sm:w-56">
                  <div className="bg-secondary -mx-2 flex min-h-10 items-center px-2">
                    Use as
                  </div>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {columns.map(({ index, label, sample, field }) => (
                <TableRow key={index}>
                  <TableCell>
                    <div className="grid items-center gap-0.5 sm:grid-cols-2 sm:gap-3">
                      <span className="font-medium wrap-anywhere">{label}</span>
                      <span
                        className="text-muted-foreground truncate"
                        title={sample}
                      >
                        {sample || "Empty"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Select
                      disabled={busy}
                      value={field}
                      onValueChange={(value) => {
                        if (!sheetDraft) return;
                        const next = { ...sheetDraft.mapping };
                        for (const { key } of FIELDS)
                          if (next[key] === index) next[key] = null;
                        const field = FIELDS.find(({ key }) => key === value);
                        if (field) next[field.key] = index;
                        if (index === fanSize)
                          next.fanSize = value === "fanSize" ? index : null;
                        onSheetChange({
                          ...sheetDraft,
                          mapping: next,
                          omitPrices:
                            next.price !== mapping?.price
                              ? false
                              : sheetDraft.omitPrices,
                        });
                        setError(null);
                      }}
                    >
                      <SelectTrigger aria-label={`Map ${label}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="extra">Download only</SelectItem>
                          {index === fanSize && (
                            <SelectItem value="fanSize">
                              Add to description
                            </SelectItem>
                          )}
                          {FIELDS.map(({ key, label }) => (
                            <SelectItem key={key} value={key}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {priceChoices.length > 0 &&
          sheetDraft &&
          (mapping?.price == null ||
            priceChoices.some(({ index }) => index === mapping.price)) ? (
            <Field>
              <FieldTitle id={`${inputId}-price`}>
                Which price should buyers see?
              </FieldTitle>
              <RadioGroup
                className="gap-0"
                aria-labelledby={`${inputId}-price`}
                value={
                  mapping?.price != null
                    ? String(mapping.price)
                    : sheetDraft.omitPrices
                      ? "none"
                      : ""
                }
                disabled={busy}
                onValueChange={(value) => {
                  onSheetChange({
                    ...sheetDraft,
                    mapping: {
                      ...sheetDraft.mapping,
                      price: value === "none" ? null : Number(value),
                    },
                    omitPrices: value === "none",
                  });
                  setError(null);
                }}
              >
                {priceChoices.map(({ index, label, sample }) => (
                  <FieldLabel
                    key={index}
                    className="min-h-11 w-full cursor-pointer items-center"
                  >
                    <RadioGroupItem value={String(index)} />
                    <span className="wrap-anywhere">{label}</span>
                    {sample ? (
                      <span className="text-muted-foreground truncate">
                        {sample}
                      </span>
                    ) : null}
                  </FieldLabel>
                ))}
                <FieldLabel className="min-h-11 w-full cursor-pointer items-center">
                  <RadioGroupItem value="none" />
                  No prices
                </FieldLabel>
              </RadioGroup>
            </Field>
          ) : null}
          {listExample && sheetDraft ? (
            <Field>
              <FieldTitle id={inputId}>
                How should we read the Lists column?
              </FieldTitle>
              <p className="text-muted-foreground text-sm wrap-anywhere">
                “{listExample}” could mean one list or several. Your choice
                applies to all rows.
              </p>
              <RadioGroup
                className="gap-0"
                aria-labelledby={inputId}
                value={sheetDraft.listSeparator ?? ""}
                disabled={busy}
                onValueChange={(value) => {
                  if (value !== "comma" && value !== "newline") return;
                  onSheetChange({ ...sheetDraft, listSeparator: value });
                }}
              >
                <FieldLabel className="min-h-11 w-full cursor-pointer items-center">
                  <RadioGroupItem value="comma" />
                  Separate lists at commas
                </FieldLabel>
                <FieldLabel className="min-h-11 w-full cursor-pointer items-center">
                  <RadioGroupItem value="newline" />
                  Keep commas in list names
                </FieldLabel>
              </RadioGroup>
            </Field>
          ) : null}
          {columns.some(({ field }) => field === "extra") ? (
            <p className="text-muted-foreground text-sm">
              {fanSize !== null && mapping?.fanSize !== fanSize
                ? "To show fan sizes on cards, choose “Add to description” for Fan size."
                : "“Download only” keeps the column in your spreadsheet without showing it on the cards."}
            </p>
          ) : null}
          {sheetDraft && soldOut?.size ? (
            <FieldLabel htmlFor={`${inputId}-stock`}>
              <Field orientation="horizontal">
                <Checkbox
                  id={`${inputId}-stock`}
                  checked={!sheetDraft.includeSoldOut}
                  aria-labelledby={`${inputId}-stock-label`}
                  aria-describedby={`${inputId}-stock-description`}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    onSheetChange({
                      ...sheetDraft,
                      includeSoldOut: checked === false,
                    })
                  }
                />
                <FieldContent>
                  <FieldTitle id={`${inputId}-stock-label`}>
                    Skip {soldOut.size} sold-out{" "}
                    {soldOut.size === 1 ? "row" : "rows"}
                  </FieldTitle>
                  <FieldDescription id={`${inputId}-stock-description`}>
                    {sheetDraft.includeSoldOut
                      ? "Buyers can request these flowers if you publish them."
                      : `${skippedLabel} won’t be added or downloaded.`}
                  </FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              disabled={
                busy ||
                needsListChoice ||
                needsPriceChoice ||
                Boolean(mappingHelp ?? capacityError)
              }
              onClick={() => void addSheet()}
            >
              {checking ? "Checking…" : reading ? "Reading…" : "Check names"}
            </Button>
            <p
              role="status"
              aria-label="Spreadsheet summary"
              className="text-muted-foreground text-sm"
            >
              {mappingHelp ??
                (capacityError || needsPriceChoice || needsListChoice
                  ? null
                  : `${rowCount} ${rowCount === 1 ? "row" : "rows"} ready to check`)}
            </p>
          </div>
        </>
      ) : (
        <div
          {...getRootProps({
            role: "button",
            "aria-label": "Upload spreadsheet",
            "aria-disabled": busy,
            "aria-describedby": error ? errorId : undefined,
            className: cn(
              "text-foreground focus-visible:outline-ring flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-2",
              isDragActive
                ? "border-foreground bg-accent"
                : "border-foreground/30 bg-white hover:border-foreground/60 hover:bg-secondary",
              busy ? "cursor-default" : "cursor-pointer",
            ),
          })}
        >
          <FileUp aria-hidden="true" className="size-6" />
          <p className="font-medium">
            {reading
              ? "Reading spreadsheet…"
              : isDragActive
                ? "Drop the file here"
                : "Drop a spreadsheet here, or choose a file"}
          </p>
          <p className="text-muted-foreground text-sm">
            CSV or XLSX · Up to 5,000 flowers · 10 MB maximum
          </p>
        </div>
      )}
      {!workbook ? (
        <p className="text-muted-foreground max-w-3xl text-sm">
          One column of flower names is enough. You can add prices later.
        </p>
      ) : null}
      {error || capacityError ? (
        <FieldError id={errorId}>{error ?? capacityError}</FieldError>
      ) : null}
    </div>
  );
}
