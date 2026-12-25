import "server-only";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";
import { readPreview } from "@/server/catalog-importer/preview";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const canonical = new URL(getCanonicalBaseUrl());
  const unavailable = new Response(null, { status: 404, headers });
  if (
    new URL(request.url).search ||
    request.headers.get("host") !== canonical.host ||
    (site && site !== "same-origin") ||
    (origin !== canonical.origin &&
      !(origin === "null" && site === "same-origin")) ||
    request.headers.get("content-type") !== "application/octet-stream" ||
    request.headers.get("content-length") !== "43"
  )
    return unavailable;

  const catalog = await readPreview(await request.text());
  if (!catalog) return unavailable;
  return Response.json(catalog, { headers });
}
