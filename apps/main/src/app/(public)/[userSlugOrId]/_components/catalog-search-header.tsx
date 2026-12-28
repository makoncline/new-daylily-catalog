"use client";

import { FloatingCartButton } from "@/components/floating-cart-button";
import { CatalogSearchHeading } from "@/components/catalog-search-heading";

interface CatalogSearchHeaderProps {
  profile: {
    id: string;
    title: string | null;
  };
}

export function CatalogSearchHeader({ profile }: CatalogSearchHeaderProps) {
  return (
    <CatalogSearchHeading title={profile.title}>
      <FloatingCartButton
        userId={profile.id}
        userName={profile.title ?? undefined}
        showTopButton
      />
    </CatalogSearchHeading>
  );
}
