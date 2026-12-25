"use client";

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
import {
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

  function reset() {
    busy.current = false;
    setContinuing(false);
  }
  useEffect(() => {
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const selection = useMemo(
    () => selectPlaygroundListingsForImport(rows),
    [rows],
  );
  const count = selection.valid.length;
  const cannotContinue = disabled || !count || continuing;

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
      if (intent === "continue")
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
      className="bg-muted/40 flex min-w-0 flex-col gap-3 rounded-xl border p-4 lg:flex-row lg:items-center lg:justify-between"
    >
      <div className="text-muted-foreground min-w-0 space-y-1 text-sm">
        <p className="text-foreground font-medium">
          {disabled || !count
            ? "Import your catalog with Pro"
            : `Review ${count.toLocaleString()} ${count === 1 ? "listing" : "listings"} for your Pro catalog`}
        </p>
        <p>
          {SUBSCRIPTION_CONFIG.OFFER.MONTHLY_USD}/month or{" "}
          {SUBSCRIPTION_CONFIG.OFFER.ANNUAL_USD}/year. You choose which listings
          to import. Your Playground copy stays here.
        </p>
        {selection.sharedListTitle ? (
          <p className={privateLabel} data-sentry-mask>
            The import page will prefill the list “{selection.sharedListTitle}”.
          </p>
        ) : selection.hasLists ? (
          <p>
            Import into one optional list. Your spreadsheet keeps all per-flower
            lists.
          </p>
        ) : null}
        {!disabled && selection.skipped > 0 ? (
          <p>
            {selection.skipped.toLocaleString()}{" "}
            {selection.skipped === 1 ? "listing has" : "listings have"} an issue
            and will stay in Playground.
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
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 max-sm:flex-col max-sm:items-stretch">
        <Button
          type="button"
          disabled={cannotContinue}
          onClick={() => void runHandoff("continue")}
        >
          {continuing ? <Spinner data-icon="inline-start" /> : null}
          Continue to my catalog
          {!continuing ? (
            <ArrowRight aria-hidden="true" data-icon="inline-end" />
          ) : null}
        </Button>
        <Button
          type="button"
          variant="link"
          disabled={cannotContinue}
          onClick={() => void runHandoff("sign-in")}
        >
          Already a member? Sign in
        </Button>
      </div>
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
