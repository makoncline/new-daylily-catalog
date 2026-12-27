import { z } from "zod";
import { withSubscribeSuccessSyncedParam } from "@/lib/utils/safe-redirect";

export const CATALOG_IMPORTER_ENTRY_SOURCE = "catalog_importer";
export const CATALOG_IMPORTER_RETURN_PATH = "/catalog-importer";
export const PLAYGROUND_RETURN_PATH = "/playground";
export const CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH = "/dashboard/imports";

export const catalogImporterImportIdSchema = z.string().trim().min(1).max(100);

export function getCatalogImporterMembershipPath(importId: string) {
  return `${CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH}?import_id=${encodeURIComponent(importId)}`;
}

export function getCatalogImporterMembershipCheckPath(destination: string) {
  return `/subscribe/success?redirect=${encodeURIComponent(destination)}`;
}

export function getImportSignInDestination(value: unknown, baseUrl: string) {
  const fallback = "/dashboard";
  if (typeof value !== "string") return fallback;
  const url = URL.parse(value, baseUrl);
  if (url?.origin !== new URL(baseUrl).origin) return fallback;

  if (url.pathname === PLAYGROUND_RETURN_PATH && !url.search && !url.hash)
    return PLAYGROUND_RETURN_PATH;
  const checking = url.pathname === "/subscribe/success";
  const destination = checking
    ? url.searchParams.get("redirect")
    : url.pathname + url.search;
  if (!destination) return fallback;
  if (destination !== CATALOG_IMPORTER_MEMBERSHIP_RETURN_PATH) {
    const id = catalogImporterImportIdSchema.safeParse(
      URL.parse(destination, baseUrl)?.searchParams.get("import_id"),
    ).data;
    if (!id) return fallback;
    const path = getCatalogImporterMembershipPath(id);
    if (
      destination !== path &&
      destination !== withSubscribeSuccessSyncedParam(path)
    )
      return fallback;
  }
  return checking
    ? getCatalogImporterMembershipCheckPath(destination)
    : destination;
}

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
    membershipConfirmed: z.literal(false).optional(),
    account: z
      .strictObject({
        id: z.string().min(1).nullable(),
        clerkUserId: z.string().min(1),
      })
      .optional(),
  })
  .strict();

export type CatalogImporterViewerResolution =
  | { status: "checking" }
  | { status: "unavailable" }
  | {
      status: "ready";
      viewerState: CatalogImporterViewerState;
    };
