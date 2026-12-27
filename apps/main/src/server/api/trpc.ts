import { initTRPC, TRPCError } from "@trpc/server";
import { auth } from "@clerk/nextjs/server";
import superjson from "superjson";
import { db, hasEmbeddedReplica, replicaDb } from "@/server/db";
import { refreshCatalogReplica } from "@/server/db/catalog-replica";
import { getClerkUserData } from "@/server/clerk/sync-user";
import { ZodError } from "zod";
import {
  getErrorContext,
  getLogContext,
  logEvent,
  setErrorContext,
} from "@/lib/telemetry";
import { reportError } from "@/lib/error-utils";
import {
  logUsageOperation,
  usageInputSummary,
  usageResultSummary,
} from "@/server/observability/api-usage";
import { withLogContext } from "@/server/observability/log-context";
import { logUserMutation } from "@/server/audit/user-action-audit";

export async function getUserByClerkId(clerkUserId: string) {
  const user = await db.user.findUnique({
    where: { clerkUserId },
  });
  if (!user) {
    return null;
  }
  const clerkUserData = await getClerkUserData(user.clerkUserId);
  return { ...user, clerk: clerkUserData };
}

async function createUserFromClerk(clerkUserId: string) {
  // Use upsert to handle case where user already exists (e.g., from test seeding)
  const user = await db.user.upsert({
    where: { clerkUserId },
    update: {},
    create: {
      clerkUserId,
    },
  });
  const clerkUserData = await getClerkUserData(user.clerkUserId);
  return { ...user, clerk: clerkUserData };
}

async function getOrCreateUser(clerkUserId: string) {
  const existingUser = await getUserByClerkId(clerkUserId);
  if (existingUser) return existingUser;

  return createUserFromClerk(clerkUserId);
}

type TRPCContextUser = Awaited<ReturnType<typeof getOrCreateUser>>;

const SESSION_AUTH_TOKENS = ["session_token"] as const;

export interface TRPCContext {
  headers: Headers;
  db: typeof db;
  clerkUserId?: string | null;
  hasReplicaDb?: boolean;
  replicaDb?: typeof db;
  requestUrl?: string;
  oauthClientId?: string;
  oauthScope?: string;
  mcpToolName?: string;
}

export interface TRPCInternalContext extends TRPCContext {
  /** Confirmed tier from bearer or MCP admission: true = Pro, false = non-Pro, undefined = unresolved. */
  _confirmedActiveMembership?: boolean;
  /**
   * Auth sentinel:
   * - `undefined`: not resolved yet for this request
   * - `null`: resolved and unauthenticated
   * - object: resolved authenticated user
   */
  _authUser?: TRPCContextUser | null;
  _authUserPromise?: Promise<TRPCContextUser | null>;
}

/**
 * 1. CONTEXT
 *
 * This section defines the "contexts" that are available in the backend API.
 *
 * These allow you to access things when processing a request, like the database, the session, etc.
 *
 * This helper generates the "internals" for a tRPC context. The API handler and RSC clients each
 * wrap this and provides the required context.
 *
 * @see https://trpc.io/docs/server/context
 */
export const createTRPCContext = async (opts: {
  headers: Headers;
  requestUrl?: string;
  clerkUserId?: string | null;
  oauthClientId?: string;
  oauthScope?: string;
  mcpToolName?: string;
}): Promise<TRPCContext> => {
  return {
    ...opts,
    db,
    hasReplicaDb: hasEmbeddedReplica,
    replicaDb,
  };
};

/**
 * 2. INITIALIZATION
 *
 * This is where the tRPC API is initialized, connecting the context and transformer. We also parse
 * ZodErrors so that you get typesafety on the frontend if your procedure fails due to validation
 * errors on the backend.
 */
