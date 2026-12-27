"use client";

import Link from "next/link";
import { useLiveCatalog } from "@/hooks/use-live-catalog";
import {
  getPublicCatalogSearchPath,
  getPublicProfilePagePath,
} from "@/lib/public-catalog-url-state";

interface CatalogNavProps {
  canonicalUserSlug: string;
  currentPage: number;
  hasImages: boolean;
  hasAbout: boolean;
  hasLists: boolean;
}

export function CatalogNav({
  canonicalUserSlug,
  currentPage,
  hasImages,
  hasAbout,
  hasLists,
}: CatalogNavProps) {
  const live = useLiveCatalog();
  const catalogHref = getPublicProfilePagePath(canonicalUserSlug, 1, live);
  const searchHref = getPublicCatalogSearchPath(
    canonicalUserSlug,
    live,
    currentPage > 1 ? { page: String(currentPage) } : undefined,
  );
  const sections = [
    hasImages && { name: "Images", href: "#images" },
    hasAbout && { name: "About", href: "#about" },
    hasLists && { name: "Lists", href: `${catalogHref}#lists` },
    { name: "Listings", href: "#listings" },
    { name: "Search/filter", href: searchHref },
  ] as const;

  return (
    <nav aria-label="Catalog sections" className="overflow-x-auto">
      <ul className="flex min-w-max items-center gap-4">
        {sections.map(
          (section) =>
            section && (
              <li key={section.href}>
                <Link
                  href={section.href}
                  prefetch={false}
                  className="text-muted-foreground hover:text-primary text-sm font-medium transition-colors"
                >
                  {section.name}
                </Link>
              </li>
            ),
        )}
      </ul>
    </nav>
  );
}
