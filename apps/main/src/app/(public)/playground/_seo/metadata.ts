import { buildPublicPageMetadata } from "@/app/(public)/_seo/public-seo";
import { IMAGES } from "@/lib/constants/images";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";

const baseUrl = new URL(getCanonicalBaseUrl());
const imageUrl = new URL(IMAGES.PRICE_LIST_PREVIEW, baseUrl).href;
export const playgroundImageAlt =
  "A daylily price list beside a phone showing the catalog it creates.";

export const playgroundMetadata = buildPublicPageMetadata({
  canonicalPath: "/playground",
  description:
    "Turn a daylily price list into a photo catalog. Edit listings, download a spreadsheet or print cards without an account.",
  imageAlt: playgroundImageAlt,
  imageUrl,
  metadataBase: baseUrl,
  pageUrl: new URL("/playground", baseUrl).href,
  robots: { index: false, follow: false },
  socialImageUrl: imageUrl,
  title: "Daylily Catalog Playground",
});
