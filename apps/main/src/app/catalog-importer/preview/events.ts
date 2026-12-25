import { z } from "zod";
import {
  getBrowserRuntimeConfig,
  isPreviewDocument,
} from "@/lib/browser-runtime-config";

const previewIdSchema = z.uuidv4();
const projectIdSchema = z
  .string()
  .regex(
    /^playground-(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|catalog-import-\d{13}-[a-z0-9]{1,13})$/,
  );
const action = z.enum([
  "engaged",
  "search",
  "empty_search",
  "sort",
  "download",
  "print",
  "source",
  "row_open",
]);
const intent = z.enum(["edit", "upgrade"]);
const failure = z.enum([
  "conflict",
  "storage",
  "network",
  "invalid",
  "unknown",
]);
const base = { preview_id: previewIdSchema, consent: z.literal(true) };

export const previewEventSchema = z.discriminatedUnion("stage", [
  z.strictObject({ ...base, stage: action }),
  z.strictObject({ ...base, stage: intent, retry: z.boolean() }),
  z.strictObject({
    ...base,
    stage: z.literal("edit_ready"),
    import_id: projectIdSchema.optional(),
  }),
  z.strictObject({
    ...base,
    stage: z.enum(["upgrade_ready", "playground_ready"]),
    import_id: projectIdSchema,
  }),
  z.strictObject({
    ...base,
    stage: z.literal("handoff_error"),
    failed_stage: intent,
    reason: failure,
  }),
]);

type PreviewEvent = z.infer<typeof previewEventSchema>;
type Intent = z.infer<typeof intent>;

function newVisit() {
  return {
    seen: new Set<PreviewEvent["stage"]>(),
    pending: undefined as Intent | undefined,
  };
}

let visits: Map<string, ReturnType<typeof newVisit>> | undefined;

let consentVersion = 0;
const markerKey = "catalog-preview:edit";
const lifetime = 15 * 60 * 1000;

function storeMarker(id?: string) {
  try {
    if (id)
      sessionStorage.setItem(
        markerKey,
        JSON.stringify({ id, expires: Date.now() + lifetime }),
      );
    else sessionStorage.removeItem(markerKey);
  } catch {
    // Blocked storage must not prevent a free copy or checkout.
  }
}

export function setPreviewAnalyticsEnabled(enabled: boolean) {
  if (enabled === true) {
    visits ??= new Map();
    // The first action can navigate immediately after a local save.
    if (
      process.env.NODE_ENV === "production" &&
      isPreviewDocument &&
      !window.location.hash &&
      !navigator.webdriver
    )
      void getBrowserRuntimeConfig().catch(() => undefined);
  } else {
    consentVersion++;
    visits = undefined;
    storeMarker();
  }
}

function optedOut(key: string) {
  // Read the posthog-js consent key without starting autocapture or replay.
  const name = `__ph_opt_in_out_${key}`;
  const cookie = document.cookie
    .split("; ")
    .find((item) => item.startsWith(name + "="));
  return [localStorage.getItem(name), cookie?.slice(name.length + 1)].some(
    (value) => value != null && value !== "1",
  );
}

async function send(event: PreviewEvent, expires?: number) {
  const version = consentVersion;
  const { posthog } = await getBrowserRuntimeConfig();
  if (
    version !== consentVersion ||
    (expires !== undefined && Date.now() >= expires) ||
    !posthog?.enabled ||
    !posthog.key ||
    !posthog.host ||
    window.location.hash ||
    optedOut(posthog.key) ||
    navigator.doNotTrack === "1" ||
    ("globalPrivacyControl" in navigator &&
      navigator.globalPrivacyControl === true)
  )
    return;

  if (event.stage === "edit_ready") storeMarker(event.preview_id);
  await fetch("/catalog-importer/preview/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    referrerPolicy: "no-referrer",
    keepalive: true,
    body: JSON.stringify(event),
  });
}

export function trackPreview(
  previewId: string,
  event: Exclude<PreviewEvent["stage"], "playground_ready">,
  details?: { projectId?: string; reason?: z.infer<typeof failure> },
): void {
  if (event === "edit" || event === "upgrade") storeMarker();
  if (
    !visits ||
    process.env.NODE_ENV !== "production" ||
    !isPreviewDocument ||
    window.location.hash ||
    navigator.webdriver ||
    !previewIdSchema.safeParse(previewId).success
  )
    return;
  const visit = visits.get(previewId) ?? newVisit();
  visits.set(previewId, visit);
  const common = {
    preview_id: previewId,
    consent: true as const,
    stage: event,
  };
  let payload: PreviewEvent;
  if (event === "edit" || event === "upgrade") {
    if (visit.pending === event) return;
    visit.pending = event;
    payload = { ...common, stage: event, retry: visit.seen.has(event) };
  } else if (event === "handoff_error") {
    if (!visit.pending) return;
    payload = {
      ...common,
      stage: event,
      failed_stage: visit.pending,
      reason: failure.safeParse(details?.reason).data ?? "unknown",
    };
    visit.pending = undefined;
  } else if (event === "edit_ready" || event === "upgrade_ready") {
    if (!visit.pending || event !== `${visit.pending}_ready`) return;
    visit.pending = undefined;
    const id = projectIdSchema.safeParse(details?.projectId).data;
    if (id) payload = { ...common, stage: event, import_id: id };
    else if (event === "edit_ready" && details?.projectId === undefined)
      payload = { ...common, stage: event };
    else return;
  } else {
    if (visit.seen.has(event) || !action.safeParse(event).success) return;
    payload = { ...common, stage: event };
  }
  visit.seen.add(event);
  void send(payload).catch(() => undefined);
}

const markerSchema = z.strictObject({
  id: previewIdSchema,
  expires: z.number().int(),
});

export function trackPlaygroundReady(
  draft: { projectId?: string; matchedRows: { id: string }[] | null },
  selectedCount: number,
): void {
  try {
    const raw = sessionStorage.getItem(markerKey);
    if (!raw) return;
    sessionStorage.removeItem(markerKey);
    if (
      process.env.NODE_ENV !== "production" ||
      isPreviewDocument ||
      !/^\/playground\/?$/.test(window.location.pathname) ||
      window.opener ||
      window.location.hash ||
      navigator.webdriver
    )
      return;
    const marker = markerSchema.safeParse(JSON.parse(raw)).data;
    const remaining = (marker?.expires ?? 0) - Date.now();
    const project = projectIdSchema.safeParse(draft.projectId).data;
    const rows = draft.matchedRows;
    if (
      !marker ||
      remaining <= 0 ||
      remaining > lifetime ||
      !project ||
      !rows?.length ||
      rows.length !== selectedCount
    )
      return;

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
    void send(
      {
        stage: "playground_ready",
        preview_id: marker.id,
        consent: true,
        import_id: project,
      },
      marker.expires,
    ).catch(() => undefined);
  } catch {
    // Missing or unreadable consent leaves this draft unattributed.
  }
}
