"use client";

import { useEffect } from "react";
import { updateImportCheckout } from "@/lib/catalog-import-checkout-attempt";
import { capturePosthogEvent } from "@/lib/analytics/posthog";
import { catalogImporterImportIdSchema } from "@/lib/catalog-importer-membership";

export function useCheckoutCanceledAnalytics() {
  useEffect(() => {
    const captureCheckoutCancellation = () => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("checkout") !== "canceled") {
        return;
      }

      const importId = catalogImporterImportIdSchema.safeParse(
        url.searchParams.get("import_id"),
      ).data;
      if (importId) updateImportCheckout(importId, "canceled");
      capturePosthogEvent("checkout_canceled", {
        import_id: importId,
      });
      url.searchParams.delete("checkout");
      url.searchParams.delete("import_id");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    };

    captureCheckoutCancellation();
    window.addEventListener("pageshow", captureCheckoutCancellation);
    return () =>
      window.removeEventListener("pageshow", captureCheckoutCancellation);
  }, []);
}
