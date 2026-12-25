import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthog = vi.hoisted(() => ({ init: vi.fn(), capture: vi.fn() }));
const sentry = vi.hoisted(() => vi.fn());
vi.mock("posthog-js", () => ({ default: posthog }));
vi.mock("@sentry/nextjs", () => ({
  init: sentry,
  replayIntegration: vi.fn(),
  getActiveSpan: vi.fn(),
}));

const path = "/catalog-importer/preview";
const id = "1186d48a-0187-48cf-b712-7bc08922c52d";
const projectId = "playground-fadf6f52-2e25-4d14-9e7e-4c1c9b60b940";
const token = "x".repeat(43);
const link = "/playground?catalog=" + token;
const host = "https://collector.invalid";
const key = "phc_local_fixture";
const collected: unknown[] = [];
const requests: RequestInit[] = [];
const config = { enabled: true, key, host };

function readBody(init?: RequestInit): unknown {
  if (typeof init?.body !== "string") throw new Error("Expected a JSON string");
  return JSON.parse(init.body) as unknown;
}

function request(body: unknown, extra: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  return new Request("https://pilot.invalid" + path + "/events", {
    method: "POST",
    body: text,
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      "content-length": String(new TextEncoder().encode(text).length),
      ...extra,
    },
  });
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", host);
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", key);
  history.replaceState(null, "", link);
  requests.length = collected.length = 0;
  config.enabled = true;
  const { POST } = await import("@/app/catalog-importer/preview/events/route");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/runtime-config")
        return Response.json({
          posthog: config,
          sentry: { enabled: true, dsn: "https://public@example.invalid/1" },
        });
      if (url === path + "/events" && init) {
        requests.push(init);
        return POST(request(readBody(init)));
      }
      if (url === host + "/capture/") {
        collected.push(readBody(init));
        return new Response(null, { status: 200 });
      }
      throw new Error("Unexpected request");
    }),
  );
});

