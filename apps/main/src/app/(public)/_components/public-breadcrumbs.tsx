"use client";

import { usePathname } from "next/navigation";
import { Breadcrumbs, type BreadcrumbItemType } from "@/components/breadcrumbs";
import { getPublicGardenName } from "@/lib/profile-content";
import { useLiveCatalog } from "@/hooks/use-live-catalog";
import { getPublicProfilePagePath } from "@/lib/public-catalog-url-state";

interface PublicBreadcrumbsProps {
  profile: {
    id?: string;
    title?: string | null;
    slug?: string | null;
  };
  listingTitle?: string | null;
}

export function PublicBreadcrumbs({
  profile,
  listingTitle,
}: PublicBreadcrumbsProps) {
  const pathname = usePathname();
  const live = useLiveCatalog();
  const segments = pathname.split("/").filter(Boolean);
  const [userSlugOrId, listingSlugOrId] = segments;

  // Generate breadcrumb items based on the current path
  const items: BreadcrumbItemType[] = [
    { title: "Catalogs", href: "/catalogs" },
  ];

  if (userSlugOrId) {
    items.push({
      title: getPublicGardenName(profile.title),
      href: getPublicProfilePagePath(
        profile.slug ?? profile.id ?? userSlugOrId,
        1,
        live,
      ),
    });
  }

  if (listingSlugOrId && listingTitle !== undefined) {
    items.push({
      title: listingTitle ?? "Untitled Listing",
    });
  }

  return <Breadcrumbs items={items} />;
}
