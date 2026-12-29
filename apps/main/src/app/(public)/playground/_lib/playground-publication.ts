import { z } from "zod";
import {
  createCatalogImporterProjectId,
  deletePlaygroundReview,
} from "@/lib/catalog-importer-draft";
import { getTempListSnapshot } from "./temp-list-store";

const key = "daylily-catalog:playground-publication";
const attemptKey = key + ":attempt";
const selectionKey = "daylily-catalog:playground-selection";
const publication = z.object({
  projectId: z.string().startsWith("playground-").max(100),
  rowIds: z.array(z.string()),
  selectedIds: z.array(z.string()).nonempty().optional(),
});

function readPublication() {
  try {
    return publication.safeParse(
      JSON.parse(localStorage.getItem(key) ?? "null"),
    ).data;
  } catch {
    return undefined;
  }
}

export function savedPlaygroundSelection() {
  return readPublication()?.selectedIds;
}

export function readSaleSelection() {
  try {
    const ids = z
      .array(z.string())
      .parse(JSON.parse(sessionStorage.getItem(selectionKey) ?? "[]"));
    return Object.fromEntries(ids.map((id) => [id, true]));
  } catch {
    return {};
  }
}

export function saveSaleSelection(ids?: string[]) {
  if (ids?.length) sessionStorage.setItem(selectionKey, JSON.stringify(ids));
  else sessionStorage.removeItem(selectionKey);
}

export function clearPlaygroundPublication() {
  try {
    sessionStorage.removeItem(attemptKey);
    saveSaleSelection();
  } catch {
    // Reset still works if this tab cannot use session storage.
  }
  const previous = readPublication();
  if (!previous) return;
  localStorage.removeItem(key);
  // Reset must also work when this browser has disabled IndexedDB.
  void deletePlaygroundReview(previous.projectId).catch(() => undefined);
}

export function getPlaygroundPublication() {
  const saved = readPublication();
  if (!saved) return;
  // Another tab can start a different selection on the same import project.
  try {
    const attempt = sessionStorage.getItem(attemptKey);
    if (
      attempt?.startsWith(saved.projectId + ":") &&
      attempt !== scopeKey(saved)
    )
      return;
  } catch {
    if (saved.selectedIds) return;
  }
  const { listings, storageError } = getTempListSnapshot();
  if (
    storageError ||
    !listings.length ||
    saved.rowIds.length !== listings.length ||
    listings.some(({ id }, i) => id !== saved.rowIds[i])
  )
    return;
  if (!saved.selectedIds) return { ...saved, included: listings };
  const ids = new Set(saved.selectedIds);
  const included = listings.filter(({ id }) => ids.has(id));
  if (included.length !== ids.size || ids.size !== saved.selectedIds.length)
    return;
  return { ...saved, included };
}

function scopeKey({
  projectId,
  selectedIds,
}: {
  projectId: string;
  selectedIds?: string[];
}) {
  return projectId + ":" + JSON.stringify(selectedIds ?? []);
}

export function currentPlaygroundPublication() {
  return getPlaygroundPublication()?.projectId;
}

// Checkout needs to recognize this list on return. Names, prices and notes stay in Playground.
export function startPlaygroundPublication({
  fresh = false,
  selectedIds: choice,
}: { fresh?: boolean; selectedIds?: string[] | null } = {}) {
  const { listings, storageError } = getTempListSnapshot();
  if (storageError || !listings.length)
    throw new Error("Check your saved Playground catalog and try again.");
  const previous = readPublication();
  // Imports resumes the last sale. Only Playground can switch back to all listings.
  const selectedIds =
    choice === undefined ? previous?.selectedIds : (choice ?? undefined);
  const rowIds = listings.map((row) => row.id);
  if (selectedIds) {
    const available = new Set(rowIds);
    if (
      !selectedIds.length ||
      new Set(selectedIds).size !== selectedIds.length ||
      selectedIds.some((id) => !available.has(id))
    )
      throw new Error("Check your selection in Playground before continuing.");
  }
  const ids = new Set(previous?.rowIds);
  const projectId =
    !fresh && previous && listings.some(({ id }) => ids.has(id))
      ? previous.projectId
      : `playground-${createCatalogImporterProjectId()}`;
  try {
    const next = { projectId, rowIds, selectedIds };
    try {
      sessionStorage.setItem(attemptKey, scopeKey(next));
      saveSaleSelection(selectedIds);
    } catch (error) {
      if (selectedIds || previous?.selectedIds) throw error;
    }
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    throw new Error(
      "This browser could not save your progress. Download your catalog before you leave.",
    );
  }
  return projectId;
}
