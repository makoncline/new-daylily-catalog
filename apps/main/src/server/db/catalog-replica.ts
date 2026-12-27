import "server-only";

import { logEvent } from "@/lib/telemetry";
import { hasEmbeddedReplica, syncEmbeddedReplica } from "@/server/db";

let running: Promise<void> | undefined;
let queued: Promise<void> | undefined;
let nextStart = 0;

export function refreshCatalogReplica() {
  if (!hasEmbeddedReplica) return;
  if (queued) return queued;

  // Writes committed during a sync need one more pass. Batch rapid saves.
  queued = (running ?? Promise.resolve()).then(async () => {
    const wait = nextStart - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    running = queued;
    queued = undefined;
    nextStart = Date.now() + 1000;
    try {
      await syncEmbeddedReplica();
    } catch {
      logEvent("warn", "catalog_replica_sync_failed");
    } finally {
      running = undefined;
    }
  });
  return queued;
}

export async function waitForCatalogReplica() {
  const refresh = queued ?? running ?? refreshCatalogReplica();
  if (!refresh) return;
  // A slow sync must not block the existing retry and manual refresh controls.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      refresh,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 1500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
