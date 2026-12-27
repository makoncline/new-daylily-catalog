import { z } from "zod";
import {
  catalogImporterImportIdSchema,
  getCatalogImporterMembershipCheckPath,
  getCatalogImporterMembershipPath,
} from "./catalog-importer-membership";

// This only guides the browser back to the right account. The server checks membership.
const key = "catalog-importer-checkout:v1";
function checkoutKey(projectId: string) {
  return projectId.startsWith("playground-") ? `${key}:${projectId}` : key;
}
const attempt = z.object({
  projectId: catalogImporterImportIdSchema,
  clerkUserId: z.string().min(1),
  confirming: z.boolean(),
  keepOwner: z.literal(true).optional(),
});

export function readImportCheckout(projectId?: string) {
  if (!projectId) return null;
  try {
    const saved = attempt.safeParse(
      JSON.parse(
        localStorage.getItem(checkoutKey(projectId)) ??
          localStorage.getItem(key) ??
          "null",
      ),
    ).data;
    return saved?.projectId === projectId ? saved : null;
  } catch {
    return null;
  }
}

export function rememberImportCheckout(projectId: string, clerkUserId: string) {
  const keepOwner =
    projectId.startsWith("playground-") && !!readImportCheckout(projectId);
  localStorage.setItem(
    checkoutKey(projectId),
    JSON.stringify({
      projectId,
      clerkUserId,
      confirming: false,
      keepOwner: keepOwner || undefined,
    }),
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
      // A canceled tab cannot release another tab's Playground checkout.
      if (!saved.confirming && !saved.keepOwner) {
        const currentKey = checkoutKey(projectId);
        localStorage.removeItem(
          localStorage.getItem(currentKey) ? currentKey : key,
        );
      }
    } else if (saved.confirming !== (status === "confirming")) {
      localStorage.setItem(
        checkoutKey(projectId),
        JSON.stringify({
          ...saved,
          confirming: status === "confirming",
          keepOwner: projectId.startsWith("playground-") || undefined,
        }),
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
