import { ArrowRight, ImagePlus, Link2, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  ProUpgrade,
  ProUpgradeOffer,
  ProUpgradeTitle,
} from "@/components/pro-upgrade";
import { cn } from "@/lib/utils";
import { trackPlaygroundStage } from "@/app/catalog-importer/preview/events";
import type { selectPlaygroundListingsForImport } from "../_lib/playground-import";
import styles from "../playground.module.css";

export function PlaygroundShareDialog({
  selection,
  selectedCount = selection?.selectedIds?.size,
  photos,
  dirty,
  guest,
  trackPrepared,
  hasPrices,
  disabled,
  onPublish,
  onSignIn,
}: {
  selection?: ReturnType<typeof selectPlaygroundListingsForImport>;
  selectedCount?: number;
  photos?: boolean;
  dirty?: boolean;
  guest: boolean;
  trackPrepared?: (stage: "playground_offer_viewed") => void;
  hasPrices: boolean;
  disabled: boolean;
  onPublish: () => void;
  onSignIn?: () => void;
}) {
  const { sharedListTitle, duplicates = 0 } = selection ?? {};
  const activeCount = selectedCount && selectedCount > 0 ? selectedCount : null;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) return;
        trackPrepared?.("playground_offer_viewed");
        if (guest) {
          if (photos) trackPlaygroundStage("playground_photos_clicked");
          trackPlaygroundStage("playground_offer_viewed");
        }
      }}
    >
      <DialogTrigger asChild>
        {photos ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={(event) => {
              if (event.currentTarget.form?.reportValidity() === false)
                event.preventDefault();
            }}
            className="self-start max-sm:h-11"
          >
            <ImagePlus aria-hidden="true" />
            Add photos
            <LockKeyhole aria-hidden="true" className="text-muted-foreground" />
          </Button>
        ) : (
          <Button
            type="button"
            className="px-2 max-sm:h-11 sm:px-4"
            aria-label={
              activeCount
                ? `Get my catalog link for ${activeCount.toLocaleString()} ${activeCount === 1 ? "listing" : "listings"}`
                : "Get my catalog link"
            }
            disabled={disabled}
          >
            <Link2 aria-hidden="true" className="max-sm:hidden" />
            <span>
              Get <span className="max-sm:hidden">my </span>
              <span className="max-[400px]:hidden">catalog </span>link
            </span>
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        className={cn(
          styles.dialog,
          "text-foreground h-auto max-h-[92dvh] max-w-md gap-0 rounded-xl border-0 max-sm:w-[calc(100%-1.5rem)] max-sm:p-5",
        )}
      >
        <ProUpgrade className="gap-5">
          <div className="space-y-2">
            <DialogTitle asChild>
              <ProUpgradeTitle className="pr-6">
                {photos ? "Add your own photos" : "Share your catalog"}
              </ProUpgradeTitle>
            </DialogTitle>
            {photos && (
              <p className="text-muted-foreground text-sm text-pretty">
                Upload your photos to saved listings in your Pro catalog.
              </p>
            )}
          </div>
          <ProUpgradeOffer
            stacked
            hasPrices={hasPrices}
            details={
              <div className="text-muted-foreground space-y-1">
                <DialogDescription>
                  {activeCount
                    ? `After checkout, review ${activeCount.toLocaleString()} selected ${activeCount === 1 ? "listing" : "listings"} before publishing.`
                    : "After checkout, choose what to publish."}
                </DialogDescription>
                {sharedListTitle ? (
                  <p className="wrap-anywhere" data-sentry-mask>
                    List: {sharedListTitle}
                  </p>
                ) : null}
                {duplicates > 0 && (
                  <p>
                    {duplicates.toLocaleString()}{" "}
                    {duplicates === 1
                      ? "possible duplicate needs"
                      : "possible duplicates need"}{" "}
                    review before publishing.
                  </p>
                )}
              </div>
            }
          >
            <div className="flex items-center gap-2">
              <DialogClose asChild>
                <Button
                  type="button"
                  className="h-11 flex-1"
                  disabled={disabled}
                  onClick={onPublish}
                >
                  {dirty
                    ? "Save edits and continue"
                    : photos
                      ? "Continue with Pro"
                      : "Publish with Pro"}{" "}
                  <ArrowRight aria-hidden="true" />
                </Button>
              </DialogClose>
              {onSignIn && !disabled && (
                <DialogClose asChild>
                  <Button
                    type="button"
                    variant="link"
                    className="h-11 px-2"
                    onClick={onSignIn}
                  >
                    Sign in
                  </Button>
                </DialogClose>
              )}
            </div>
          </ProUpgradeOffer>
        </ProUpgrade>
      </DialogContent>
    </Dialog>
  );
}
