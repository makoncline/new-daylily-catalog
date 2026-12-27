export type PublicCatalogSearchParamRecord = Record<
  string,
  string | string[] | undefined
>;

export function parsePositiveInteger(
  value: string | null | undefined,
  fallback = 1,
) {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }

  return parsed;
}

export function toPublicCatalogSearchParams(
  searchParams: PublicCatalogSearchParamRecord | undefined,
) {
  const params = new URLSearchParams();

  if (!searchParams) {
    return params;
  }

  Object.entries(searchParams).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((entry) => params.append(key, entry));
      return;
    }

    if (typeof value === "string") {
      params.set(key, value);
    }
  });

  return params;
}

export function hasNonPageProfileParams(params: URLSearchParams) {
  return Array.from(params.keys()).some((key) => key !== "page");
}

function catalogPath(path: string, live: boolean) {
  return live ? `${path}?live=1` : path;
}

export function getPublicCatalogSearchPath(
  slug: string,
  live: boolean,
  params?: Record<string, string>,
) {
  const query = new URLSearchParams(params);
  if (live) query.set("live", "1");
  return `/${slug}/search` + (query.size ? `?${query.toString()}` : "");
}

export function getPublicProfilePagePath(
  slug: string,
  page: number,
  live = false,
) {
  return catalogPath(page <= 1 ? `/${slug}` : `/${slug}/page/${page}`, live);
}

export function getPublicListingPath({
  listingId,
  listingSlug,
  sellerSlug,
  live = false,
}: {
  listingId: string;
  listingSlug: string | null;
  sellerSlug: string;
  live?: boolean;
}) {
  const listingSegment =
    listingSlug === null || listingSlug.length === 0 ? listingId : listingSlug;

  return catalogPath(`/${sellerSlug}/${listingSegment}`, live);
}
