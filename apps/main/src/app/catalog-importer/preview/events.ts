import { z } from "zod";
import { isPreviewDocument } from "@/lib/browser-runtime-config";

const previewIdSchema = z.uuidv4();
const projectIdSchema = z
  .string()
  .regex(
    /^playground-(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|catalog-import-\d{13}-[a-z0-9]{1,13})$/,
  );
const stageSchema = z.enum([
  "opened",
  "conflict",
  "download",
  "cancel",
  "replace",
  "ready",
  "error",
]);
const playgroundStageSchema = z.enum([
  "playground_price_visible",
  "playground_buyer_preview",
  "playground_request_viewed",
  "playground_photos_clicked",
  "playground_offer_viewed",
  "playground_pro_clicked",
  "playground_handoff_failed",
  "playground_link_ready",
]);

const preparedStageSchema = z.enum([
  "playground_buyer_preview",
  "playground_request_viewed",
  "playground_offer_viewed",
  "playground_pro_clicked",
  "playground_print_opened",
  "playground_download_clicked",
]);
export type PreparedStage = z.infer<typeof preparedStageSchema>;

export const previewEventSchema = z.union([
  z.strictObject({ stage: playgroundStageSchema }),
  z.strictObject({
    preview_id: previewIdSchema,
    stage: z.union([stageSchema, preparedStageSchema]),
  }),
  z.strictObject({
    preview_id: previewIdSchema,
    stage: z.literal("playground_ready"),
    import_id: projectIdSchema,
  }),
]);

const seen = new Set<string>();
const markerKey = "catalog-preview:ready";
const lifetime = 15 * 60 * 1000;
const markerSchema = z.strictObject({
  id: previewIdSchema,
  expires: z.number().int(),
});

function allowsMeasurement() {
  if (
    process.env.NODE_ENV !== "production" ||
    navigator.webdriver ||
    window.location.hash ||
    new URLSearchParams(window.location.search).has("catalog") ||
    ("prerendering" in document && document.prerendering) ||
    [
      navigator.doNotTrack,
      "msDoNotTrack" in navigator && navigator.msDoNotTrack,
      "doNotTrack" in window && window.doNotTrack,
      "globalPrivacyControl" in navigator && navigator.globalPrivacyControl,
    ].some(
      (value) =>
        value === true || value === 1 || value === "1" || value === "yes",
    )
  )
    return false;

  // A runtime-config request can lose the race with location.replace. Honor any
  // PostHog opt-out on this origin and let the server check its active config.
  const prefix = "__ph_opt_in_out_";
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix) && localStorage.getItem(key) !== "1")
      return false;
  }
  return !document.cookie
    .split(/;\s*/)
    .some(
      (cookie) => cookie.startsWith(prefix) && cookie.split("=")[1] !== "1",
    );
}

function send(event: z.infer<typeof previewEventSchema>) {
  void fetch("/catalog-importer/preview/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    referrerPolicy: "no-referrer",
    keepalive: true,
    body: JSON.stringify(event),
  }).catch(() => undefined);
}

export function trackPlaygroundStage(
  stage: z.infer<typeof playgroundStageSchema>,
) {
  if (
    isPreviewDocument ||
    seen.has(stage) ||
    !playgroundStageSchema.safeParse(stage).success
  )
    return;
  const route =
    stage === "playground_link_ready"
      ? /^\/dashboard\/imports\/?$/
      : /^\/playground\/?$/;
  try {
    if (!route.test(window.location.pathname) || !allowsMeasurement()) return;
    seen.add(stage);
    send({ stage });
  } catch {
    // Storage and telemetry must never block the grower.
  }
}

export function trackPreview(
  previewId: string,
  stage: z.infer<typeof stageSchema>,
) {
  if (
    !isPreviewDocument ||
    !previewIdSchema.safeParse(previewId).success ||
    !stageSchema.safeParse(stage).success
  )
    return;
  const key = previewId + ":" + stage;
  if (seen.has(key)) return;
  seen.add(key);
  try {
    if (!allowsMeasurement()) return;
    send({ preview_id: previewId, stage });
    if (stage === "ready")
      sessionStorage.setItem(
        markerKey,
        JSON.stringify({ id: previewId, expires: Date.now() + lifetime }),
      );
  } catch {
    // Storage and telemetry must never block opening a catalog.
  }
}

function matchingPreview(rows: { id: string }[] | null, consume: boolean) {
  const raw = sessionStorage.getItem(markerKey);
  if (!raw) return;
  if (consume) sessionStorage.removeItem(markerKey);
  if (
    isPreviewDocument ||
    !/^\/playground\/?$/.test(window.location.pathname) ||
    window.opener ||
    !allowsMeasurement() ||
    !rows?.length
  )
    return;
  const marker = markerSchema.safeParse(JSON.parse(raw)).data;
  const remaining = (marker?.expires ?? 0) - Date.now();
  if (!marker || remaining <= 0 || remaining > lifetime) return;

  const prefix = `preview-${marker.id}-`;
  const ids = new Set<string>();
  for (const { id } of rows) {
    if (
      !id.startsWith(prefix) ||
      !/^[1-9]\d*$/.test(id.slice(prefix.length)) ||
      ids.has(id)
    )
      return;
    ids.add(id);
  }
  return marker.id;
}

export function trackPreparedStage(
  stage: PreparedStage,
  listings: { id: string }[],
) {
  try {
    if (!preparedStageSchema.safeParse(stage).success) return;
    const previewId = matchingPreview(listings, false);
    if (!previewId) return;
    const key = previewId + ":" + stage;
    if (seen.has(key)) return;
    seen.add(key);
    send({ preview_id: previewId, stage });
  } catch {
    // Unreadable local state leaves this action unattributed.
  }
}

export function trackPlaygroundReady(
  draft: { projectId?: string; matchedRows: { id: string }[] | null },
  selectedCount: number,
): void {
  try {
    const previewId = matchingPreview(draft.matchedRows, true);
    const project = projectIdSchema.safeParse(draft.projectId).data;
    if (!previewId || !project || draft.matchedRows?.length !== selectedCount)
      return;
    send({
      stage: "playground_ready",
      preview_id: previewId,
      import_id: project,
    });
  } catch {
    // Unreadable local state leaves this draft unattributed.
  }
}
