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
  trackPreparedStage,
  type PreparedStage,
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
  type selectPlaygroundListingsForImport,
  type PlaygroundHandoffIntent,
} from "../_lib/playground-import";
import {
  TEMP_LIST_STORAGE_KEY,
  type TempListing,
  type TempPreviewRow,
} from "../_lib/temp-list";
import { isSavedTempList } from "../_lib/temp-list-store";

export function usePlaygroundViewer(listings: TempListing[]) {
  const enabled = listings.length > 0;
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
  const changedElsewhere = useRef(false);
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
    function onStorage({ key }: StorageEvent) {
      if (key === null || key === TEMP_LIST_STORAGE_KEY)
        changedElsewhere.current = true;
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("storage", onStorage);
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

  const trackPrepared = useMemo(() => {
    if (state !== "anonymous" || !listings[0]?.id.startsWith("preview-"))
      return;
    return (stage: PreparedStage) => {
      if (changedElsewhere.current || !isSavedTempList(listings)) return;
      trackPreparedStage(stage, listings);
    };
  }, [state, listings]);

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
    const guest = isOrganicGuest(selection.sourceRows);
    if (intent === "continue") {
      if (guest) trackPlaygroundStage("playground_pro_clicked");
      trackPrepared?.("playground_pro_clicked");
    }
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
    trackPrepared,
    runHandoff,
    error,
    continuing,
    checking: viewer.isFetching,
    refetch: viewer.refetch,
  };
}

export function PlaygroundImport({
  viewer,
  selection,
  shareOnly = false,
  disabled,
  signInDisabled = disabled,
  hasPriceError = false,
  review,
}: {
  viewer: ReturnType<typeof usePlaygroundViewer>;
  selection: ReturnType<typeof selectPlaygroundListingsForImport>;
  shareOnly?: boolean;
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
  const guest = viewer.isOrganicGuest(selection.sourceRows);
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

  if (shareOnly && (!viewerState || isPro)) return null;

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
    const scopedCount =
      selection.selectedIds && count > 0 ? count.toLocaleString() : null;
    return (
      <section
        aria-label="Save to your account"
        className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm"
      >
        {alerts}
        <Button
          type="button"
          variant="link"
          className="max-sm:h-11"
          disabled={cannotContinue}
          onClick={() => void viewer.runHandoff(selection, "review")}
        >
          {continuing && <Spinner data-icon="inline-start" />}
          {scopedCount
            ? `Review ${scopedCount} for my catalog`
            : "Review for my catalog"}
        </Button>
      </section>
    );
  }

  const share = (
    <PlaygroundShareDialog
      selection={selection}
      guest={guest}
      trackPrepared={viewer.trackPrepared}
      hasPrices={priced > 0}
      disabled={cannotContinue}
      onPublish={() => void viewer.runHandoff(selection, "continue")}
      onSignIn={
        showSignIn && !signInDisabled && !cannotLeave ? signIn : undefined
      }
    />
  );
  if (shareOnly) return share;
  return (
    <section
      aria-label="Save to your account"
      className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1 text-sm sm:gap-2"
    >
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
      {alerts}
    </section>
  );
}