afterEach(() => {
  history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  document.cookie = `__ph_opt_in_out_${key}=; Max-Age=0; path=/`;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("private catalog preview", () => {
  it.each([
    link,
    "/playground/?catalog=",
    "/playground?catalog",
    "/playground?other=1&catalog=bad&catalog=second",
    "/playground?%63atalog=invalid",
    path,
    path + "/",
  ])("suppresses both SDKs and console hooks on %s", async (url) => {
    history.replaceState(null, "", url);
    vi.resetModules();
    const original = console.error;
    await import("@/instrumentation-client");
    const { getPosthogClient } = await import("@/lib/analytics/posthog");
    expect(await getPosthogClient()).toBeNull();
    expect(console.error).toBe(original);
    expect(fetch).not.toHaveBeenCalled();
    expect(posthog.init).not.toHaveBeenCalled();
    expect(sentry).not.toHaveBeenCalled();
  });

  it.each([
    "/playground",
    "/playground/?tab=one",
    "/playground?catalogue=bad",
    "/playground?ref=catalog",
    "/playground/more?catalog=bad",
    "/catalogs?catalog=bad",
  ])("retains normal instrumentation on %s", async (url) => {
    history.replaceState(null, "", url);
    vi.resetModules();
    const { installConsoleLogging, configureTraceContext } = await import(
      "@/lib/telemetry"
    );
    const original = console.error;
    try {
      await import("@/instrumentation-client");
      const { getPosthogClient } = await import("@/lib/analytics/posthog");
      expect(await getPosthogClient()).toBe(posthog);
      await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(1));
      expect(posthog.init).toHaveBeenCalledTimes(1);
      expect(console.error).not.toBe(original);
      expect(fetch).toHaveBeenCalledWith("/api/runtime-config", {
        cache: "no-store",
      });
    } finally {
      installConsoleLogging()();
      configureTraceContext(() => undefined);
    }
  });

  it("does not start either SDK, send a load event or recover actions before consent", async () => {
    history.replaceState(null, "", link + "#" + token);
    await import("@/instrumentation-client");
    const analytics = await import("@/lib/analytics/posthog");
    expect(await analytics.getPosthogClient()).toBeNull();
    const { setPreviewAnalyticsEnabled, trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    trackPreview(id, "engaged");
    setPreviewAnalyticsEnabled(true);
    trackPreview(id, "source");
    expect(fetch).not.toHaveBeenCalled();
    history.replaceState(null, "", link);
    expect(fetch).not.toHaveBeenCalled();
    trackPreview(id, "search", { projectId: token, reason: "storage" });
    trackPreview(id, "search");
    await vi.waitFor(() => expect(collected).toHaveLength(1));
    expect(requests).toEqual([
      expect.objectContaining({
        credentials: "omit",
        mode: "same-origin",
        referrerPolicy: "no-referrer",
        redirect: "error",
        keepalive: true,
      }),
    ]);
    expect(collected).toEqual([
      {
        api_key: key,
        distinct_id: "preview:" + id,
        event: "catalog_preview_action",
        properties: {
          preview_id: id,
          stage: "search",
          consent: true,
          $process_person_profile: false,
          $geoip_disable: true,
        },
      },
    ]);
    expect(JSON.stringify(vi.mocked(fetch).mock.calls)).not.toContain(token);
    expect(sentry).not.toHaveBeenCalled();
    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("keeps independent checkout analytics on a fresh document after declining", async () => {
    const { trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    trackPreview(id, "upgrade");
    trackPreview(id, "upgrade_ready", { projectId });
    expect(fetch).not.toHaveBeenCalled();
    history.replaceState(null, "", "/catalog-importer/checkout");
    vi.resetModules();
    const { capturePosthogEvent } = await import("@/lib/analytics/posthog");
    capturePosthogEvent("checkout_started", { import_id: projectId });
    await vi.waitFor(() =>
      expect(posthog.capture).toHaveBeenCalledWith("checkout_started", {
        source_page: "/catalog-importer/checkout",
        import_id: projectId,
      }),
    );
    expect(requests).toHaveLength(0);
  });

  it("counts milestones once and preserves failed stage, retries and exact draft bridge", async () => {
    const { setPreviewAnalyticsEnabled, trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    setPreviewAnalyticsEnabled(true);
    trackPreview(id, "engaged");
    trackPreview(id, "engaged");
    trackPreview(id, "empty_search");
    trackPreview(id, "edit");
    trackPreview(id, "edit_ready", { projectId });
    trackPreview(id, "upgrade");
    trackPreview(id, "handoff_error", { reason: "conflict" });
    trackPreview(id, "handoff_error", { reason: "network" });
    trackPreview(id, "upgrade");
    trackPreview(id, "upgrade_ready", { projectId });
    trackPreview(id, "upgrade_ready", { projectId });
    await vi.waitFor(() => expect(collected).toHaveLength(8));
    expect(requests.map(readBody)).toEqual(
      [
        { stage: "engaged" },
        { stage: "empty_search" },
        { stage: "edit", retry: false },
        { stage: "edit_ready", import_id: projectId },
        { stage: "upgrade", retry: false },
        { stage: "handoff_error", failed_stage: "upgrade", reason: "conflict" },
        { stage: "upgrade", retry: true },
        { stage: "upgrade_ready", import_id: projectId },
      ].map((entry) => ({ preview_id: id, consent: true, ...entry })),
    );
  });

  it("records a free copy without a project ID but never invents an upgrade", async () => {
    const { setPreviewAnalyticsEnabled, trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    setPreviewAnalyticsEnabled(true);
    trackPreview(id, "edit");
    trackPreview(id, "edit_ready");
    trackPreview(id, "upgrade");
    trackPreview(id, "upgrade_ready");
    await vi.waitFor(() => expect(collected).toHaveLength(3));
    expect(requests.map(readBody)).toEqual([
      { preview_id: id, stage: "edit", consent: true, retry: false },
      { preview_id: id, stage: "edit_ready", consent: true },
      { preview_id: id, stage: "upgrade", consent: true, retry: false },
    ]);
    setPreviewAnalyticsEnabled(false);
    trackPreview(id, "edit");
    trackPreview(id, "edit_ready");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requests).toHaveLength(3);
  });

  it.each([
    "config",
    "withdrawn",
    "localStorage",
    "cookie",
    "development",
    "blocked storage",
  ])("fails closed for %s", async (mode) => {
    const { setPreviewAnalyticsEnabled, trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    if (mode === "config") config.enabled = false;
    if (mode === "development") vi.stubEnv("NODE_ENV", "development");
    if (mode === "localStorage")
      localStorage.setItem("__ph_opt_in_out_" + key, "0");
    if (mode === "cookie") document.cookie = `__ph_opt_in_out_${key}=0; path=/`;
    if (mode === "blocked storage")
      vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => {
        throw new Error("blocked");
      });
    setPreviewAnalyticsEnabled(true);
    trackPreview(id, "row_open");
    if (mode === "withdrawn") setPreviewAnalyticsEnabled(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requests).toHaveLength(0);
    expect(collected).toHaveLength(0);
  });

  it("rejects malformed IDs, unapproved fields, bots, prefetches and privacy signals", async () => {
    const { setPreviewAnalyticsEnabled, trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    setPreviewAnalyticsEnabled(true);
    trackPreview(token, "engaged");
    trackPreview(id, "upgrade_ready", { projectId });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/runtime-config", {
      cache: "no-store",
      mode: "same-origin",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    expect(requests).toHaveLength(0);
    trackPreview(id, "upgrade");
    trackPreview(id, "upgrade_ready", { projectId: "playground-" + token });
    await vi.waitFor(() => expect(collected).toHaveLength(1));
    const { POST } = await import(
      "@/app/catalog-importer/preview/events/route"
    );
    const good = { preview_id: id, stage: "print", consent: true };
    for (const bad of [
      { stage: "engaged", preview_id: "raw" },
      { stage: "print", consent: false },
      { stage: "engaged", search: "raw" },
      { stage: "handoff_error", failed_stage: "edit", reason: "raw" },
      { stage: "print", import_id: projectId },
      { stage: "upgrade_ready" },
      { stage: "upgrade_ready", import_id: token },
      { stage: "raw" },
    ])
      expect((await POST(request({ ...good, ...bad }))).status).toBe(400);
    for (const [name, value] of [
      ["sec-fetch-site", "cross-site"],
      ["user-agent", "ExampleBot"],
      ["purpose", "prefetch"],
      ["dnt", "1"],
      ["sec-gpc", "1"],
      ["content-length", "99999"],
    ] as const)
      await POST(request(good, { [name]: value }));
    expect(collected).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests)).not.toContain(token);
  });
});

describe("consented free copy to Playground", () => {
  const row = { id: `preview-${id}-1`, name: "not sent" };
  const draft = { projectId, matchedRows: [row, { id: `preview-${id}-2` }] };

  async function openCopy() {
    const events = await import("@/app/catalog-importer/preview/events");
    events.setPreviewAnalyticsEnabled(true);
    events.trackPreview(id, "edit");
    events.trackPreview(id, "edit_ready");
    await vi.waitFor(() => expect(collected).toHaveLength(2));
    history.replaceState(null, "", "/playground");
    vi.resetModules();
    return import("@/app/catalog-importer/preview/events");
  }

  it("matches only the same saved copy after navigation and consumes the marker once", async () => {
    const { trackPlaygroundReady } = await openCopy();
    trackPlaygroundReady(draft, 2);
    trackPlaygroundReady(draft, 2);
    await vi.waitFor(() => expect(collected).toHaveLength(3));
    expect(collected[2]).toMatchObject({
      event: "catalog_preview_playground_ready",
      properties: {
        stage: "playground_ready",
        import_id: projectId,
        preview_id: id,
      },
    });
    expect(JSON.stringify(requests)).not.toContain(row.id);
    expect(JSON.stringify(requests)).not.toContain(row.name);
    expect(sessionStorage.length).toBe(0);
  });

  it.each([
    "revoked",
    "expired",
    "mixed",
    "skipped",
    "duplicate",
    "opted out",
    "storage",
    "corrupt",
    "no marker",
    "withdrawn in flight",
  ])(
    "withholds attribution without interrupting handoff for %s",
    async (mode) => {
      const { setPreviewAnalyticsEnabled, trackPlaygroundReady } =
        await openCopy();
      if (mode === "revoked") setPreviewAnalyticsEnabled(false);
      if (mode === "expired")
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 900000);
      if (mode === "opted out")
        localStorage.setItem("__ph_opt_in_out_" + key, "0");
      if (mode === "storage")
        vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => {
          throw new Error("blocked");
        });
      if (mode === "corrupt")
        sessionStorage.setItem("catalog-preview:edit", "not JSON");
      if (mode === "no marker") sessionStorage.clear();
      const rows =
        mode === "mixed"
          ? [row, { id: "preview-1186d48a-0187-48cf-b712-7bc08922c52e-2" }]
          : mode === "duplicate"
            ? [row, row]
            : draft.matchedRows;
      trackPlaygroundReady(
        { projectId, matchedRows: rows },
        mode === "skipped" ? 3 : 2,
      );
      if (mode === "withdrawn in flight") setPreviewAnalyticsEnabled(false);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(requests).toHaveLength(2);
    },
  );
});
