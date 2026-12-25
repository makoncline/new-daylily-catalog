export interface BrowserRuntimeConfig {
  features?: unknown;
  sentry?: {
    enabled?: boolean;
    dsn?: string;
    environment?: string;
    release?: string | null;
  };
  posthog?: {
    enabled?: boolean;
    key?: string;
    host?: string;
  };
}

// Keep automatic instrumentation off for the lifetime of a private document.
export const isPreviewDocument =
  typeof window !== "undefined" &&
  (/^\/catalog-importer\/preview\/?$/.test(window.location.pathname) ||
    (/^\/playground\/?$/.test(window.location.pathname) &&
      new URLSearchParams(window.location.search).has("catalog")));

let runtimeConfigPromise: Promise<BrowserRuntimeConfig> | undefined;

async function fetchRuntimeConfig(): Promise<BrowserRuntimeConfig> {
  const response = await fetch("/api/runtime-config", {
    cache: "no-store",
    ...(isPreviewDocument && {
      credentials: "omit",
      mode: "same-origin",
      referrerPolicy: "no-referrer",
      redirect: "error",
    }),
  });
  if (!response.ok) {
    throw new Error(`Runtime config request failed: ${response.status}`);
  }

  return (await response.json()) as BrowserRuntimeConfig;
}

export function getBrowserRuntimeConfig(): Promise<BrowserRuntimeConfig> {
  runtimeConfigPromise ??= fetchRuntimeConfig().catch((error: unknown) => {
    runtimeConfigPromise = undefined;
    throw error;
  });
  return runtimeConfigPromise;
}
