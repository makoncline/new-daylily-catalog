"use client";

import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  usesPrivateNoteAsTitle,
  type CatalogColumnMapping,
  type SpreadsheetSheet,
} from "@/lib/catalog-importer";

export function usePrivateColumnReview(
  mapping: CatalogColumnMapping | undefined,
  sheet: SpreadsheetSheet | null | undefined,
  headerRowIndex: number | null | undefined,
) {
  const [confirmed, setConfirmed] = useState<CatalogColumnMapping>();
  if (
    !mapping ||
    mapping === confirmed ||
    !usesPrivateNoteAsTitle(mapping, sheet, headerRowIndex)
  ) {
    return null;
  }

  return (
    <Alert>
      <AlertTitle>Check the cultivar name column</AlertTitle>
      <AlertDescription>
        <div className="space-y-3">
          <p>
            The cultivar name column may contain private notes. Matching will
            use these values as names. Printed cards and public listings can
            show them.
          </p>
          <p>
            Copy any review edits you want to keep. Choose the correct cultivar
            name column to start a new review. Only keep the current column if
            its names are safe to share.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setConfirmed(mapping)}
          >
            Use private notes as names
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
