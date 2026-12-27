import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { getPublicProfilePagePath } from "@/lib/public-catalog-url-state";
import { isValidProfileSlug } from "@/lib/utils/slugify";
import { waitForCatalogReplica } from "@/server/db/catalog-replica";
import { getUserIdFromSlugOrId } from "@/server/db/public-seller-read-model";
import { isPublished } from "@/server/db/public-visibility/filters";

async function readCatalog(
  database: PrismaClient,
  userId: string,
  prefix?: string,
) {
  const user = await database.user.findUnique({
    where: { id: userId },
    select: {
      profile: { select: { slug: true, title: true, updatedAt: true } },
      listings: {
        where: isPublished(),
        select: {
          id: true,
          updatedAt: true,
          title: true,
          price: true,
          importKey: true,
        },
        orderBy: { id: "asc" },
      },
    },
  });
  if (!user) return null;

  if (!user.listings.length) return null;
  if (prefix && !user.listings.some((row) => row.importKey?.startsWith(prefix)))
    return null;
  return user;
}

export async function getDashboardCatalogLink(
  primary: PrismaClient,
  published: PrismaClient,
  userId: string,
  projectId?: string,
) {
  const prefix = projectId ? projectId + ":" : undefined;
  const saved = await readCatalog(primary, userId, prefix);
  if (!saved) return null;

  if (primary !== published) {
    const visible = await readCatalog(published, userId, prefix);
    if (!isDeepStrictEqual(saved, visible)) {
      await waitForCatalogReplica();
      const refreshed = await readCatalog(published, userId, prefix);
      if (!isDeepStrictEqual(saved, refreshed)) return null;
    }
  }
  const slug = saved.profile?.slug;
  const segment = slug && isValidProfileSlug(slug) ? slug : userId;
  if (
    segment === userId &&
    (await getUserIdFromSlugOrId(segment, published)) !== userId
  )
    return null;

  const base = getPublicProfilePagePath(encodeURIComponent(segment), 1);
  return {
    name: saved.profile?.title?.trim() ?? null,
    path: `${base}?live=1#listings`,
  };
}
