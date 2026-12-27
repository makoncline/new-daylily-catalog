import { captureServerPosthogEvent } from "@/server/analytics/posthog-server";
import { previewEventSchema } from "../events";

export async function POST(request: Request) {
  const headers = request.headers;
  const size = Number(headers.get("content-length"));
  if (
    new URL(request.url).search ||
    headers.get("sec-fetch-site") !== "same-origin" ||
    headers.get("content-type") !== "application/json" ||
    !Number.isInteger(size) ||
    size <= 0 ||
    size > 512
  )
    return new Response(null, { status: 400 });

  if (
    headers.get("dnt") === "1" ||
    headers.get("sec-gpc") === "1" ||
    headers.has("next-router-prefetch") ||
    /prefetch|prerender/i.test(headers.get("sec-purpose") ?? "") ||
    /prefetch|prerender/i.test(headers.get("purpose") ?? "") ||
    /bot|crawler|spider|headless|preview/i.test(headers.get("user-agent") ?? "")
  )
    return new Response(null, { status: 204 });

  const result = previewEventSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!result.success) return new Response(null, { status: 400 });
  const previewId = "preview_id" in result.data ? result.data.preview_id : null;
  await captureServerPosthogEvent({
    distinctId: previewId ? `preview:${previewId}` : "playground",
    event: !previewId
      ? "playground_step"
      : result.data.stage === "playground_ready"
        ? "catalog_preview_playground_ready"
        : "catalog_preview_action",
    properties: {
      ...result.data,
      $process_person_profile: false,
      $geoip_disable: true,
    },
  });
  return new Response(null, { status: 204 });
}
