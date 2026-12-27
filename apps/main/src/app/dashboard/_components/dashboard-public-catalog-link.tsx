"use client";

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { trackPlaygroundStage } from "@/app/catalog-importer/preview/events";
import { toast } from "sonner";
import { useDashboardDb } from "@/app/dashboard/_components/dashboard-db-provider";
import { Button } from "@/components/ui/button";
import { api } from "@/trpc/react";

export function DashboardPublicCatalogLink({
  projectId,
  inProgress = false,
  directPlayground = false,
  showPublishedHeading = false,
}: {
  projectId?: string;
  inProgress?: boolean;
  directPlayground?: boolean;
  showPublishedHeading?: boolean;
}) {
  const { userId } = useDashboardDb();
  const publication = api.dashboardV2.listing.publicCatalogLink.useQuery(
    { projectId },
    {
      retry: false,
      gcTime: 0,
      refetchOnWindowFocus: false,
      refetchInterval: ({ state }) =>
        state.status === "success" &&
        state.data?.catalog === null &&
        state.dataUpdateCount < 4
          ? 1500 * state.dataUpdateCount
          : false,
    },
  );
  const [manualCopy, setManualCopy] = useState(false);
  const catalog =
    publication.data?.userId === userId &&
    !publication.isError &&
    !publication.isFetching &&
    !publication.isPaused
      ? publication.data.catalog
      : null;
  useEffect(() => {
    if (directPlayground && !inProgress && catalog)
      trackPlaygroundStage("playground_link_ready");
  }, [catalog, directPlayground, inProgress]);
  if (!catalog) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
        {publication.isError || publication.isPaused
          ? "Could not check the public catalog."
          : publication.isFetching
            ? "Checking the public catalog…"
            : "The public catalog is updating."}
        {!publication.isFetching && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void publication.refetch()}
          >
            Check again
          </Button>
        )}
      </div>
    );
  }
  const { name, path } = catalog;

  if (inProgress) {
    return (
      <a
        href={path}
        target="_blank"
        rel="noopener noreferrer"
        title="Opens in a new tab"
        className="inline-flex min-h-9 w-fit items-center gap-1 text-sm font-medium underline underline-offset-4"
      >
        View as a buyer
        <ExternalLink aria-hidden="true" className="size-3.5" />
      </a>
    );
  }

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
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {showPublishedHeading && (
        <h1
          className="w-full text-2xl font-semibold tracking-tight"
          aria-live="polite"
        >
          Your catalog is live
        </h1>
      )}
      {name ? (
        <p className="w-full font-medium wrap-anywhere">{name}</p>
      ) : (
        <Link
          href="/dashboard/profile"
          className="w-full text-sm underline underline-offset-4"
        >
          Add your garden name
        </Link>
      )}
      <Button asChild>
        <a href={path}>View public catalog</a>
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
