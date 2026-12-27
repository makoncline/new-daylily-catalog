"use client";

import { useEffect } from "react";
import { getCatalogImporterMembershipCheckPath } from "@/lib/catalog-importer-membership";
import { Button } from "@/components/ui/button";
import { updateImportCheckout } from "@/lib/catalog-import-checkout-attempt";

export function CheckImportMembership({
  destination,
}: {
  destination: string;
}) {
  useEffect(() => {
    const projectId = new URL(
      destination,
      window.location.origin,
    ).searchParams.get("import_id");
    if (projectId) updateImportCheckout(projectId, "confirming");
  }, [destination]);
  return (
    <Button asChild>
      <a href={getCatalogImporterMembershipCheckPath(destination)}>
        Check again
      </a>
    </Button>
  );
}
