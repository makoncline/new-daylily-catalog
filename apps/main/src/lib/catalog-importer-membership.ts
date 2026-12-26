import { z } from "zod";

export const CATALOG_IMPORTER_ENTRY_SOURCE = "catalog_importer";
export const CATALOG_IMPORTER_RETURN_PATH = "/catalog-importer";
export const PLAYGROUND_RETURN_PATH = "/playground";
export const CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH = "/dashboard/imports";

export const catalogImporterImportIdSchema = z.string().trim().min(1).max(100);

export const catalogImporterReturnPathSchema = z.enum([
  CATALOG_IMPORTER_RETURN_PATH,
  PLAYGROUND_RETURN_PATH,
]);

export type CatalogImporterReturnPath = z.infer<
  typeof catalogImporterReturnPathSchema
>;

export function parseCatalogImporterReturnPath(
  value: unknown,
): CatalogImporterReturnPath {
  return (
    catalogImporterReturnPathSchema.safeParse(value).data ??
    CATALOG_IMPORTER_RETURN_PATH
  );
}

export function getCatalogImporterCheckoutPath(
  importId: string | undefined,
  returnTo: CatalogImporterReturnPath = CATALOG_IMPORTER_RETURN_PATH,
) {
  const validatedImportId =
    catalogImporterImportIdSchema.safeParse(importId).data;
  if (!validatedImportId) {
    return null;
  }

  const returnParam =
    returnTo === PLAYGROUND_RETURN_PATH
      ? `&return_to=${encodeURIComponent(returnTo)}`
      : "";

  return `/catalog-importer/checkout?import_id=${encodeURIComponent(
    validatedImportId,
  )}${returnParam}`;
}

export const catalogImporterCheckoutSourceSchema = z
  .object({
    importId: catalogImporterImportIdSchema,
    entrySource: z.literal(CATALOG_IMPORTER_ENTRY_SOURCE),
    returnTo: catalogImporterReturnPathSchema,
  })
  .strict();

export type CatalogImporterCheckoutSource = z.infer<
  typeof catalogImporterCheckoutSourceSchema
>;

export function createCatalogImporterCheckoutSource(
  importId: string,
  returnTo: CatalogImporterReturnPath = CATALOG_IMPORTER_RETURN_PATH,
): CatalogImporterCheckoutSource {
  return catalogImporterCheckoutSourceSchema.parse({
    importId,
    entrySource: CATALOG_IMPORTER_ENTRY_SOURCE,
    returnTo,
  });
}

export const catalogImporterViewerStateSchema = z.enum([
  "anonymous",
  "signed_in_nonpro",
  "pro",
]);

export type CatalogImporterViewerState = z.infer<
  typeof catalogImporterViewerStateSchema
>;

export const catalogImporterViewerResponseSchema = z
  .object({
    viewerState: catalogImporterViewerStateSchema,
  })
  .strict();

export type CatalogImporterViewerResolution =
  | { status: "checking" }
  | { status: "unavailable" }
  | {
      status: "ready";
      viewerState: CatalogImporterViewerState;
    };
