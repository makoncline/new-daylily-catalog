import { type Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { MainContent } from "@/app/(public)/_components/main-content";
import { buildNoIndexMetadata } from "@/app/(public)/_seo/public-seo";
import { generateCollectionMetadata } from "@/app/(public)/[userSlugOrId]/_seo/metadata";
import { CatalogSearchHeader } from "@/app/(public)/[userSlugOrId]/_components/catalog-search-header";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { PublicCatalogSearchClient } from "@/components/public-catalog-search/public-catalog-search-client";
import { METADATA_CONFIG } from "@/config/constants";
import { getPublicGardenName } from "@/lib/profile-content";
import {
  getPublicProfilePagePath,
  toPublicCatalogSearchParams,
  type PublicCatalogSearchParamRecord,
} from "@/lib/public-catalog-url-state";
import { getErrorCode, tryCatch } from "@/lib/utils";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";
import { getInitialListings } from "@/server/db/public-listing-read-model";
import { getPublicProfile } from "@/server/db/public-seller-read-model";

export const dynamic = "force-dynamic";

interface CatalogSearchPageProps {
  params: Promise<{
    userSlugOrId: string;
  }>;
  searchParams?: Promise<PublicCatalogSearchParamRecord>;
}

export async function generateMetadata({
  params,
  searchParams,
}: CatalogSearchPageProps): Promise<Metadata> {
  const [{ userSlugOrId }, rawSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const profileResult = await tryCatch(getPublicProfile(userSlugOrId));

  if (!profileResult.data) {
    return buildNoIndexMetadata({
      title: "Catalog Search Not Found",
      description: "The catalog search page you requested does not exist.",
    });
  }

  const profile = profileResult.data;
  const titleBase = getPublicGardenName(profile.title);
  const collectionMetadata = generateCollectionMetadata(
    profile,
    rawSearchParams,
    getCanonicalBaseUrl(),
  );
  if (collectionMetadata) return collectionMetadata;

  return {
    title:
      titleBase === METADATA_CONFIG.SITE_NAME
        ? `${titleBase} Search`
        : `${titleBase} Catalog Search`,
    description: `Search and filter listings from ${titleBase}.`,
    robots: "noindex, nofollow",
    alternates: {
      canonical: `/${profile.slug ?? profile.id}`,
    },
  };
}

export default async function CatalogSearchPage({
  params,
  searchParams,
}: CatalogSearchPageProps) {
  const [{ userSlugOrId }, rawSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const searchParamsAsUrl = toPublicCatalogSearchParams(rawSearchParams);

  const profileResult = await tryCatch(getPublicProfile(userSlugOrId));

  if (getErrorCode(profileResult.error) === "NOT_FOUND") {
    notFound();
  }

  if (profileResult.error) {
    throw profileResult.error;
  }

  const profile = profileResult.data;
  const initialListings = await getInitialListings(userSlugOrId);
  const canonicalUserSlug = profile.slug ?? profile.id;

  if (userSlugOrId !== canonicalUserSlug) {
    const queryString = searchParamsAsUrl.toString();
    permanentRedirect(
      queryString
        ? `/${canonicalUserSlug}/search?${queryString}`
        : `/${canonicalUserSlug}/search`,
    );
  }

  return (
    <MainContent>
      <div className="mb-6">
        <Breadcrumbs
          items={[
            { title: "Catalogs", href: "/catalogs" },
            {
              title: getPublicGardenName(profile.title),
              href: getPublicProfilePagePath(
                canonicalUserSlug,
                1,
                rawSearchParams?.live === "1",
              ),
            },
            { title: "Catalog Search" },
          ]}
        />
      </div>

      <div className="space-y-6">
        <CatalogSearchHeader
          profile={{
            id: profile.id,
            title: profile.title ?? null,
          }}
        />

        <PublicCatalogSearchClient
          userId={profile.id}
          userSlugOrId={canonicalUserSlug}
          lists={profile.lists}
          initialListings={initialListings}
          totalListingsCount={profile._count.listings}
        />
      </div>
    </MainContent>
  );
}
