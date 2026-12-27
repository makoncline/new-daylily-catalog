import { catalogImporterImportIdSchema } from "@/lib/catalog-importer-membership";
import { PageHeader } from "@/components/page-header";
import { DashboardCatalogImporterClient } from "./_components/dashboard-catalog-importer-client";

export default async function DashboardImportsPage({
  searchParams,
}: {
  searchParams: Promise<{ import_id?: string | string[] }>;
}) {
  const expectedImportId = catalogImporterImportIdSchema.safeParse(
    (await searchParams).import_id,
  ).data;
  return (
    <div className="min-w-0">
      {!expectedImportId?.startsWith("playground-") && (
        <PageHeader
          heading="Import catalog"
          text="Choose listings to add to your catalog."
        />
      )}
      <DashboardCatalogImporterClient
        key={expectedImportId}
        expectedImportId={expectedImportId}
      />
    </div>
  );
}
