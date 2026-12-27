"use client";

import {
  matchTempListings,
  MAX_TEMP_LISTINGS,
  TEMP_LIST_STORAGE_KEY,
  tempListingInputSchema,
  toTempPreviewRow,
  type TempListing,
} from "@/app/(public)/playground/_lib/temp-list";
import { clearPlaygroundPublication } from "@/app/(public)/playground/_lib/playground-publication";
import { downloadTempListSpreadsheet } from "@/app/(public)/playground/_lib/temp-list-downloads";
import { hasPendingTempReview } from "@/app/(public)/playground/_lib/temp-list-review-store";
import {
  getTempListSnapshot,
  writeTempList,
} from "@/app/(public)/playground/_lib/temp-list-store";
import { normalizeCultivarName } from "@/lib/utils/cultivar-utils";
import type { PreviewCatalog } from "./types";

const messages = {
  changed: "Your Playground changed in another tab. Check your listings first.",
  pending: "Finish your current import first.",
  storage:
    "Check your browser’s storage settings or free some space and try again.",
  network: "Check your connection and try again.",
  invalid: "Check the link or ask for a new one.",
};

export class CatalogOpenError extends Error {
  constructor(readonly reason: keyof typeof messages) {
    super(messages[reason]);
  }
}

function previewListings({ previewId, rows }: PreviewCatalog) {
  if (
    typeof previewId !== "string" ||
    !previewId.trim() ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > MAX_TEMP_LISTINGS
  )
    throw new CatalogOpenError("invalid");

  return rows.map((row, index) => {
    if (
      !row ||
      typeof row.unit !== "string" ||
      (row.limited !== undefined && typeof row.limited !== "boolean") ||
      (row.veryLimited !== undefined && typeof row.veryLimited !== "boolean") ||
      (row.veryLimited && !row.limited)
    )
      throw new CatalogOpenError("invalid");
    const { name, priceCents, unit, limited } = row;
    if (
      priceCents !== null &&
      (!Number.isSafeInteger(priceCents) ||
        priceCents < 0 ||
        Math.round((priceCents / 100) * 100) !== priceCents)
    )
      throw new CatalogOpenError("invalid");
    const caveat = row.veryLimited
      ? "Listed as very limited. Confirm availability."
      : limited
        ? "Listed as limited. Confirm availability."
        : "";
    const listing = tempListingInputSchema.safeParse({
      id: `preview-${previewId}-${index + 1}`,
      name,
      price: priceCents === null ? null : priceCents / 100,
      description: [unit.trim(), caveat].filter(Boolean).join(" · "),
      privateNote: "",
      cultivarReferenceId: row.reference?.id ?? null,
    });
    if (!listing.success || listing.data.id.length > 200)
      throw new CatalogOpenError("invalid");
    return listing.data;
  });
}

async function verifiedListings(listings: TempListing[], signal?: AbortSignal) {
  const names = new Map<string, number>();
  const ids = new Map<string, number>();
  for (const { name, cultivarReferenceId: id } of listings) {
    const key = normalizeCultivarName(name);
    if (key) names.set(key, (names.get(key) ?? 0) + 1);
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  const requested = listings.filter(({ name, cultivarReferenceId: id }) => {
    const key = normalizeCultivarName(name);
    return id && key && ids.get(id) === 1 && names.get(key) === 1;
  });

  const checked = await matchTempListings(requested, {
    preserveLinks: true,
    signal,
  }).catch(() => {
    throw new CatalogOpenError("network");
  });
  const verified = new Set<string>();
  checked.forEach(({ exactMatch, invalidCultivarReferenceId }, index) => {
    const listing = requested[index]!;
    if (
      !exactMatch &&
      invalidCultivarReferenceId !== listing.cultivarReferenceId
    )
      throw new CatalogOpenError("network");
    // An ID lookup can return an exact match even for a different name.
    const key = normalizeCultivarName(listing.name);
    if (
      exactMatch &&
      !invalidCultivarReferenceId &&
      exactMatch.cultivarReferenceId === listing.cultivarReferenceId &&
      key === exactMatch.normalizedName &&
      key === normalizeCultivarName(exactMatch.displayName)
    )
      verified.add(exactMatch.cultivarReferenceId);
  });
  return listings.map((listing) =>
    listing.cultivarReferenceId && !verified.has(listing.cultivarReferenceId)
      ? { ...listing, cultivarReferenceId: null }
      : listing,
  );
}

function savedListings() {
  const current = getTempListSnapshot();
  if (current.writeBlocked || current.storageError)
    throw new CatalogOpenError("storage");
  return current.listings;
}

function checkCurrent(expected: TempListing[]) {
  if (savedListings() !== expected) throw new CatalogOpenError("changed");
  let pending;
  try {
    pending = hasPendingTempReview();
  } catch {
    throw new CatalogOpenError("storage");
  }
  if (pending) throw new CatalogOpenError("pending");
}

export async function openSharedCatalog(
  catalog: PreviewCatalog,
  current = getTempListSnapshot().listings,
  signal?: AbortSignal,
) {
  const rows = previewListings(catalog);
  const ids = new Set(rows.map(({ id }) => id));
  if (savedListings().some(({ id }) => ids.has(id))) return null;
  checkCurrent(current);

  async function save(signal?: AbortSignal) {
    checkCurrent(current);
    const listings = await verifiedListings(rows, signal);
    function commit() {
      signal?.throwIfAborted();
      checkCurrent(current);
      if (
        !writeTempList(listings, {
          requirePersistence: true,
          expectedListings: current,
        })
      ) {
        checkCurrent(current);
        throw new CatalogOpenError("storage");
      }
      clearPlaygroundPublication();
    }
    if (navigator.locks)
      await navigator.locks.request(TEMP_LIST_STORAGE_KEY, { signal }, commit);
    else commit();
  }

  if (!current.length) {
    await save(signal);
    return null;
  }
  return {
    currentCount: current.length,
    incomingCount: rows.length,
    download() {
      checkCurrent(current);
      return downloadTempListSpreadsheet(
        current.map((listing) => toTempPreviewRow(listing, null)),
      );
    },
    replace: save,
  };
}
