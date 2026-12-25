"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { setPreviewAnalyticsEnabled, trackPreview } from "./events";
import { preparePreviewCopy } from "./handoff";
import { PreviewCatalogView } from "./preview-catalog";
import type { PreviewCatalog } from "./types";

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
  return response.ok ? ((await response.json()) as PreviewCatalog) : null;
}

export function PreviewScreen() {
  const [attempt, setAttempt] = useState(0);
  const [catalog, setCatalog] = useState<PreviewCatalog | null | undefined>();

  useEffect(() => {
    const url = new URL(window.location.href);
    const token =
      url.pathname === "/playground"
        ? url.searchParams.get("catalog")
        : url.hash.slice(1);
    if (url.hash && token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
      window.history.replaceState(
        window.history.state,
        "",
        `/playground?catalog=${token}`,
      );
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setCatalog(null);
    }, 20_000);
    void lookup(token ?? "", controller.signal)
      .catch(() => null)
      .then((data) => {
        window.clearTimeout(timer);
        if (!controller.signal.aborted) setCatalog(data);
      });
    const onReturn = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onReturn);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      window.removeEventListener("pageshow", onReturn);
    };
  }, [attempt]);

  if (catalog) return <CatalogScreen catalog={catalog} />;

  return (
    <main className="m-auto max-w-md space-y-4 p-6 text-center">
      {catalog === undefined ? (
        <p role="status">Opening the catalog…</p>
      ) : (
        <>
          <h1 className="text-2xl font-semibold">Preview unavailable</h1>
          <p>
            Check the catalog link and try again. If it expired, ask for a new
            link.
          </p>
          <Button
            onClick={() => {
              setCatalog(undefined);
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </Button>
        </>
      )}
    </main>
  );
}

const errors = {
  conflict:
    "This browser has a saved draft. Open it before you make another copy.",
  storage:
    "This browser could not save a copy. Check its storage settings and try again.",
  network: "Could not connect. Check your connection and try again.",
  invalid: "Could not prepare this catalog. Ask for a new preview.",
  unknown: "Could not prepare a copy. Please try again.",
};

function errorReason(error: unknown): keyof typeof errors {
  if (error instanceof Error && "reason" in error) {
    const { reason } = error;
    if (
      reason === "conflict" ||
      reason === "storage" ||
      reason === "network" ||
      reason === "invalid"
    )
      return reason;
  }
  return "unknown";
}

function CatalogScreen({ catalog }: { catalog: PreviewCatalog }) {
  const consent = useRef(false);
  const engaged = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<keyof typeof errors | null>(null);
  const { previewId } = catalog;

  function engage(event: React.SyntheticEvent) {
    if (
      !event.isTrusted ||
      !consent.current ||
      engaged.current ||
      !(event.target instanceof Element) ||
      event.target.closest("[data-preview-control]")
    )
      return;
    engaged.current = true;
    trackPreview(previewId, "engaged");
  }

  async function prepare(intent: "edit" | "upgrade") {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    trackPreview(previewId, intent);
    try {
      const { destination, projectId } = await preparePreviewCopy(
        catalog,
        intent,
      );
      const next = new URL(destination, window.location.origin);
      if (next.origin !== window.location.origin) throw new Error();
      trackPreview(previewId, `${intent}_ready`, { projectId });
      window.location.assign(next.href);
    } catch (error) {
      const reason = errorReason(error);
      trackPreview(previewId, "handoff_error", { reason });
      setFailure(reason);
      setBusy(false);
    }
  }

  return (
    <div
      onClickCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("a, button, [role=button]")
        )
          engage(event);
      }}
      onInputCapture={engage}
      onChangeCapture={engage}
    >
      <PreviewCatalogView
        catalog={catalog}
        onEdit={() => void prepare("edit")}
        onUpgrade={() => void prepare("upgrade")}
        onTrack={(event) => {
          if (engaged.current) trackPreview(previewId, event);
        }}
        busy={busy}
        error={failure && errors[failure]}
        recovery={
          failure === "conflict" && (
            <p
              data-preview-control
              className="mt-3 flex flex-wrap gap-4 underline print:hidden"
            >
              {[
                ["/playground", "Open saved list"],
                ["/catalog-importer", "Open saved catalog"],
              ].map(([href, label]) => (
                <a key={href} href={href}>
                  {label}
                </a>
              ))}
            </p>
          )
        }
        controls={
          <div
            data-preview-control
            className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-sm print:hidden"
          >
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                autoComplete="off"
                aria-describedby="sharing-details"
                onChange={(event) => {
                  consent.current = event.currentTarget.checked;
                  engaged.current = false;
                  setPreviewAnalyticsEnabled(consent.current);
                }}
              />
              Share usage to improve this preview
            </label>
            <details className="max-w-xl">
              <summary className="cursor-pointer underline underline-offset-2">
                Details
              </summary>
              <p id="sharing-details" className="py-2">
                Share actions and error categories for this preview. Link this
                draft to checkout and Pro, including a Playground handoff within
                15 minutes. No search text or catalog contents.
              </p>
            </details>
          </div>
        }
      />
    </div>
  );
}
