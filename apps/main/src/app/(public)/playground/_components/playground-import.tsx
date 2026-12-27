"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PlaygroundProPrice } from "./playground-pro-price";
import { FirstPrice } from "./first-playground-price";
import {
  trackPlaygroundStage,
  trackPlaygroundReady,
} from "@/app/catalog-importer/preview/events";
import { capturePosthogEvent } from "@/lib/analytics/posthog";
import { getCatalogImportTelemetryCounts } from "@/lib/catalog-importer";
import type { CatalogImporterDraft } from "@/lib/catalog-importer-draft";
import { getQueryClient } from "@/trpc/query-client";
import {
  fetchPlaygroundViewerState,
  PLAYGROUND_VIEWER_QUERY_KEY,
  PLAYGROUND_VIEWER_TIMEOUT_MS,
  preparePlaygroundHandoff,
  selectPlaygroundListingsForImport,
  type PlaygroundHandoffIntent,
} from "../_lib/playground-import";
import { PlaygroundBuyerPreview } from "./playground-buyer-preview";
import type { TempPreviewRow } from "../_lib/temp-list";

// eslint-disable-next-line shadcn/no-unknown-classes, shadcn/no-restyle -- PostHog uses this marker to exclude private text from recordings.
const privateLabel = "ph-no-capture wrap-anywhere";

