"use client";

import { useState } from "react";
import { toast } from "sonner";
import { LISTING_CONFIG } from "@/config/constants";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AhsListingSelect, type AhsSearchResult } from "./ahs-listing-select";
import { AhsListingDisplay } from "./ahs-listing-display";

import {
  getErrorMessage,
  normalizeError,
  reportError,
} from "@/lib/error-utils";
import type { RouterOutputs } from "@/trpc/react";
import type { OptimizedImageSource } from "@/components/optimized-image";
import { type ListingCollectionItem } from "@/app/dashboard/_lib/dashboard-db/collections";
import { useDashboardDb } from "@/app/dashboard/_components/dashboard-db-provider";

type CultivarReferenceAhsListing =
  RouterOutputs["dashboardV2"]["bootstrap"]["catalog"]["cultivarReferences"][number]["ahsListing"];

interface AhsListingLinkProps {
  listing: RouterOutputs["dashboardV2"]["listing"]["list"][number];
  linkedAhs: CultivarReferenceAhsListing | null;
  cultivarHref?: string | null;
  cultivarReferenceImage?: OptimizedImageSource | null;
  onNameSyncPendingChange?: (pending: boolean) => void;
  onNameChange?: (name: string) => void;
  onMutationSuccess?: (listing: ListingCollectionItem) => void;
}

export function AhsListingLink({
  listing,
  linkedAhs,
  cultivarHref,
  cultivarReferenceImage,
  onNameSyncPendingChange,
  onNameChange,
  onMutationSuccess,
}: AhsListingLinkProps) {
  const { linkAhs, unlinkAhs, syncAhsName } = useDashboardDb();
  const [isSaving, setIsSaving] = useState(false);

  async function updateAhsListing(selected: AhsSearchResult | null) {
    setIsSaving(true);
    try {
      let updatedListing: ListingCollectionItem;
      if (selected?.name) {
        if (!selected.cultivarReferenceId) {
          toast.error("Selected listing is not available for cultivar link.");
          return;
        }

        const shouldUpdateName =
          !listing.title || listing.title === LISTING_CONFIG.DEFAULT_NAME;

        if (shouldUpdateName) onNameSyncPendingChange?.(true);
        updatedListing = await linkAhs({
          id: listing.id,
          cultivarReferenceId: selected.cultivarReferenceId,
          syncName: shouldUpdateName,
        });

        // Notify parent about name change
        if (shouldUpdateName) {
          onNameChange?.(selected.name);
        }
      } else {
        updatedListing = await unlinkAhs({
          id: listing.id,
        });
      }

      toast.success(
        selected
          ? "Listing linked successfully"
          : "Listing unlinked successfully",
      );
      onMutationSuccess?.(updatedListing);
    } catch (error) {
      toast.error(
        selected ? "Failed to link listing" : "Failed to unlink listing",
        { description: getErrorMessage(error) },
      );
      reportError({
        error: normalizeError(error),
        context: { source: "AhsListingLink" },
      });
    } finally {
      onNameSyncPendingChange?.(false);
      setIsSaving(false);
    }
  }

  async function syncName() {
    setIsSaving(true);
    try {
      onNameSyncPendingChange?.(true);
      const updatedListing = await syncAhsName({
        id: listing.id,
      });
      if (updatedListing.title) {
        onNameChange?.(updatedListing.title);
      }
      toast.success("Name synced successfully");
      onMutationSuccess?.(updatedListing);
    } catch (error) {
      toast.error("Failed to sync name", {
        description: getErrorMessage(error),
      });
      reportError({
        error: normalizeError(error),
        context: { source: "AhsListingLink" },
      });
    } finally {
      onNameSyncPendingChange?.(false);
      setIsSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {linkedAhs ? (
        <Card>
          <CardHeader>
            <CardTitle>Linked to {linkedAhs.name}</CardTitle>
            <CardDescription>Data from the AHS database.</CardDescription>
            <div className="flex flex-wrap gap-2">
              {listing.title !== linkedAhs.name && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={syncName}
                  disabled={isSaving}
                >
                  {isSaving ? "Syncing..." : "Sync Name"}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => updateAhsListing(null)}
                disabled={isSaving}
              >
                {isSaving ? "Unlinking..." : "Unlink"}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <AhsListingDisplay
              ahsListing={linkedAhs}
              cultivarHref={cultivarHref}
              cultivarReferenceImage={cultivarReferenceImage}
            />
          </CardContent>
        </Card>
      ) : (
        <AhsListingSelect
          onSelect={(result) => updateAhsListing(result)}
          disabled={isSaving}
        />
      )}
    </div>
  );
}

export function AhsListingLinkSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-8 w-20" />
          </div>
          <Skeleton className="h-4 w-64" />
        </CardHeader>
      </Card>
    </div>
  );
}
