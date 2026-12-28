"use client";

import type { ComponentProps, ReactNode } from "react";
import { AhsListingDisplay } from "@/components/ahs-listing-display";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

type AhsDisplayProps = ComponentProps<typeof AhsListingDisplay>;

export function AhsListingLinkPanel({
  hasLink,
  linkedAhs,
  listingName,
  onSyncName,
  onUnlink,
  children,
  ...displayProps
}: Omit<AhsDisplayProps, "ahsListing"> & {
  hasLink: boolean;
  linkedAhs: AhsDisplayProps["ahsListing"] | null;
  listingName: string | null;
  onSyncName: () => void;
  onUnlink: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      {hasLink ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {linkedAhs
                ? `Linked to ${linkedAhs.name}`
                : "Cultivar link unavailable"}
            </CardTitle>
            <CardDescription>
              {linkedAhs
                ? "Data from the AHS database."
                : "Select another cultivar or unlink this listing. Then save your changes."}
            </CardDescription>
            <div className="flex flex-wrap gap-2">
              {linkedAhs && listingName !== linkedAhs.name && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onSyncName}
                >
                  Sync Name
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onUnlink}
              >
                Unlink
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {linkedAhs ? (
              <AhsListingDisplay ahsListing={linkedAhs} {...displayProps} />
            ) : (
              children
            )}
          </CardContent>
        </Card>
      ) : (
        children
      )}
    </div>
  );
}
