"use client";

import { get } from "idb-keyval";
import {
  canResumePlaygroundImport,
  createPlaygroundImportDraft,
  resolvePlaygroundDestination,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  matchTempListings,
  MAX_TEMP_LISTINGS,
  TEMP_LIST_STORAGE_KEY,
  tempListingInputSchema,
  toTempPreviewRow,
  type TempListing,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  getTempListSnapshot,
  writeTempList,
} from "@/app/(public)/playground/_lib/temp-list-store";
import { getTempReviewSnapshot } from "@/app/(public)/playground/_lib/temp-list-review-store";
import {
  CATALOG_IMPORT_DRAFT_STORAGE_KEY,
  CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
  CATALOG_IMPORT_MATCH_BATCH_SIZE,
} from "@/config/catalog-importer";
import {
  replaceCatalogImporterDraft,
  type CatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import type { CultivarMatchCandidate } from "@/lib/catalog-importer";
import { normalizeCultivarName } from "@/lib/utils/cultivar-utils";
import type { PreviewCatalog } from "./types";

const messages = {
  conflict:
    "This browser has other saved work. Open Playground or Catalog Importer to review it first.",
  storage:
    "This browser could not save the catalog. Allow site storage or free some space and try again.",
  network: "Could not check your account. Check your connection and try again.",
  invalid:
    "This preview has invalid listing details. Check the source list before continuing.",
  unknown: "Could not prepare this catalog. Please try again.",
};

class PreviewCopyError extends Error {
  constructor(
    readonly reason: keyof typeof messages,
    message: string = messages[reason],
  ) {
    super(message);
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
    throw new PreviewCopyError("invalid");

  return rows.map((row, index) => {
    if (
      !row ||
      typeof row.unit !== "string" ||
      (row.limited !== undefined && typeof row.limited !== "boolean") ||
      (row.veryLimited !== undefined && typeof row.veryLimited !== "boolean") ||
      (row.veryLimited && !row.limited)
    )
      throw new PreviewCopyError("invalid");
    const { name, priceCents, unit, limited } = row;
    if (
      priceCents !== null &&
      (!Number.isSafeInteger(priceCents) ||
        priceCents < 0 ||
        Math.round((priceCents / 100) * 100) !== priceCents)
    )
      throw new PreviewCopyError("invalid");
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
      throw new PreviewCopyError("invalid");
    return listing.data;
  });
}

async function checkedReferences(listings: TempListing[]) {
  const verified = new Map<string, CultivarMatchCandidate>();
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

  if (!requested.length) return verified;
  try {
    const signal = AbortSignal.timeout(4000);
    for (
      let i = 0;
      i < requested.length;
      i += CATALOG_IMPORT_MATCH_BATCH_SIZE
    ) {
      const batch = requested.slice(i, i + CATALOG_IMPORT_MATCH_BATCH_SIZE);
      const results = await matchTempListings(batch, {
        preserveLinks: true,
        signal,
      });
      results.forEach(({ exactMatch, invalidCultivarReferenceId }, index) => {
        const listing = batch[index]!;
        const key = normalizeCultivarName(listing.name);
        // An ID lookup can return an exact match even for a different name.
        if (
          exactMatch &&
          !invalidCultivarReferenceId &&
          exactMatch.cultivarReferenceId === listing.cultivarReferenceId &&
          key === exactMatch.normalizedName &&
          key === normalizeCultivarName(exactMatch.displayName)
        )
          verified.set(exactMatch.cultivarReferenceId, exactMatch);
      });
    }
  } catch {
    // Keep verified batches and leave unavailable references unlinked.
  }
  return verified;
}

function savedListings() {
  const current = getTempListSnapshot();
  const { draft, error } = getTempReviewSnapshot();
  if (current.writeBlocked || current.storageError || error)
    throw new PreviewCopyError("storage");
  if (draft.sheet || draft.names || draft.review.length || draft.issues.length)
    throw new PreviewCopyError("conflict");
  return current.listings;
}

async function saveFreeCopy(listings: TempListing[]) {
  function save() {
    if (savedListings().length) throw new PreviewCopyError("conflict");
    if (
      !writeTempList(listings, { requirePersistence: true, onlyIfEmpty: true })
    ) {
      throw new PreviewCopyError(
        getTempListSnapshot().listings.length ? "conflict" : "storage",
      );
    }
  }

  if (navigator.locks)
    await navigator.locks.request(TEMP_LIST_STORAGE_KEY, save);
  else save();
}

async function savedImport() {
  try {
    if (localStorage.getItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY) !== null)
      throw new PreviewCopyError("conflict");
    return await get<CatalogImporterDraft>(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
  } catch (error) {
    if (error instanceof PreviewCopyError) throw error;
    throw new PreviewCopyError("storage");
  }
}

async function upgrade(
  listings: TempListing[],
  original: TempListing[],
  matches: (CultivarMatchCandidate | null)[],
  existing: CatalogImporterDraft | undefined,
) {
  const selection = selectPlaygroundListingsForImport(
    listings.map((listing, index) =>
      toTempPreviewRow(listing, matches[index] ?? null),
    ),
  );
  if (selection.skipped)
    throw new PreviewCopyError(
      "conflict",
      "Could not confirm your saved cultivar links. Open Playground to check your list or try again.",
    );
  const fresh = createPlaygroundImportDraft(selection);
  if (existing && !canResumePlaygroundImport(existing, fresh))
    throw new PreviewCopyError("conflict");

  const projectId = existing?.projectId ?? fresh.projectId;
  const destination = await resolvePlaygroundDestination(
    "continue",
    projectId,
  ).catch(() => {
    throw new PreviewCopyError("network");
  });
  if (savedListings() !== original) throw new PreviewCopyError("conflict");
  if (!original.length) await saveFreeCopy(listings);
  if (existing) {
    if (JSON.stringify(await savedImport()) !== JSON.stringify(existing))
      throw new PreviewCopyError("conflict");
  } else {
    const saved = await replaceCatalogImporterDraft(fresh, null);
    if (saved !== "saved")
      throw new PreviewCopyError(saved === "changed" ? "conflict" : "storage");
  }
  if (savedListings() !== listings) throw new PreviewCopyError("conflict");
  return { destination, projectId };
}

export async function preparePreviewCopy(
  catalog: PreviewCatalog,
  intent: "edit" | "upgrade",
): Promise<{ destination: string; projectId?: string }> {
  try {
    if (!catalog || (intent !== "edit" && intent !== "upgrade"))
      throw new PreviewCopyError("invalid");
    const rows = previewListings(catalog);
    const current = savedListings();
    // A saved copy may have been made offline or deliberately unlinked.
    for (const [i, listing] of current.entries()) {
      const row = rows[i];
      if (row && listing.cultivarReferenceId === null)
        row.cultivarReferenceId = null;
    }
    if (current.length && JSON.stringify(current) !== JSON.stringify(rows)) {
      const ids = new Set(rows.map(({ id }) => id));
      if (!current.some(({ id }) => ids.has(id)))
        throw new PreviewCopyError("conflict");
      if (intent === "upgrade")
        throw new PreviewCopyError(
          "conflict",
          "Your Playground copy has changes. Open Playground and choose Continue to my catalog to keep your edits.",
        );
      return { destination: "/playground" };
    }
    if (intent === "edit" && current.length)
      return { destination: "/playground" };
    const existing = intent === "upgrade" ? await savedImport() : undefined;
    if (existing !== undefined) {
      if (
        !current.length ||
        existing?.version !== 3 ||
        !Array.isArray(existing.matchedRows)
      )
        throw new PreviewCopyError("conflict");
      return await upgrade(
        current,
        current,
        existing.matchedRows.map((row) => row.match),
        existing,
      );
    }
    const verified = rows.some((row) => row.cultivarReferenceId)
      ? await checkedReferences(rows)
      : null;
    if (verified) {
      if (intent === "upgrade" && (await savedImport()) !== undefined)
        throw new PreviewCopyError("conflict");
      if (savedListings() !== current) throw new PreviewCopyError("conflict");
      for (const row of rows) {
        if (!verified.has(row.cultivarReferenceId ?? ""))
          row.cultivarReferenceId = null;
      }
    }
    if (intent === "edit") {
      await saveFreeCopy(rows);
      return { destination: "/playground" };
    }
    const matches = rows.map(
      (row) => verified?.get(row.cultivarReferenceId ?? "") ?? null,
    );
    return await upgrade(
      current.length ? current : rows,
      current,
      matches,
      existing,
    );
  } catch (error) {
    if (error instanceof PreviewCopyError) throw error;
    throw new PreviewCopyError("unknown");
  }
}
