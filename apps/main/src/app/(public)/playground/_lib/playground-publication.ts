import { z } from "zod";
import {
  createCatalogImporterProjectId,
  deletePlaygroundReview,
} from "@/lib/catalog-importer-draft";
import { getTempListSnapshot } from "./temp-list-store";

const key = "daylily-catalog:playground-publication";
const publication = z.object({
  projectId: z.string().startsWith("playground-").max(100),
  rowIds: z.array(z.string()),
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

export function clearPlaygroundPublication() {
  const previous = readPublication();
  if (!previous) return;
  localStorage.removeItem(key);
  // Reset must also work when this browser has disabled IndexedDB.
  void deletePlaygroundReview(previous.projectId).catch(() => undefined);
}

export function currentPlaygroundPublication() {
  const saved = readPublication();
  if (!saved) return;
  const { listings, storageError } = getTempListSnapshot();
  if (
    !storageError &&
    listings.length > 0 &&
    saved.rowIds.length === listings.length &&
    listings.every(({ id }, i) => id === saved.rowIds[i])
  )
    return saved.projectId;
}

// Checkout needs to recognize this list on return. Names, prices and notes stay in Playground.
export function startPlaygroundPublication({ fresh = false } = {}) {
  const { listings, storageError } = getTempListSnapshot();
  if (storageError || !listings.length)
    throw new Error("Check your saved Playground catalog and try again.");
  const previous = fresh ? undefined : readPublication();
  const ids = new Set(previous?.rowIds);
  const projectId =
    previous && listings.some(({ id }) => ids.has(id))
      ? previous.projectId
      : `playground-${createCatalogImporterProjectId()}`;
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ projectId, rowIds: listings.map((row) => row.id) }),
    );
  } catch {
    throw new Error(
      "This browser could not save your progress. Download your catalog before you leave.",
    );
  }
  return projectId;
}
