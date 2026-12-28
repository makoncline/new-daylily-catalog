import { createHash } from "node:crypto";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  playgroundImageAlt,
  playgroundMetadata as playground,
} from "@/app/(public)/playground/_seo/metadata";
import { getCanonicalBaseUrl } from "@/lib/utils/getBaseUrl";
import { isReservedProfileSlug } from "@/lib/utils/slugify";
import {
  getHomeMarkdown,
  getRequestBaseUrl,
  MCP_RESOURCE_METADATA_PATH,
} from "@/lib/agent-readiness";
import {
  PUBLIC_CLOUDFLARE_CACHE_CONTROL,
  PUBLIC_CLOUDFLARE_CACHE_CONTROL_HEADER,
} from "@/lib/public-cache-policy";

const isProtectedRoute = createRouteMatcher([
  "/dashboard",
  "/dashboard/(.*)",
  "/subscribe/success(.*)",
]);

const fastAgentDiscoveryMisses = new Set([
  "/.well-known/http-message-signatures-directory",
  "/.well-known/mcp.json",
  "/.well-known/mcp/server-cards.json",
  "/.well-known/agent-card.json",
  "/.well-known/skills/index.json",
  "/.well-known/ucp",
  "/.well-known/acp.json",
  "/sitemap-index.xml",
  "/sitemap_index.xml",
  "/sitemap.xml.gz",
  "/api",
  "/api/v1",
]);

const publicAgentDiscoveryPaths = new Set([
  "/.well-known/api-catalog",
  "/.well-known/agent-skills/index.json",
  "/.well-known/agent-skills/daylily-catalog/SKILL.md",
  "/.well-known/oauth-authorization-server",
  "/.well-known/openid-configuration",
  "/.well-known/oauth-protected-resource",
  MCP_RESOURCE_METADATA_PATH,
  "/.well-known/mcp/server-card.json",
  "/openapi.json",
  "/llms.txt",
  "/llms-full.txt",
]);

const publicHtmlFirstSegmentExclusions = new Set([
  "_next",
  ".well-known",
  "api",
  "catalog",
  "catalog-importer",
  "catalogs",
  "dashboard",
  "onboarding",
  "openapi.json",
  "sign-in",
  "sign-up",
  "subscribe",
  "trpc",
  "users",
]);

function isDocumentNavigation(req: NextRequest) {
  const accept = req.headers.get("accept") ?? "";
  const secFetchDest = req.headers.get("sec-fetch-dest");

  return (
    secFetchDest === "document" ||
    secFetchDest === "iframe" ||
    accept.includes("text/html")
  );
}

function isPrefetchRequest(req: NextRequest) {
  return (
    req.headers.get("next-router-prefetch") === "1" ||
    req.headers.get("purpose") === "prefetch" ||
    req.headers.get("sec-purpose")?.includes("prefetch") === true
  );
}

function hasAppRouterRscQuery(req: NextRequest) {
  return (
    req.nextUrl.searchParams.has("_rsc") ||
    req.url.includes("?_rsc=") ||
    req.url.includes("&_rsc=")
  );
}

function isAppRouterRscRequest(req: NextRequest) {
  return (
    hasAppRouterRscQuery(req) ||
    req.headers.get("rsc") === "1" ||
    req.headers.get("accept")?.includes("text/x-component") === true
  );
}

function hasRequestCredentials(req: NextRequest) {
  return (
    req.headers.has("authorization") ||
    req.cookies
      .getAll()
      .some(({ name }) => name === "__session" || name.startsWith("__session_"))
  );
}

function uncachedRscResponse() {
  const response = NextResponse.next();

  response.headers.set("Cache-Control", "no-store");

  return response;
}

function isPublicHtmlCloudflareCachePath(pathname: string) {
  if (pathname.includes(".")) {
    return false;
  }

  if (pathname === "/" || pathname === "/catalogs") {
    return true;
  }

  const segments = pathname.split("/").filter(Boolean);
  const [firstSegment, secondSegment] = segments;

  if (!firstSegment || publicHtmlFirstSegmentExclusions.has(firstSegment)) {
    return false;
  }

  return secondSegment !== "search";
}

function isPublicHtmlCloudflareCacheRequest(req: NextRequest) {
  return (
    (req.method === "GET" || req.method === "HEAD") &&
    !isProtectedRoute(req) &&
    !hasRequestCredentials(req) &&
    !isPrefetchRequest(req) &&
    !isAppRouterRscRequest(req) &&
    isPublicHtmlCloudflareCachePath(req.nextUrl.pathname)
  );
}

function isLiveCatalogRequest(req: NextRequest) {
  if (req.nextUrl.searchParams.get("live") !== "1") return false;

  const segments = req.nextUrl.pathname.split("/").filter(Boolean);
  const [garden, section, page] = segments;
  if (!garden || isReservedProfileSlug(garden)) return false;

  return (
    segments.length <= 2 ||
    (segments.length === 3 && section === "page" && /^\d+$/.test(page ?? ""))
  );
}

