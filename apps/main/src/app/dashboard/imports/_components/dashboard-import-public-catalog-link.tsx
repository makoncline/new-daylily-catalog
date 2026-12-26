"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { useDashboardDb } from "@/app/dashboard/_components/dashboard-db-provider";
import { Button } from "@/components/ui/button";
import { getPublicProfilePagePath } from "@/lib/public-catalog-url-state";
import { isValidSlug } from "@/lib/utils/slugify";
import { api } from "@/trpc/react";

export function DashboardImportPublicCatalogLink() {
  const { userId } = useDashboardDb();
  const profile = api.dashboardV2.userProfile.get.useQuery(undefined, {
    refetchOnMount: "always",
  });
  const [manualCopy, setManualCopy] = useState(false);

  if (
    profile.isFetching ||
    profile.isPaused ||
    profile.isError ||
    profile.data?.userId !== userId
  )
    return null;

  const { slug } = profile.data;
  const segment = slug && isValidSlug(slug) ? slug : userId;
  const path =
    getPublicProfilePagePath(encodeURIComponent(segment), 1) + "#listings";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        new URL(path, window.location.origin).href,
      );
      setManualCopy(false);
      toast.success("Catalog link copied");
    } catch {
      setManualCopy(true);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild>
        <Link href={path} prefetch={false}>
          View public catalog
        </Link>
      </Button>
      <Button type="button" variant="outline" onClick={() => void copyLink()}>
        Copy link
      </Button>
      {manualCopy ? (
        <p role="alert" className="w-full text-sm">
          Could not copy the link. Select and copy this address.
          <span className="block break-all select-all">
            {new URL(path, window.location.origin).href}
          </span>
        </p>
      ) : null}
    </div>
  );
}
