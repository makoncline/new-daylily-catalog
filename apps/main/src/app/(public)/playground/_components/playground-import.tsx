"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { trackPlaygroundReady } from "@/app/catalog-importer/preview/events";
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
import type { TempPreviewRow } from "../_lib/temp-list";

// eslint-disable-next-line shadcn/no-unknown-classes, shadcn/no-restyle -- PostHog uses this marker to exclude private text from recordings.
const privateLabel = "ph-no-capture wrap-anywhere";

export function PlaygroundImport({
  rows,
  disabled,
  pendingReviewCount = 0,
}: {
  rows: TempPreviewRow[];
  disabled: boolean;
  pendingReviewCount?: number;
}) {
  const router = useRouter();
  const [continuing, setContinuing] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<{
    intent: PlaygroundHandoffIntent;
    draft: CatalogImporterDraft;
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
  const cannotContinue = disabled || !count || continuing;
  const checkingViewer = viewer.isPending;
  const viewerState = viewer.data ?? null;
  const isPro = viewerState === "pro";
  const showSignIn = viewerState === null || viewerState === "anonymous";

  async function runHandoff(
    intent: PlaygroundHandoffIntent,
    approvedDraft?: CatalogImporterDraft,
  ) {
    if (busy.current || cannotContinue) return;
    busy.current = true;
    setContinuing(true);
    setError(null);
    try {
      const result = await preparePlaygroundHandoff(
        selection,
        intent,
        approvedDraft,
      );
      if (result.status === "confirm-overwrite") {
        setPrompt({ intent, draft: result.draft });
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
          className="text-muted-foreground flex items-center gap-2 py-2 text-sm"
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
                : "Sell your daylilies with one link"}
            </h3>
            <p className="max-w-md text-pretty">
              {isPro
                ? disabled || !count
                  ? "Choose which listings to import."
                  : count === 1
                    ? "Review your listing before you import it."
                    : `Choose which of your ${count.toLocaleString()} listings to import.`
                : "Buyers pick daylilies from your catalog and email you their list."}
            </p>
            {!isPro ? (
              <p className="text-foreground pt-0.5 font-medium sm:pt-1">
                {SUBSCRIPTION_CONFIG.OFFER.MONTHLY_USD}/month or{" "}
                {SUBSCRIPTION_CONFIG.OFFER.ANNUAL_USD}/year
              </p>
            ) : null}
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
            {pendingReviewCount > 0 ? (
              <p>
                {pendingReviewCount.toLocaleString()} unreviewed{" "}
                {pendingReviewCount === 1 ? "entry stays" : "entries stay"} in
                Playground review.
              </p>
            ) : null}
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
              Replace your saved import draft?
            </AlertDialogTitle>
            <AlertDialogDescription className={privateLabel} data-sentry-mask>
              Continuing replaces{" "}
              {prompt?.draft.parsedSpreadsheet?.fileName ?? "the saved import"}{" "}
              and its changes in this browser. Your Playground catalog stays
              saved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel disabled={continuing}>
              Keep existing draft
            </AlertDialogCancel>
            <Button asChild variant="outline">
              <Link href="/catalog-importer">Open existing import</Link>
            </Button>
            <AlertDialogAction
              disabled={cannotContinue}
              onClick={(event) => {
                event.preventDefault();
                if (prompt) void runHandoff(prompt.intent, prompt.draft);
              }}
            >
              {continuing ? <Spinner data-icon="inline-start" /> : null}
              Replace draft and continue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