export function PlaygroundImport({
  rows,
  disabled,
  hasPriceError = false,
  review,
}: {
  rows: TempPreviewRow[];
  disabled: boolean;
  hasPriceError?: boolean;
  review?: {
    count: number;
    ready: number;
    saved: boolean;
    onReview: () => void;
  };
}) {
  const router = useRouter();
  const [continuing, setContinuing] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<{
    intent: PlaygroundHandoffIntent;
    draft: CatalogImporterDraft;
    update: boolean;
  } | null>(null);

  const viewer = useQuery(
    {
      queryKey: PLAYGROUND_VIEWER_QUERY_KEY,
      queryFn: async () => {
        const viewerState = await fetchPlaygroundViewerState(
          PLAYGROUND_VIEWER_TIMEOUT_MS,
        );
        if (!viewerState) {
          throw new Error("Could not check your account.");
        }
        return viewerState;
      },
      gcTime: 0,
      staleTime: 0,
      retry: false,
      networkMode: "always",
      refetchOnMount: "always",
    },
    getQueryClient(),
  );

  function reset() {
    busy.current = false;
    setContinuing(false);
  }

  const refetchViewer = viewer.refetch;
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      reset();
      if (event.persisted) void refetchViewer({ cancelRefetch: true });
    }
    // Public routes do not mount QueryClientProvider, so recheck on tab activation here.
    function onVisibilityChange() {
      if (document.visibilityState === "visible")
        void refetchViewer({ cancelRefetch: true });
    }
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refetchViewer]);

  const selection = useMemo(
    () => selectPlaygroundListingsForImport(rows),
    [rows],
  );
  const count = selection.valid.length;
  const priced = selection.previewRows.filter(
    ({ listing }) => listing.price !== null,
  ).length;
  const displayOnly = count > 0 && !priced;
  const benefit = displayOnly
    ? "Add prices so buyers can put flowers in their cart and email you their list."
    : priced < selection.previewRows.length
      ? "Buyers can pick priced flowers and email you their list."
      : "Buyers pick daylilies from your catalog and email you their list.";
  const cannotContinue =
    disabled ||
    hasPriceError ||
    !count ||
    continuing ||
    review?.saved === false;
  const checkingViewer = viewer.isPending;
  const viewerState = viewer.data ?? null;
  const isPro = viewerState === "pro";
  const showSignIn = viewerState === null || viewerState === "anonymous";

  const price = useContext(FirstPrice);
  const guest =
    viewerState === "anonymous" &&
    !rows.some(({ listing }) => listing.id.startsWith("preview-"));
  useEffect(() => {
    if (
      guest &&
      !cannotContinue &&
      price?.seenId &&
      selection.valid.some(
        ({ listing }) =>
          listing.id === price.seenId && (listing.price ?? 0) > 0,
      )
    )
      trackPlaygroundStage("playground_price_visible");
  }, [guest, cannotContinue, price?.seenId, selection.valid]);

  async function runHandoff(
    intent: PlaygroundHandoffIntent,
    approvedDraft?: CatalogImporterDraft,
  ) {
    if (busy.current || cannotContinue) return;
    if (guest && intent === "continue" && !approvedDraft)
      trackPlaygroundStage("playground_pro_clicked");
    busy.current = true;
    setContinuing(true);
    setError(null);
    try {
      const result = await preparePlaygroundHandoff(
        selection,
        intent,
        approvedDraft,
      );
      if (result.status === "recover-account") {
        setPrompt(null);
        router.push(result.destination);
        return;
      }
      if (result.status !== "ready") {
        setPrompt({
          intent,
          draft: result.draft,
          update: result.status === "confirm-update",
        });
        reset();
        return;
      }

      setPrompt(null);
      capturePosthogEvent("catalog_import_previewed", {
        source: "playground",
        import_id: result.draft.projectId,
        ...getCatalogImportTelemetryCounts(result.draft.matchedRows ?? []),
      });
      if (intent !== "sign-in" && !result.destination.startsWith("/sign-in"))
        trackPlaygroundReady(result.draft, selection.rows.length);
      router.push(result.destination);
    } catch (cause) {
      if (guest && intent === "continue")
        trackPlaygroundStage("playground_handoff_failed");
      setPrompt(null);
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not continue to import. Try again.",
      );
      reset();
    }
  }

  return (
    <section
      aria-label="Save to your account"
      className="border-border flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2.5 border-y py-3 sm:gap-y-3 sm:py-4"
    >
      {checkingViewer ? (
        <p
          role="status"
          className="text-muted-foreground flex items-center gap-2 py-2 text-sm max-sm:min-h-36"
        >
          <Spinner aria-hidden="true" />
          Checking your account…
        </p>
      ) : (
        <>
          <div className="text-muted-foreground min-w-0 flex-1 basis-64 space-y-1 text-sm">
            <h3 className="text-foreground text-base font-semibold tracking-tight sm:text-lg">
              {isPro
                ? "Add to your catalog"
                : displayOnly
                  ? "Share your daylilies with one link"
                  : "Sell your daylilies with one link"}
            </h3>
            <p className="max-w-md text-pretty">
              {isPro
                ? disabled || !count
                  ? "Choose which listings to import."
                  : count === 1
                    ? "Review your listing before you import it."
                    : `Choose which of your ${count.toLocaleString()} listings to import.`
                : benefit}
              {!isPro && !cannotContinue && (
                <>
                  {" "}
                  <PlaygroundBuyerPreview
                    rows={selection.previewRows}
                    duplicates={selection.duplicates}
                    priced={priced}
                    guest={guest}
                    onPublish={() => void runHandoff("continue")}
                  />
                </>
              )}
            </p>
            {!isPro && <PlaygroundProPrice />}
            {selection.sharedListTitle ? (
              <p className={privateLabel} data-sentry-mask>
                The import page will prefill the list “
                {selection.sharedListTitle}”.
              </p>
            ) : selection.hasLists ? (
              <p>
                Import into one optional list. Your spreadsheet keeps all
                per-flower lists.
              </p>
            ) : null}
            {!disabled && selection.skipped > 0 ? (
              <p>
                {selection.skipped.toLocaleString()}{" "}
                {selection.skipped === 1 ? "listing has" : "listings have"} an
                issue and will stay in Playground.
              </p>
            ) : null}
            {selection.duplicates > 0 ? (
              <p>
                {selection.duplicates.toLocaleString()}{" "}
                {selection.duplicates === 1
                  ? "possible duplicate needs"
                  : "possible duplicates need"}{" "}
                review before import.
              </p>
            ) : null}
            {review ? (
              <div>
                <button
                  type="button"
                  className="text-primary hover:text-primary/80 min-h-9 font-medium underline underline-offset-4"
                  onClick={review.onReview}
                >
                  Review {review.count.toLocaleString()} more
                </button>
                {review.ready > 0 &&
                  ` · ${review.ready.toLocaleString()} ready to add`}
                {!review.saved && (
                  <p role="alert" className="text-destructive">
                    This review is not saved. Finish it before you leave.
                  </p>
                )}
              </div>
            ) : null}
            {hasPriceError && (
              <p role="alert" className="text-destructive">
                Correct each invalid price or select Revert.
              </p>
            )}
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
            <Button
              type="button"
              className="max-sm:h-11 max-sm:flex-1"
              disabled={cannotContinue}
              onClick={() => void runHandoff(isPro ? "review" : "continue")}
            >
              {continuing ? <Spinner data-icon="inline-start" /> : null}
              {isPro ? "Review listings" : "Publish with Pro"}
              {!continuing ? (
                <ArrowRight aria-hidden="true" data-icon="inline-end" />
              ) : null}
            </Button>
            {showSignIn ? (
              <Button
                type="button"
                variant="link"
                className="max-sm:h-11"
                disabled={cannotContinue}
                onClick={() => void runHandoff("sign-in")}
              >
                Sign in
              </Button>
            ) : null}
          </div>
        </>
      )}
      <AlertDialog
        open={!!prompt}
        onOpenChange={(open) => {
          if (!open && !continuing) setPrompt(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {prompt?.update
                ? "Review your Playground changes?"
                : "Replace your saved import draft?"}
            </AlertDialogTitle>
            <AlertDialogDescription className={privateLabel} data-sentry-mask>
              {prompt?.update ? (
                <>
                  Use your current flowers in this import. Saved listings won’t
                  change. Open a saved listing to edit it.
                </>
              ) : (
                <>
                  Continuing replaces{" "}
                  {prompt?.draft.parsedSpreadsheet?.fileName ??
                    "the saved import"}{" "}
                  and its changes in this browser. Your Playground catalog stays
                  saved.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel disabled={continuing}>
              {prompt?.update ? "Cancel" : "Keep existing draft"}
            </AlertDialogCancel>
            {!prompt?.update && (
              <Button asChild variant="outline">
                <Link href="/catalog-importer">Open existing import</Link>
              </Button>
            )}
            <AlertDialogAction
              disabled={cannotContinue}
              onClick={(event) => {
                event.preventDefault();
                if (prompt) void runHandoff(prompt.intent, prompt.draft);
              }}
            >
              {continuing ? <Spinner data-icon="inline-start" /> : null}
              {prompt?.update ? "Review changes" : "Replace draft and continue"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