function cloudflareCachedPublicHtmlResponse() {
  const response = NextResponse.next();

  response.headers.set(
    PUBLIC_CLOUDFLARE_CACHE_CONTROL_HEADER,
    PUBLIC_CLOUDFLARE_CACHE_CONTROL,
  );
  response.headers.set("Cache-Tag", "daylily-public-html");

  return response;
}

const protectedRouteProxy = clerkMiddleware(async (auth, req) => {
  if (!isProtectedRoute(req)) {
    return undefined;
  }

  const { isAuthenticated, redirectToSignIn } = await auth();

  if (isAuthenticated) {
    return undefined;
  }

  if (isDocumentNavigation(req)) {
    const requestBaseUrl = getRequestBaseUrl(req) ?? req.nextUrl.origin;

    return redirectToSignIn({
      returnBackUrl: new URL(
        `${req.nextUrl.pathname}${req.nextUrl.search}`,
        requestBaseUrl,
      ),
    });
  }

  return new NextResponse(null, {
    status: 404,
    headers: {
      "Cache-Control": "no-store",
    },
  });
});

const previewHeaders = {
  "Cache-Control": "private, no-store, no-transform",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": `frame-ancestors 'none'; base-uri 'self'; connect-src 'self'; img-src 'self' data: blob: https://media.daylilycatalog.com; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
};

// A rewrite puts the code in Next.js scripts. A redirect puts it in Location logs.
const openCatalog = `const codes = new URLSearchParams(location.search).getAll("catalog");
const code = codes.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(codes[0]) ? codes[0] : "";
location.replace("/catalog-importer/preview" + (code ? "#" + code : ""));`;
const scriptHash = createHash("sha256").update(openCatalog).digest("base64");
const openingPage = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${playground.title}</title>
<meta name="description" content="${playground.description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${playground.title}">
<meta property="og:description" content="${playground.description}">
<meta property="og:url" content="${playground.pageUrl}">
<meta property="og:image" content="${playground.imageUrl}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${playgroundImageAlt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${playground.title}">
<meta name="twitter:description" content="${playground.description}">
<meta name="twitter:image" content="${playground.imageUrl}">
<meta name="twitter:image:alt" content="${playgroundImageAlt}">
</head><body>
<p>Opening catalog…</p><noscript>Enable JavaScript to open the catalog.</noscript>
<script data-cfasync="false">${openCatalog}</script></body></html>`;

export function proxy(req: NextRequest, event: NextFetchEvent) {
  if (
    req.nextUrl.pathname === "/playground" &&
    req.nextUrl.searchParams.has("catalog")
  ) {
    if (req.headers.get("host") !== new URL(getCanonicalBaseUrl()).host)
      return new NextResponse(null, { status: 404, headers: previewHeaders });
    return new NextResponse(openingPage, {
      headers: {
        ...previewHeaders,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-${scriptHash}'`,
      },
    });
  }
  if (req.nextUrl.pathname === "/catalog-importer/preview")
    return NextResponse.next({ headers: previewHeaders });

  if (fastAgentDiscoveryMisses.has(req.nextUrl.pathname)) {
    return new NextResponse("Not found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }

  if (publicAgentDiscoveryPaths.has(req.nextUrl.pathname)) {
    return undefined;
  }

  if (
    req.nextUrl.pathname === "/" &&
    req.headers.get("accept")?.includes("text/markdown")
  ) {
    const markdown = getHomeMarkdown(
      getRequestBaseUrl(req) ?? req.nextUrl.origin,
    );

    return new NextResponse(markdown, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "x-markdown-tokens": String(Math.ceil(markdown.length / 4)),
      },
    });
  }

  if (isAppRouterRscRequest(req) && !isProtectedRoute(req)) {
    return uncachedRscResponse();
  }

  if (isPublicHtmlCloudflareCacheRequest(req)) {
    // A buyer can reuse a grower’s link after prices or availability change.
    if (isLiveCatalogRequest(req)) {
      const response = NextResponse.next();
      response.headers.set("Cache-Control", "no-store");
      response.headers.set(PUBLIC_CLOUDFLARE_CACHE_CONTROL_HEADER, "no-store");
      return response;
    }
    return cloudflareCachedPublicHtmlResponse();
  }

  // Do not guard this call with isProtectedRoute(). Public routes such as
  // Catalog importer checkout and /api/trpc need Clerk's request context.
  // Keep the protected-route check inside the clerkMiddleware callback above.
  // https://clerk.com/docs/reference/nextjs/app-router/auth
  return protectedRouteProxy(req, event);
}

export default proxy;

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/onboarding/:path*",
    "/subscribe/success/:path*",
    "/api/trpc/:path*",
    "/.well-known/:path*",
    "/openapi.json",
    "/llms.txt",
    "/llms-full.txt",
    "/sitemap-index.xml",
    "/sitemap_index.xml",
    "/sitemap.xml.gz",
    "/api",
    "/api/v1",
    "/((?!api(?:/|$)|_next(?:/|$)|.*\\..*).*)",
    {
      source: "/:path*",
      has: [
        {
          type: "query",
          key: "_rsc",
        },
      ],
    },
    {
      source: "/:path*",
      has: [
        {
          type: "header",
          key: "rsc",
          value: "1",
        },
      ],
    },
  ],
};
