import { normalizeCultivarName } from "@/lib/utils/cultivar-utils";
import {
  prepareCatalogImportListing,
  type CatalogImportPreparedListing,
  type CatalogImportRow,
} from "@/lib/catalog-importer";

export type CatalogImportComparableListing = CatalogImportPreparedListing;

export interface CatalogImportExistingListing
  extends CatalogImportComparableListing {
  id: string;
}

export interface PendingImportRow {
  rowId: string;
  expectedListingId?: string;
}

export function getSavedImportRowIds(
  pending: PendingImportRow[],
  listings: (CatalogImportExistingListing & { sourceRowId: string | null })[],
  list: { listings: { id: string }[] } | null,
  rows: CatalogImportRow[] | null,
) {
  const members = list && new Set(list.listings.map(({ id }) => id));
  const bySource = new Map(listings.map((row) => [row.sourceRowId, row.id]));
  const savedIds = new Set(listings.map(({ id }) => id));
  const byId = new Map(rows?.map((row) => [row.id, row]));
  const byName = new Map<string | null, CatalogImportExistingListing[]>();
  for (const listing of listings) {
    if (members && !members.has(listing.id)) continue;
    const name = normalizeCultivarName(listing.title);
    const group = byName.get(name) ?? [];
    group.push(listing);
    byName.set(name, group);
  }
  const saved = new Set<string>();
  for (const { rowId, expectedListingId } of pending) {
    const id = expectedListingId ?? bySource.get(rowId);
    if (id) {
      if (savedIds.has(id) && (!members || members.has(id))) saved.add(rowId);
      continue;
    }
    // A concurrent exact match can be reused without an import key.
    const row = byId.get(rowId);
    if (!row || row.duplicateAccepted) continue;
    const incoming = prepareCatalogImportListing(row);
    const candidates = byName.get(normalizeCultivarName(incoming.title));
    if (
      candidates &&
      getCatalogImportExistingListingMatch(incoming, candidates).kind ===
        "exact"
    )
      saved.add(rowId);
  }
  return saved;
}

export type CatalogImportExistingListingMatch =
  | { kind: "none"; listings: [] }
  | {
      kind: "exact" | "possible";
      listings: CatalogImportExistingListing[];
    };

function normalizeText(value: string | null) {
  return value?.trim() ?? "";
}

function sameIdentity(
  incoming: CatalogImportComparableListing,
  existing: CatalogImportExistingListing,
) {
  if (incoming.cultivarReferenceId && existing.cultivarReferenceId) {
    return incoming.cultivarReferenceId === existing.cultivarReferenceId;
  }

  const incomingName = normalizeCultivarName(incoming.title);
  return (
    (incomingName?.length ?? 0) > 0 &&
    incomingName === normalizeCultivarName(existing.title)
  );
}

export function getCatalogImportExistingListingDifferences(
  incoming: CatalogImportComparableListing,
  existing: CatalogImportExistingListing,
) {
  const differences: string[] = [];

  if (
    normalizeCultivarName(incoming.title) !==
    normalizeCultivarName(existing.title)
  ) {
    differences.push("name");
  }
  if (incoming.cultivarReferenceId !== existing.cultivarReferenceId) {
    differences.push("cultivar link");
  }
  if (incoming.price !== existing.price) {
    differences.push("price");
  }
  if (
    normalizeText(incoming.description) !== normalizeText(existing.description)
  ) {
    differences.push("description");
  }
  if (
    normalizeText(incoming.privateNote) !== normalizeText(existing.privateNote)
  ) {
    differences.push("private note");
  }

  return differences;
}

export function getCatalogImportExistingListingMatch(
  incoming: CatalogImportComparableListing,
  existingListings: CatalogImportExistingListing[],
): CatalogImportExistingListingMatch {
  const identityMatches = existingListings.filter((listing) =>
    sameIdentity(incoming, listing),
  );
  if (identityMatches.length === 0) {
    return { kind: "none", listings: [] };
  }

  const exactMatches = identityMatches.filter(
    (listing) =>
      getCatalogImportExistingListingDifferences(incoming, listing).length ===
      0,
  );

  return exactMatches.length > 0
    ? { kind: "exact", listings: exactMatches }
    : { kind: "possible", listings: identityMatches };
}
