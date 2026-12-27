"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PlaygroundShareDialog } from "./playground-share-dialog";
import { FirstPrice } from "./first-playground-price";
import {
  trackPlaygroundStage,
  trackPlaygroundReady,
} from "@/app/catalog-importer/preview/events";
import { capturePosthogEvent } from "@/lib/analytics/posthog";
import { getCatalogImportTelemetryCounts } from "@/lib/catalog-importer";
import { getQueryClient } from "@/trpc/query-client";
import {
  fetchPlaygroundViewerState,
  PLAYGROUND_SIGN_IN_PATH,
  PLAYGROUND_VIEWER_QUERY_KEY,
  PLAYGROUND_VIEWER_TIMEOUT_MS,
  preparePlaygroundHandoff,
  selectPlaygroundListingsForImport,
  type PlaygroundHandoffIntent,
} from "../_lib/playground-import";
import { PlaygroundBuyerPreview } from "./playground-buyer-preview";
import type { TempPreviewRow } from "../_lib/temp-list";

export function usePlaygroundViewer(enabled = true) {
  const viewer = useQuery(
    {
      enabled,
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

  const router = useRouter();
  const [continuing, setContinuing] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  if (!enabled && error !== null) setError(null);

  function reset() {
    busy.current = false;
    setContinuing(false);
  }

  const refetchViewer = viewer.refetch;
  useEffect(() => {
    if (!enabled) return;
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
  }, [enabled, refetchViewer]);

  const state =
    viewer.data === "pro"
      ? ("pro" as const)
      : viewer.isFetching || viewer.isError
        ? null
        : (viewer.data ?? null);

  function isOrganicGuest(rows: TempPreviewRow[]) {
    return (
      state === "anonymous" &&
      !rows.some(({ listing }) => listing.id.startsWith("preview-"))
    );
  }

  async function runHandoff(
    selection: ReturnType<typeof selectPlaygroundListingsForImport>,
    intent: PlaygroundHandoffIntent,
  ) {
    if (busy.current || !state || !enabled) return;
    const guest = isOrganicGuest(selection.rows);
    if (guest && intent === "continue")
      trackPlaygroundStage("playground_pro_clicked");
    busy.current = true;
    setContinuing(true);
    setError(null);
    try {
      const result = await preparePlaygroundHandoff(selection, intent);
      capturePosthogEvent("catalog_import_previewed", {
        source: "playground",
        import_id: result.draft.projectId,
        ...getCatalogImportTelemetryCounts(result.draft.matchedRows ?? []),
      });
      if (!result.destination.startsWith("/sign-in"))
        trackPlaygroundReady(result.draft, selection.rows.length);
      router.push(result.destination);
    } catch (cause) {
      if (guest && intent === "continue")
        trackPlaygroundStage("playground_handoff_failed");
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not open the review. Try again.",
      );
      reset();
    }
  }

  return {
    state,
    signIn: () => router.push(PLAYGROUND_SIGN_IN_PATH),
    isOrganicGuest,
    runHandoff,
    error,
    continuing,
    checking: viewer.isFetching,
    refetch: viewer.refetch,
  };
}

export function PlaygroundImport({
  viewer,
  rows,
  disabled,
  signInDisabled = disabled,
  hasPriceError = false,
  review,
}: {
  viewer: ReturnType<typeof usePlaygroundViewer>;
  rows: TempPreviewRow[];
  disabled: boolean;
  signInDisabled?: boolean;
  hasPriceError?: boolean;
  review?: {
    count: number;
    ready: number;
    saved: boolean;
    onReview: () => void;
  };
}) {
  const { signIn, continuing, error } = viewer;
  const selection = useMemo(
    () => selectPlaygroundListingsForImport(rows),
    [rows],
  );
  const count = selection.valid.length;
  const priced = selection.previewRows.filter(
    ({ listing }) => listing.price !== null,
  ).length;
  const cannotLeave = hasPriceError || continuing || review?.saved === false;
  const cannotContinue =
    disabled || cannotLeave || !count || selection.skipped > 0;
  const viewerState = viewer.state;
  const isPro = viewerState === "pro";
  const showSignIn = viewerState === "anonymous";

  const price = useContext(FirstPrice);
  const guest = viewer.isOrganicGuest(rows);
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

  const alerts = (
    <>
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
    </>
  );

  if (!viewerState) {
    return (
      <div className="text-muted-foreground text-sm">
        {alerts}
        {viewer.checking ? (
          <p
            role="status"
            className="flex items-center gap-2 py-2 max-sm:min-h-14"
          >
            <Spinner aria-hidden="true" />
            Checking your account…
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p role="status">Could not check your account.</p>
            <Button
              type="button"
              variant="link"
              onClick={() => void viewer.refetch()}
            >
              Retry
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (isPro) {
    return (
      <section
        aria-label="Save to your account"
        className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm"
      >
        {alerts}
        {selection.skipped > 0 && !disabled && (
          <p>Check your cultivar links before you review this list.</p>
        )}
        <Button
          type="button"
          variant="link"
          className="max-sm:h-11"
          disabled={cannotContinue}
          onClick={() => void viewer.runHandoff(selection, "review")}
        >
          {continuing && <Spinner data-icon="inline-start" />}
          Review for my catalog
        </Button>
      </section>
    );
  }

  const share = (
    <PlaygroundShareDialog
      selection={selection}
      guest={guest}
      hasPrices={priced > 0}
      disabled={cannotContinue}
      onPublish={() => void viewer.runHandoff(selection, "continue")}
      onSignIn={
        showSignIn && !signInDisabled && !cannotLeave ? signIn : undefined
      }
    />
  );
  return (
    <section
      aria-label="Save to your account"
      className="text-muted-foreground sticky top-0 z-10 flex min-w-0 flex-wrap items-center gap-2 bg-[#f6f8f3] py-1 text-sm"
    >
      {!cannotContinue && (
        <PlaygroundBuyerPreview
          rows={selection.previewRows}
          duplicates={selection.duplicates}
          priced={priced}
          guest={guest}
          share={share}
        />
      )}
      {share}
      {showSignIn && (
        <Button
          type="button"
          variant="link"
          className="px-1 max-sm:h-11 sm:px-4"
          disabled={signInDisabled || cannotLeave}
          onClick={signIn}
        >
          Sign in
        </Button>
      )}
      {continuing && <Spinner aria-label="Opening your catalog" />}
      {!disabled && selection.skipped > 0 && (
        <p>
          {selection.skipped.toLocaleString()}{" "}
          {selection.skipped === 1 ? "listing needs" : "listings need"} a check
          before you publish.
        </p>
      )}
      {alerts}
    </section>
  );
}
