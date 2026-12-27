// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse, type NextMiddleware } from "next/server";

const { authMock, redirectToSignInMock } = vi.hoisted(() => ({
  redirectToSignInMock: vi.fn(),
  authMock: vi.fn(),
}));
const signInUrl = "https://accounts.daylilycatalog.com/sign-in";

function expectSignInRedirect(response: unknown) {
  const redirect = response as Response | null | undefined;

  expect(redirect?.status).toBe(307);
  expect(redirect?.headers.get("location")).toBe(signInUrl);
}

vi.mock("@clerk/nextjs/server", async (importOriginal) => ({
  clerkMiddleware:
    (
      handler: (
        auth: typeof authMock,
        req: NextRequest,
      ) => Promise<Response | undefined>,
    ) =>
    (req: NextRequest) =>
      handler(authMock, req),
  createRouteMatcher: (
    await importOriginal<typeof import("@clerk/nextjs/server")>()
  ).createRouteMatcher,
}));

describe("seller funnel proxy protection", () => {
  let proxy: NextMiddleware;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();

    redirectToSignInMock.mockReturnValue(NextResponse.redirect(signInUrl));

    authMock.mockResolvedValue({
      isAuthenticated: true,
      redirectToSignIn: redirectToSignInMock,
    });

    ({ proxy } = await import("@/proxy"));
  });

  it("allows MCP resource discovery without Clerk authentication or public HTML caching", async () => {
    const response = await proxy(
      new NextRequest(
        "https://daylilycatalog.com/.well-known/oauth-protected-resource/api/mcp/server",
      ),
      {} as Parameters<NextMiddleware>[1],
    );

    expect(response).toBeUndefined();
    expect(authMock).not.toHaveBeenCalled();
    expect(redirectToSignInMock).not.toHaveBeenCalled();
  });

  it("adds Cloudflare-only cache directives to public HTML document routes", async () => {
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];
    const publicDocumentUrls = [
      "http://localhost:3000/",
      "http://localhost:3000/catalogs",
      "http://localhost:3000/cultivar/blue-crush",
      "http://localhost:3000/cultivars",
      "http://localhost:3000/cultivars?q=blue&yearMin=2020",
      "http://localhost:3000/privacy",
      "http://localhost:3000/start-membership",
      "http://localhost:3000/support",
      "http://localhost:3000/terms",
      "http://localhost:3000/guides/growing/soil",
      "http://localhost:3000/plantfancygardens",
      "http://localhost:3000/plantfancygardens/page/2",
      "http://localhost:3000/plantfancygardens/alienation",
    ];

    for (const url of publicDocumentUrls) {
      const request = new NextRequest(url, {
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
        },
      });

      const response = await proxy(request, middlewareEvent);

      expect(response?.headers.get("cloudflare-cdn-cache-control")).toBe(
        "public, max-age=43200, stale-while-revalidate=604800, stale-if-error=86400",
      );
      expect(response?.headers.get("cache-tag")).toBe("daylily-public-html");
    }

    expect(authMock).not.toHaveBeenCalled();
  });

  it("keeps the shared catalog, later pages and listing details current", async () => {
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];
    const url = "https://daylilycatalog.com";
    for (const path of [
      "/cedar-hill?live=1",
      "/cedar-hill/ruby-spider?live=1",
      "/63/6263?live=1",
      "/cedar-hill/page/2?live=1",
    ]) {
      const shared = await proxy(
        new NextRequest(new URL(path, url)),
        middlewareEvent,
      );
      expect(shared?.headers.get("cloudflare-cdn-cache-control"), path).toBe(
        "no-store",
      );
      expect(shared?.headers.get("cache-control")).toContain("no-store");
      expect(shared?.headers.has("cache-tag")).toBe(false);
    }

    for (const path of [
      "/cedar-hill",
      "/cedar-hill?live=0",
      "/cedar-hill/ruby-spider",
      "/cedar-hill/ruby-spider?live=0",
      "/cedar-hill/page/2",
      "/cultivar/ruby-spider?live=1",
      "/cultivars?live=1",
      "/catalogs?live=1",
      "/playground?live=1",
      "/guides/growing/soil?live=1",
      "/?live=1",
    ]) {
      const regular = await proxy(
        new NextRequest(new URL(path, url)),
        middlewareEvent,
      );
      expect(
        regular?.headers.get("cloudflare-cdn-cache-control"),
        path,
      ).toContain("max-age=43200");
    }
  });

  it("adds public HTML cache directives to crawler-shaped route requests", async () => {
    const request = new NextRequest("http://localhost:3000/plantfancygardens");
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(response?.headers.get("cloudflare-cdn-cache-control")).toBe(
      "public, max-age=43200, stale-while-revalidate=604800, stale-if-error=86400",
    );
    expect(authMock).not.toHaveBeenCalled();
  });

  it("does not add public HTML cache directives to excluded or variant routes", async () => {
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    for (const url of [
      "http://localhost:3000/catalog-importer",
      "http://localhost:3000/catalogs/extra",
      "http://localhost:3000/catalog/legacy-listing",
      "http://localhost:3000/onboarding",
      "http://localhost:3000/plantfancygardens/search",
      "http://localhost:3000/sign-in",
      "http://localhost:3000/api/trpc/public.getListings",
      "http://localhost:3000/llms.txt",
    ]) {
      const request = new NextRequest(url, {
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
        },
      });

      const response = await proxy(request, middlewareEvent);

      expect(
        response?.headers.get("cloudflare-cdn-cache-control") ?? null,
      ).toBeNull();
      expect(response?.headers.get("cache-tag") ?? null).toBeNull();
    }

    const rscRequest = new NextRequest(
      "http://localhost:3000/plantfancygardens?_rsc=test",
      {
        headers: {
          accept: "text/x-component",
          rsc: "1",
        },
      },
    );
    const rscResponse = await proxy(rscRequest, middlewareEvent);

    expect(rscResponse?.headers.get("cache-control")).toBe("no-store");
    expect(rscResponse?.headers.get("cloudflare-cdn-cache-control")).toBeNull();

    const prefetchRequest = new NextRequest(
      "http://localhost:3000/plantfancygardens",
      {
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
          "sec-purpose": "prefetch",
        },
      },
    );
    const prefetchResponse = await proxy(prefetchRequest, middlewareEvent);

    expect(
      prefetchResponse?.headers.get("cloudflare-cdn-cache-control") ?? null,
    ).toBeNull();
  });

  it("uses only Authorization and Clerk session as credential signals", async () => {
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    for (const headers of [
      new Headers({ authorization: "Bearer test-token" }),
      new Headers({ cookie: "__session=test-session" }),
      new Headers({ cookie: "__session_abcd1234=test-session" }),
    ]) {
      const request = new NextRequest(
        "http://localhost:3000/plantfancygardens",
        { headers },
      );
      const response = await proxy(request, middlewareEvent);

      expect(
        response?.headers.get("cloudflare-cdn-cache-control") ?? null,
      ).toBeNull();
    }

    const anonymousResponse = await proxy(
      new NextRequest("http://localhost:3000/plantfancygardens", {
        headers: { cookie: "analytics_test=1" },
      }),
      middlewareEvent,
    );

    expect(
      anonymousResponse?.headers.get("cloudflare-cdn-cache-control"),
    ).toContain("public");
  });

  it("runs protected routes through Clerk before public HTML cache eligibility", async () => {
    const clerkRedirect = NextResponse.redirect(signInUrl);

    redirectToSignInMock.mockReturnValueOnce(clerkRedirect);
    authMock.mockResolvedValueOnce({
      isAuthenticated: false,
      redirectToSignIn: redirectToSignInMock,
    });

    const request = new NextRequest(
      "http://localhost:3000/dashboard/listings",
      {
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
        },
      },
    );
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(authMock).toHaveBeenCalledTimes(1);
    expect(redirectToSignInMock).toHaveBeenCalledTimes(1);
    expectSignInRedirect(response);
    expect(
      response?.headers.get("cloudflare-cdn-cache-control") ?? null,
    ).toBeNull();
  });

  it("keeps /start-membership publicly accessible", async () => {
    const request = new NextRequest("http://localhost:3000/start-membership");
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(response?.headers.get("cloudflare-cdn-cache-control")).toBe(
      "public, max-age=43200, stale-while-revalidate=604800, stale-if-error=86400",
    );
    expect(authMock).not.toHaveBeenCalled();
    expect(redirectToSignInMock).not.toHaveBeenCalled();
  });

  it("keeps the legacy onboarding redirect public", async () => {
    const request = new NextRequest("http://localhost:3000/onboarding");
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(response).toBeUndefined();
    expect(authMock).not.toHaveBeenCalled();
  });

  it.each(["/dashboard-daylilies?v=abc", "/dashboardgarden/ruby-spider"])(
    "opens a grower's public link at %s without a sign-in redirect",
    async (path) => {
      authMock.mockResolvedValue({
        isAuthenticated: false,
        redirectToSignIn: redirectToSignInMock,
      });
      const request = new NextRequest(
        new URL(path, "https://daylilycatalog.com"),
        {
          headers: { accept: "text/html" },
        },
      );
      await proxy(request, {} as Parameters<NextMiddleware>[1]);
      expect(authMock).not.toHaveBeenCalled();
      expect(redirectToSignInMock).not.toHaveBeenCalled();
    },
  );

  it("allows authenticated dashboard access", async () => {
    const request = new NextRequest("http://localhost:3000/dashboard/listings");
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(authMock).toHaveBeenCalledTimes(1);
    expect(response).toBeUndefined();
    expect(redirectToSignInMock).not.toHaveBeenCalled();
  });

  it.each([
    "/dashboard",
    "/dashboard/",
    "/dashboard/listings",
    "/dashboard/imports?import_id=sample",
  ])(
    "redirects signed-out document visits to %s through Clerk",
    async (path) => {
      const clerkRedirect = NextResponse.redirect(signInUrl);

      redirectToSignInMock.mockReturnValueOnce(clerkRedirect);
      authMock.mockResolvedValueOnce({
        isAuthenticated: false,
        redirectToSignIn: redirectToSignInMock,
      });

      const request = new NextRequest(new URL(path, "http://localhost:3000"), {
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
        },
      });
      const middlewareEvent = {} as Parameters<NextMiddleware>[1];

      const response = await proxy(request, middlewareEvent);

      expect(authMock).toHaveBeenCalledTimes(1);
      expect(redirectToSignInMock).toHaveBeenCalledTimes(1);
      expect(redirectToSignInMock).toHaveBeenCalledWith({
        returnBackUrl: new URL(path, "http://localhost:3000"),
      });
      expectSignInRedirect(response);
    },
  );

  it("uses forwarded host headers for protected document redirect URLs", async () => {
    const clerkRedirect = NextResponse.redirect(signInUrl);

    redirectToSignInMock.mockReturnValueOnce(clerkRedirect);
    authMock.mockResolvedValueOnce({
      isAuthenticated: false,
      redirectToSignIn: redirectToSignInMock,
    });

    const request = new NextRequest("http://0.0.0.0:3000/dashboard/listings", {
      headers: {
        accept: "text/html",
        "sec-fetch-dest": "document",
        "x-forwarded-host": "dev.daylilycatalog.com",
        "x-forwarded-proto": "https",
      },
    });
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(authMock).toHaveBeenCalledTimes(1);
    expect(redirectToSignInMock).toHaveBeenCalledWith({
      returnBackUrl: new URL(
        "/dashboard/listings",
        "https://dev.daylilycatalog.com",
      ),
    });
    expectSignInRedirect(response);
  });

  it("returns 404 without redirect for unauthenticated dashboard RSC requests", async () => {
    authMock.mockResolvedValueOnce({
      isAuthenticated: false,
      redirectToSignIn: redirectToSignInMock,
    });

    const request = new NextRequest(
      "http://localhost:3000/dashboard/listings?_rsc=test",
      {
        headers: {
          accept: "text/x-component",
          "next-url": "/dashboard",
          "sec-fetch-dest": "empty",
        },
      },
    );
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(authMock).toHaveBeenCalledTimes(1);
    expect(redirectToSignInMock).not.toHaveBeenCalled();
    expect(response?.status).toBe(404);
    expect(response?.headers.get("location")).toBeNull();
    expect(response?.headers.get("cache-control")).toBe("no-store");
  });

  it("redirects unauthenticated subscribe success document navigations through Clerk", async () => {
    const clerkRedirect = NextResponse.redirect(signInUrl);

    redirectToSignInMock.mockReturnValueOnce(clerkRedirect);
    authMock.mockResolvedValueOnce({
      isAuthenticated: false,
      redirectToSignIn: redirectToSignInMock,
    });

    const request = new NextRequest(
      "http://localhost:3000/subscribe/success?redirect=/dashboard",
      {
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
        },
      },
    );
    const middlewareEvent = {} as Parameters<NextMiddleware>[1];

    const response = await proxy(request, middlewareEvent);

    expect(authMock).toHaveBeenCalledTimes(1);
    expect(redirectToSignInMock).toHaveBeenCalledWith({
      returnBackUrl: new URL(
        "/subscribe/success?redirect=/dashboard",
        "http://localhost:3000",
      ),
    });
    expectSignInRedirect(response);
  });
});
