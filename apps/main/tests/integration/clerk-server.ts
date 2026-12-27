import { cookies } from "next/headers";
import { importerUser } from "./importer-user";

const clerkUser = {
  id: "user_integration_seller",
  email: "integration-seller@example.test",
  imageUrl: "",
  primaryEmailAddress: {
    emailAddress: "integration-seller@example.test",
  },
};

const authResult = {
  isAuthenticated: true,
  userId: clerkUser.id,
  redirectToSignIn: () => new Response(null, { status: 307 }),
};

const anonymousAuthResult = {
  isAuthenticated: false,
  userId: null,
  redirectToSignIn: () => new Response(null, { status: 307 }),
};

function authResultForCookie(value: string | undefined) {
  if (value === "anonymous") return anonymousAuthResult;
  if (value === "importer") return { ...authResult, userId: importerUser.id };
  return value === "other-member"
    ? { ...authResult, userId: "user_integration_other" }
    : authResult;
}

export async function auth() {
  const cookieStore = await cookies();
  return authResultForCookie(cookieStore.get("integration-auth")?.value);
}

export function createRouteMatcher(patterns: string[]) {
  return (request: { nextUrl: { pathname: string } }) =>
    patterns.some((pattern) => {
      if (pattern.endsWith("(.*)")) {
        return request.nextUrl.pathname.startsWith(pattern.slice(0, -4));
      }
      return request.nextUrl.pathname === pattern;
    });
}

export function clerkMiddleware(
  handler: (
    authenticate: () => Promise<typeof authResult | typeof anonymousAuthResult>,
    request: unknown,
    event: unknown,
  ) => unknown,
) {
  return (
    request: { cookies?: { get(name: string): { value: string } | undefined } },
    event: unknown,
  ) =>
    handler(
      async () =>
        authResultForCookie(request.cookies?.get("integration-auth")?.value),
      request,
      event,
    );
}

function browserSession(request: Request) {
  const cookies = request.headers.get("cookie")?.split(/;\s*/);
  if (cookies?.includes("__session=integration-importer"))
    return authResultForCookie("importer");
  if (cookies?.includes("__session=integration-other"))
    return authResultForCookie("other-member");
  return { isAuthenticated: false };
}

export async function clerkClient() {
  return {
    authenticateRequest: async (request: Request) => ({
      toAuth: () =>
        request.headers.get("authorization") ===
        "Bearer integration-oauth-seller"
          ? {
              isAuthenticated: true,
              userId: clerkUser.id,
              clientId: "integration-oauth-client",
              scopes: ["catalog:read", "catalog:write"],
            }
          : browserSession(request),
    }),
    users: {
      getUser: async (id: string) =>
        id === importerUser.id ? importerUser : clerkUser,
    },
  };
}
