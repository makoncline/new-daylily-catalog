"use client";

import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, TRPCReactProvider, type RouterOutputs } from "@/trpc/react";
import { useParams } from "next/navigation";
import { ErrorBoundary } from "react-error-boundary";
import { ErrorFallback } from "@/components/error-fallback";
import { normalizeError, reportError } from "@/lib/error-utils";
import {
  ListingDisplay,
  ListingDisplaySkeleton,
} from "@/components/listing-display";
import { VisuallyHidden } from "@radix-ui/react-visually-hidden";
import { withPublicClientQueryCache } from "@/lib/cache/client-cache";
import { useListingDialogQueryState } from "@/hooks/use-listing-dialog-query-state";

type Listing = RouterOutputs["public"]["getListings"][number];

interface ViewListingDialogProps {
  listings: Listing[];
}

export function ViewListingDialog({ listings }: ViewListingDialogProps) {
  const { viewingId, closeListing } = useListingDialogQueryState();
  const params = useParams<{ userSlugOrId: string }>();
  if (!viewingId) {
    return null;
  }

  const currentListing = listings.find((listing) => listing.id === viewingId);

  return (
    <ListingDialog title="View Listing" onClose={closeListing}>
      <ErrorBoundary
        fallback={<ErrorFallback resetErrorBoundary={closeListing} />}
        onError={(error, errorInfo) =>
          reportError({
            error: normalizeError(error),
            context: {
              source: "ViewListingDialog",
              errorInfo,
            },
          })
        }
      >
        {currentListing ? (
          <ListingDisplay listing={currentListing} />
        ) : params.userSlugOrId ? (
          <TRPCReactProvider>
            <FetchedListingDisplay
              listingSlugOrId={viewingId}
              userSlugOrId={params.userSlugOrId}
            />
          </TRPCReactProvider>
        ) : (
          <div className="py-4 text-center">Listing not found</div>
        )}
      </ErrorBoundary>
    </ListingDialog>
  );
}

export function ListingDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-h-[90vh] max-w-lg overflow-y-auto"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <VisuallyHidden>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>View your listing here.</DialogDescription>
          </DialogHeader>
        </VisuallyHidden>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function FetchedListingDisplay({
  listingSlugOrId,
  userSlugOrId,
}: {
  listingSlugOrId: string;
  userSlugOrId: string;
}) {
  const listingQuery = api.public.getListing.useQuery(
    {
      userSlugOrId,
      listingSlugOrId,
    },
    withPublicClientQueryCache({
      retry: false,
    }),
  );

  if (listingQuery.data) {
    return <ListingDisplay listing={listingQuery.data} />;
  }

  if (!listingQuery.error) {
    return <ListingDisplaySkeleton />;
  }

  return <div className="py-4 text-center">Listing not found</div>;
}
