import type { z } from "zod";
import type { previewCatalog } from "@/server/catalog-importer/preview";

export type PreviewCatalog = z.infer<typeof previewCatalog>;
