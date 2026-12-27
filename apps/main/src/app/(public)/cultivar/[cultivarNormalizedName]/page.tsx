// eslint-disable react/no-danger -- intentional static JSON-LD, style, or compatibility script injection.
import { notFound } from "next/navigation";
import { type Metadata } from "next";
import { MainContent } from "@/app/(public)/_components/main-content";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";
import { serializeJsonLd } from "@/lib/utils/json-ld";
import {
  CultivarPageRoot,
  CultivarPageSection,
} from "./_components/cultivar-page-layout";
import { CultivarHeroSection } from "./_components/cultivar-hero-section";
import { CultivarGardenPhotosSection } from "./_components/cultivar-garden-photos-section";
import { CultivarOffersSection } from "./_components/cultivar-offers-section";
import { CultivarRelatedSection } from "./_components/cultivar-related-section";
import { Muted } from "@/components/typography";
import { generateCultivarJsonLd } from "./_seo/json-ld";
import {
  getCultivarPageMetadata,
  getCultivarPageRouteArtifacts,
} from "./_lib/cultivar-page-route";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{
    cultivarNormalizedName: string;
  }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { cultivarNormalizedName } = await params;
  return getCultivarPageMetadata(cultivarNormalizedName);
}

export default async function CultivarPage({ params }: PageProps) {
  const { cultivarNormalizedName } = await params;

  const cultivarPage = await getCultivarPageRouteArtifacts(
    cultivarNormalizedName,
  );
  if (!cultivarPage) {
    notFound();
  }

  const baseUrl = getCanonicalBaseUrl();
  const jsonLd = generateCultivarJsonLd(
    baseUrl,
    cultivarNormalizedName,
    cultivarPage,
  );

  return (
    <MainContent>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
        <Breadcrumbs
          items={[{ title: "Cultivars" }, { title: cultivarPage.summary.name }]}
        />

        <CultivarPageRoot>
          <CultivarPageSection>
            <CultivarHeroSection
              cultivarPage={cultivarPage}
              cultivarSegment={cultivarNormalizedName}
            />
          </CultivarPageSection>

          <CultivarPageSection>
            <CultivarGardenPhotosSection photos={cultivarPage.gardenPhotos} />
          </CultivarPageSection>

          {cultivarPage.offers.gardenCards.length > 0 && (
            <CultivarPageSection>
              <CultivarOffersSection offers={cultivarPage.offers} />
            </CultivarPageSection>
          )}

          {cultivarPage.relatedByHybridizer.length > 0 && (
            <CultivarPageSection>
              <CultivarRelatedSection
                relatedCultivars={cultivarPage.relatedByHybridizer}
                hybridizer={cultivarPage.summary.hybridizer}
              />
            </CultivarPageSection>
          )}

          <footer id="cultivar-metadata" className="space-y-2 border-t pt-6">
            <Muted>
              {cultivarPage.summary.name} registered with American Hemerocallis
              Society.
            </Muted>
          </footer>
        </CultivarPageRoot>
      </div>
    </MainContent>
  );
}
