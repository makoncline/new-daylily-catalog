"use client";

import { ImageGallery } from "@/components/image-gallery";
import { type RouterOutputs } from "@/trpc/react";
import { CatalogNav } from "./catalog-nav";
import { ContentSection, getAboutContent } from "./content-section";
import { ProfileSection } from "./profile-section";

type Profile = RouterOutputs["public"]["getProfile"];

interface ProfileContentProps {
  initialProfile: Profile;
  currentPage: number;
  forSaleCount: number;
}

export function ProfileContent({
  currentPage,
  initialProfile,
  forSaleCount,
}: ProfileContentProps) {
  if (!initialProfile) return null;
  const canonicalUserSlug = initialProfile.slug ?? initialProfile.id;
  const hasImages = initialProfile.images.length > 0;
  const about = getAboutContent(initialProfile.content);

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
        <div
          className={
            hasImages ? "order-1 sm:order-2 sm:col-span-7" : "sm:col-span-12"
          }
        >
          <ProfileSection profile={initialProfile} />
        </div>
        <div className="order-2 sm:order-3 sm:col-span-12">
          <CatalogNav
            canonicalUserSlug={canonicalUserSlug}
            currentPage={currentPage}
            hasImages={hasImages}
            hasAbout={Boolean(about)}
            hasLists={initialProfile.listCount > 0 || forSaleCount > 0}
          />
        </div>
        {hasImages && (
          <div id="images" className="order-3 sm:order-1 sm:col-span-5">
            <ImageGallery
              images={initialProfile.images}
              profileTitle={initialProfile.title ?? undefined}
            />
          </div>
        )}
      </div>
      {about && <ContentSection content={about} />}
    </>
  );
}