const t = initTRPC.context<TRPCInternalContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error, path }) {
    return {
      ...shape,
      ...(error.code === "NOT_FOUND" && path?.startsWith("dashboardDb.")
        ? {
            message:
              "This dashboard is out of date. Your changes were not saved. Copy any unsaved changes, then reload this page.",
          }
        : {}),
      data: {
        ...shape.data,
        correlationId: (getErrorContext(error) ?? getLogContext())
          .correlation_id,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

/**
 * Create a server-side caller.
 *
 * @see https://trpc.io/docs/server/server-side-calls
 */
export const createCallerFactory = t.createCallerFactory;

/**
 * 3. ROUTER & PROCEDURE (THE IMPORTANT BIT)
 *
 * These are the pieces you use to build your tRPC API. You should import these a lot in the
 * "/src/server/api/routers" directory.
 */

/**
 * This is how you create new routers and sub-routers in your tRPC API.
 *
 * @see https://trpc.io/docs/router
 */
export const createTRPCRouter = t.router;

/**
 * Middleware for timing procedure execution and adding an artificial delay in development.
 *
 * You can remove this if you don't like it, but it can help catch unwanted waterfalls by simulating
 * network latency that would occur in production but not in local development.
 */
const timingMiddleware = t.middleware(
  async ({ next, path, type, ctx, getRawInput }) => {
    return withLogContext(
      {
        ...getLogContext(),
        ...(!ctx.mcpToolName && ctx.oauthClientId
          ? { usage_operation_id: crypto.randomUUID() }
          : {}),
      },
      async () => {
        const start = Date.now();

        if (t._config.isDev && process.env.INTEGRATION_MODE !== "1") {
          // artificial delay in dev
          const waitMs = Math.floor(Math.random() * 400) + 100;
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }

        const result = await next();

        if (ctx.oauthClientId && !ctx.mcpToolName) {
          logUsageOperation({
            operation: path,
            operation_kind: type === "query" ? "read" : "write",
            outcome: result.ok ? "success" : "procedure_error",
            error_code: result.ok ? undefined : result.error.code,
            duration_ms: Date.now() - start,
            ...(result.ok ? usageInputSummary(await getRawInput(), false) : {}),
            ...(result.ok ? usageResultSummary(result.data) : {}),
          });
        }
        const end = Date.now();
        const attributes = {
          procedure: path,
          operation_type: type,
          duration_ms: end - start,
        };
        if (result.ok) {
          logEvent("info", "trpc_procedure_completed", attributes);
        } else {
          setErrorContext(result.error, {
            ...getLogContext(),
            ...attributes,
            error_code: result.error.code,
          });
          if (result.error.code === "INTERNAL_SERVER_ERROR") {
            reportError({
              error: result.error,
              context: {
                source: "trpc",
                ...attributes,
                error_code: result.error.code,
              },
            });
          } else {
            logEvent("warn", "trpc_procedure_rejected", {
              ...attributes,
              error_code: result.error.code,
              error: result.error,
            });
          }
        }

        return result;
      },
    );
  },
);

/**
 * Public (unauthenticated) procedure
 *
 * This is the base piece you use to build new queries and mutations on your tRPC API.
 */
export const publicProcedure = t.procedure.use(timingMiddleware);

export async function resolveAuthenticatedClerkUserId() {
  const authObject = await auth({
    acceptsToken: [...SESSION_AUTH_TOKENS],
  });

  if (
    authObject.isAuthenticated &&
    "userId" in authObject &&
    typeof authObject.userId === "string"
  ) {
    return authObject.userId;
  }

  return null;
}

async function resolveAuthenticatedUser(requestClerkUserId?: string | null) {
  const clerkUserId =
    typeof requestClerkUserId === "undefined"
      ? await resolveAuthenticatedClerkUserId()
      : requestClerkUserId;

  if (!clerkUserId) {
    return null;
  }

  return getOrCreateUser(clerkUserId);
}

const REDACTED_MUTATION_PATHS = new Set(["dashboardV2.listing.importRows"]);

function getMutationAuditInput(path: string, input: unknown) {
  if (!REDACTED_MUTATION_PATHS.has(path)) {
    return input;
  }

  const rows =
    input && typeof input === "object" && "rows" in input
      ? (input as { rows?: unknown }).rows
      : null;

  return { rowCount: Array.isArray(rows) ? rows.length : 0 };
}

const isAuthenticated = t.middleware(async (opts) => {
  if (typeof opts.ctx._authUser === "undefined") {
    opts.ctx._authUserPromise ??= resolveAuthenticatedUser(
      opts.ctx.clerkUserId,
    );
    opts.ctx._authUser = await opts.ctx._authUserPromise;
  }

  const user = opts.ctx._authUser;

  if (!user) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Not authenticated",
    });
  }

  const memberId = opts.ctx.headers.get("x-dashboard-member-id");
  if (
    (opts.path.startsWith("dashboardV2.") || memberId !== null) &&
    memberId !== user.id
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Your account changed. Your changes were not saved. Copy any unsaved changes, then reload this page.",
    });
  }

  const shouldAuditMutation = opts.type === "mutation";
  const rawInput = shouldAuditMutation
    ? getMutationAuditInput(opts.path, await opts.getRawInput())
    : undefined;
  const startedAt = Date.now();

  const result = await opts.next({
    ctx: {
      ...opts.ctx,
      _authUser: user,
      user,
    },
  });

  if (shouldAuditMutation) {
    logUserMutation({
      path: opts.path,
      user,
      rawInput,
      persistedResult: result.ok ? result.data : undefined,
      requestUrl: opts.ctx.requestUrl,
      oauthClientId: opts.ctx.oauthClientId,
      oauthScope: opts.ctx.oauthScope,
      mcpToolName: opts.ctx.mcpToolName,
      status: result.ok ? "success" : "error",
      durationMs: Date.now() - startedAt,
      errorCode: result.ok ? undefined : result.error.code,
    });
  }

  return result;
});

export const protectedProcedure = publicProcedure.use(isAuthenticated);

export const catalogWriteProcedure = protectedProcedure.use(
  async ({ next }) => {
    const result = await next();
    if (result.ok) void refreshCatalogReplica();
    return result;
  },
);
