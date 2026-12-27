import { z } from "zod";
import {
  catalogImporterImportIdSchema,
  getCatalogImporterMembershipCheckPath,
  getCatalogImporterMembershipPath,
} from "./catalog-importer-membership";

// This only guides the browser back to the right account. The server checks membership.
const key = "catalog-importer-checkout:v1";
const attempt = z.object({
  projectId: catalogImporterImportIdSchema,
  clerkUserId: z.string().min(1),
  confirming: z.boolean(),
});

export function readImportCheckout(projectId?: string) {
  if (!projectId) return null;
  try {
    const saved = attempt.safeParse(
      JSON.parse(localStorage.getItem(key) ?? "null"),
    ).data;
    return saved?.projectId === projectId ? saved : null;
  } catch {
    return null;
  }
}

export function rememberImportCheckout(projectId: string, clerkUserId: string) {
  localStorage.setItem(
    key,
    JSON.stringify({ projectId, clerkUserId, confirming: false }),
  );
}

export function updateImportCheckout(
  projectId: string,
  status: "confirming" | "confirmed" | "canceled",
) {
  const saved = readImportCheckout(projectId);
  if (!saved) return;
  try {
    if (status === "canceled") {
      if (!saved.confirming) localStorage.removeItem(key);
    } else if (saved.confirming !== (status === "confirming")) {
      localStorage.setItem(
        key,
        JSON.stringify({ ...saved, confirming: status === "confirming" }),
      );
    }
  } catch {
    // A full or disabled store must not hide the membership recovery page.
  }
}

export function importCheckoutResumePath(
  projectId: string,
  clerkUserId: string,
) {
  const saved = readImportCheckout(projectId);
  if (!saved) return null;
  const path = getCatalogImporterMembershipPath(projectId);
  if (saved.clerkUserId !== clerkUserId) return path;
  return saved.confirming ? getCatalogImporterMembershipCheckPath(path) : null;
}
