"use client";

import { useEffect, useRef, useState } from "react";
import {
  getTempListSnapshot,
  retryBlockedTempListRead,
} from "@/app/(public)/playground/_lib/temp-list-store";
import { PrivateCatalog } from "@/components/private-catalog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { trackPreview } from "./events";
import { CatalogOpenError, openSharedCatalog } from "./handoff";
import type { PreviewCatalog } from "./types";

type Conflict = NonNullable<Awaited<ReturnType<typeof openSharedCatalog>>> & {
  previewId: string;
};

async function lookup(token: string, signal: AbortSignal) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const response = await fetch("/catalog-importer/preview/lookup", {
    method: "POST",
    mode: "same-origin",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/octet-stream" },
    body: token,
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new CatalogOpenError("network");
  return (await response.json()) as PreviewCatalog;
}

function goToPlayground() {
  window.location.replace("/playground");
}

export function PreviewScreen() {
  const code = useRef<string | null>(null);
  const [request, setRequest] = useState<{ replacement?: Conflict }>({});
  const [conflict, setConflict] = useState<Conflict>();
  const [failure, setFailure] = useState<CatalogOpenError>();

  useEffect(() => {
    code.current ??= window.location.hash.slice(1);
    if (window.location.hash)
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname,
      );
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => controller.abort(), 20_000);
    let active = true;
    let previewId = request.replacement?.previewId;

    async function open() {
      if (request.replacement) {
        await request.replacement.replace(signal);
      } else {
        const current = getTempListSnapshot().listings;
        const catalog = await lookup(code.current ?? "", signal);
        signal.throwIfAborted();
        if (!catalog) throw new CatalogOpenError("invalid");
        previewId = catalog.previewId;
        trackPreview(previewId, "opened");
        const pending = await openSharedCatalog(catalog, current, signal);
        if (!active) return;
        if (pending) {
          trackPreview(previewId, "conflict");
          setConflict({ ...pending, previewId });
          return;
        }
      }
      if (!active) return;
      if (previewId) trackPreview(previewId, "ready");
      goToPlayground();
    }

    function stop() {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    }
    function onReturn(event: PageTransitionEvent) {
      if (event.persisted) goToPlayground();
    }
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", onReturn);
    void open()
      .catch((error: unknown) => {
        if (!active) return;
        if (previewId) trackPreview(previewId, "error");
        setFailure(
          error instanceof CatalogOpenError
            ? error
            : new CatalogOpenError("network"),
        );
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      stop();
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", onReturn);
    };
  }, [request]);

  if (conflict)
    return (
      <ReplaceDialog
        conflict={conflict}
        onReplace={() => {
          trackPreview(conflict.previewId, "replace");
          setConflict(undefined);
          setRequest({ replacement: conflict });
        }}
      />
    );

  return (
    <main className="m-auto max-w-md space-y-4 p-6 text-center">
      {failure ? (
        <>
          <h1 className="text-2xl font-semibold">Catalog unavailable</h1>
          <p role="alert">{failure.message}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {failure.reason !== "pending" && (
              <Button
                variant="outline"
                onClick={() => {
                  if (failure.reason === "storage") retryBlockedTempListRead();
                  setFailure(undefined);
                  setRequest({});
                }}
              >
                Try again
              </Button>
            )}
            <Button onClick={goToPlayground}>Open Playground</Button>
          </div>
        </>
      ) : (
        <p role="status">Opening Playground…</p>
      )}
    </main>
  );
}

function listingCount(count: number) {
  return `${count} ${count === 1 ? "listing" : "listings"}`;
}

function ReplaceDialog({
  conflict,
  onReplace,
}: {
  conflict: Conflict;
  onReplace: () => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string>();
  async function download() {
    setDownloading(true);
    setError(undefined);
    try {
      await conflict.download();
      trackPreview(conflict.previewId, "download");
    } catch (err) {
      trackPreview(conflict.previewId, "error");
      setError(
        err instanceof CatalogOpenError
          ? err.message
          : "Download failed. Try again.",
      );
    } finally {
      setDownloading(false);
    }
  }
  return (
    <PrivateCatalog>
      <AlertDialog
        open
        onOpenChange={(open) => {
          if (open || downloading) return;
          trackPreview(conflict.previewId, "cancel");
          goToPlayground();
        }}
      >
        <AlertDialogContent className="right-4 left-4 mx-auto w-auto translate-x-0">
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your Playground?</AlertDialogTitle>
            <AlertDialogDescription>
              Your Playground has {listingCount(conflict.currentCount)}. This
              catalog has {listingCount(conflict.incomingCount)}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              disabled={downloading}
              onClick={() => void download()}
              className="max-sm:h-11 sm:mr-auto"
            >
              {downloading ? "Preparing…" : "Download current"}
            </Button>
            <AlertDialogCancel
              className="mt-0 max-sm:h-11"
              disabled={downloading}
            >
              Cancel
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={downloading}
              onClick={onReplace}
              className="max-sm:h-11"
            >
              Replace
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </PrivateCatalog>
  );
}
