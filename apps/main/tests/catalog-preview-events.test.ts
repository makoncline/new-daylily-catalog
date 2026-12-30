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
  history.replaceState(null, "", path);
  requests.length = collected.length = 0;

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

async function loadPlayground() {
  history.replaceState(null, "", "/playground");
  vi.resetModules();
  return import("@/app/catalog-importer/preview/events");
}

describe("anonymous Playground totals", () => {
  it("sends each stage once per document from its own page", async () => {
    const { trackPlaygroundStage } = await loadPlayground();
    const stages = [
      "playground_price_visible",
      "playground_buyer_preview",
      "playground_request_viewed",
      "playground_photos_clicked",
      "playground_offer_viewed",
      "playground_pro_clicked",
      "playground_handoff_failed",
      "playground_link_ready",
    ] as const;
    trackPlaygroundStage("playground_link_ready");
    expect(fetch).not.toHaveBeenCalled();
    for (const stage of stages) {
      if (stage === "playground_link_ready")
        history.replaceState(
          null,
          "",
          `/dashboard/imports?import_id=${projectId}&subscriptionSynced=1`,
        );
      trackPlaygroundStage(stage);
      trackPlaygroundStage(stage);
    }
    expect(requests.map(readBody)).toEqual(stages.map((stage) => ({ stage })));
    for (const init of requests)
      expect(init).toMatchObject({
        credentials: "omit",
        mode: "same-origin",
        referrerPolicy: "no-referrer",
        redirect: "error",
        keepalive: true,
      });
    await vi.waitFor(() => expect(collected).toHaveLength(stages.length));
    expect(collected).toEqual(
      stages.map((stage) => ({
        api_key: key,
        distinct_id: "playground",
        event: "playground_step",
        properties: {
          stage,
          $process_person_profile: false,
          $geoip_disable: true,
        },
      })),
    );
    expect(JSON.stringify(vi.mocked(fetch).mock.calls)).not.toContain(
      projectId,
    );
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("skips private documents, shared links and unrelated pages", async () => {
    const preview = await import("@/app/catalog-importer/preview/events");
    const playground = await loadPlayground();
    preview.trackPlaygroundStage("playground_price_visible");
    for (const url of [
      link,
      "/playground#" + token,
      "/playground/more",
      path,
      "/dashboard/imports",
    ]) {
      history.replaceState(null, "", url);
      playground.trackPlaygroundStage("playground_buyer_preview");
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects identifiers on organic-only steps, content and unknown stages", async () => {
    const { POST } = await import(
      "@/app/catalog-importer/preview/events/route"
    );
    for (const extra of [
      { preview_id: id },
      { import_id: projectId },
      { url: link },
      { price: 12 },
      { name: "private" },
      { stage: "playground_ready" },
      { stage: "playground_other" },
    ]) {
      const body = { stage: "playground_price_visible", ...extra };
      expect((await POST(request(body))).status).toBe(400);
    }
    expect(collected).toHaveLength(0);
  });
});

describe("shared Playground links", () => {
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

  it("queues each event before fast navigation and sends only the opaque link ID and stage", async () => {
    history.replaceState(null, "", path + "#" + token);
    await import("@/instrumentation-client");
    const { trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    trackPreview(id, "error");
    expect(fetch).not.toHaveBeenCalled();
    history.replaceState(null, "", path);
    trackPreview(id, "opened");
    trackPreview(id, "opened");
    trackPreview(id, "ready");
    trackPreview(id, "ready");
    expect(requests.map(readBody)).toEqual([
      { preview_id: id, stage: "opened" },
      { preview_id: id, stage: "ready" },
    ]);
    history.replaceState(null, "", "/playground");
    for (const init of requests)
      expect(init).toMatchObject({
        credentials: "omit",
        mode: "same-origin",
        referrerPolicy: "no-referrer",
        redirect: "error",
        keepalive: true,
      });
    await vi.waitFor(() => expect(collected).toHaveLength(2));
    expect(collected).toEqual(
      ["opened", "ready"].map((stage) => ({
        api_key: key,
        distinct_id: "preview:" + id,
        event: "catalog_preview_action",
        properties: {
          preview_id: id,
          stage,
          $process_person_profile: false,
          $geoip_disable: true,
        },
      })),
    );
    expect(JSON.stringify(vi.mocked(fetch).mock.calls)).not.toContain(token);
    expect(sentry).not.toHaveBeenCalled();
    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it.each([
    ["opened", "conflict", "download", "cancel"],
    ["opened", "conflict", "replace", "ready"],
    ["opened", "error"],
  ] as const)(
    "counts each link milestone once per document in flow %#",
    async (...stages) => {
      const { trackPreview } = await import(
        "@/app/catalog-importer/preview/events"
      );
      for (const stage of stages) {
        trackPreview(id, stage);
        trackPreview(id, stage);
      }
      expect(requests.map(readBody)).toEqual(
        stages.map((stage) => ({ stage, preview_id: id })),
      );
      await vi.waitFor(() => expect(collected).toHaveLength(stages.length));
      expect(sessionStorage.length).toBe(
        stages.some((stage) => stage === "ready") ? 1 : 0,
      );
    },
  );

  it.each([
    "query",
    "webdriver",
    "DNT",
    "GPC",
    "cookie",
    "localStorage",
    "development",
    "blocked storage",
  ])("withholds link events, totals and attribution for %s", async (mode) => {
    const { trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    const { trackPlaygroundStage } = await loadPlayground();
    if (mode === "query") history.replaceState(null, "", link);
    if (mode === "webdriver") vi.stubGlobal("navigator", { webdriver: true });
    if (mode === "DNT") vi.stubGlobal("navigator", { doNotTrack: "1" });
    if (mode === "GPC")
      vi.stubGlobal("navigator", { globalPrivacyControl: true });
    if (mode === "development") vi.stubEnv("NODE_ENV", "development");
    if (mode === "localStorage")
      localStorage.setItem("__ph_opt_in_out_" + key, "0");
    if (mode === "cookie") document.cookie = `__ph_opt_in_out_${key}=0; path=/`;
    if (mode === "blocked storage")
      vi.spyOn(Storage.prototype, "length", "get").mockImplementation(() => {
        throw new Error("blocked");
      });
    trackPlaygroundStage("playground_price_visible");
    if (mode !== "query") history.replaceState(null, "", path);
    trackPreview(id, "opened");
    trackPreview(id, "ready");
    expect(fetch).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("catalog-preview:ready")).toBeNull();
  });

  it("leaves disabled server analytics off and never waits on telemetry", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    const { POST } = await import(
      "@/app/catalog-importer/preview/events/route"
    );
    expect(
      (await POST(request({ preview_id: id, stage: "opened" }))).status,
    ).toBe(204);
    expect(collected).toHaveLength(0);
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    const { trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    expect(trackPreview(id, "ready")).toBeUndefined();
  });

  it("rejects malformed IDs, unapproved fields, bots, prefetches and privacy signals", async () => {
    const { trackPreview } = await import(
      "@/app/catalog-importer/preview/events"
    );
    trackPreview(token, "opened");
    expect(fetch).not.toHaveBeenCalled();
    const { POST } = await import(
      "@/app/catalog-importer/preview/events/route"
    );
    const good = { preview_id: id, stage: "ready" };
    for (const bad of [
      { preview_id: token },
      { consent: true },
      { name: "private" },
      { url: link },
      { import_id: projectId },
      { stage: "playground_ready" },
      { stage: "playground_ready", import_id: "playground-" + token },
      { stage: "upgrade_ready" },
    ])
      expect((await POST(request({ ...good, ...bad }))).status).toBe(400);
    for (const [name, value] of [
      ["sec-fetch-site", "cross-site"],
      ["user-agent", "ExampleBot"],
      ["purpose", "prefetch"],
      ["sec-purpose", "prerender"],
      ["dnt", "1"],
      ["sec-gpc", "1"],
      ["content-length", "99999"],
    ] as const) {
      const headers = { [name]: value };
      await POST(request(good, headers));
      await POST(request({ stage: "playground_pro_clicked" }, headers));
    }
    expect(collected).toHaveLength(0);
  });
});

describe("confirmed Playground handoff", () => {
  const row = { id: `preview-${id}-1`, name: "not sent" };
  const draft = { projectId, matchedRows: [row, { id: `preview-${id}-2` }] };

  async function openCopy() {
    const events = await import("@/app/catalog-importer/preview/events");
    events.trackPreview(id, "opened");
    events.trackPreview(id, "ready");
    return loadPlayground();
  }

  it("counts each prepared action once without consuming the checkout marker", async () => {
    const { trackPreparedStage, trackPlaygroundReady } = await openCopy();
    const stages = [
      "playground_print_opened",
      "playground_download_clicked",
      "playground_buyer_preview",
      "playground_request_viewed",
      "playground_offer_viewed",
      "playground_pro_clicked",
    ] as const;
    for (const stage of stages) {
      trackPreparedStage(stage, draft.matchedRows);
      trackPreparedStage(stage, draft.matchedRows);
    }
    const actions = stages.map((stage) => ({ preview_id: id, stage }));
    expect(requests.map(readBody).slice(2)).toEqual(actions);
    await vi.waitFor(() => expect(collected).toHaveLength(2 + stages.length));
    expect(collected.slice(2)).toEqual(
      actions.map((action) => ({
        api_key: key,
        distinct_id: "preview:" + id,
        event: "catalog_preview_action",
        properties: {
          ...action,
          $process_person_profile: false,
          $geoip_disable: true,
        },
      })),
    );
    trackPlaygroundReady(draft, 2);
    expect(requests.map(readBody).at(-1)).toEqual({
      stage: "playground_ready",
      import_id: projectId,
      preview_id: id,
    });
    expect(sessionStorage.length).toBe(0);
    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("keeps identifiers and fields outside the prepared action contract", async () => {
    const { POST } = await import(
      "@/app/catalog-importer/preview/events/route"
    );
    const action = { stage: "playground_print_opened", preview_id: id };
    for (const extra of [
      { preview_id: undefined },
      { preview_id: token },
      { import_id: projectId },
      { name: row.name },
      { url: link },
      { rows: draft.matchedRows },
      { stage: "playground_link_ready" },
      { stage: "playground_handoff_failed" },
    ])
      expect((await POST(request({ ...action, ...extra }))).status).toBe(400);
    expect(collected).toHaveLength(0);
  });

  it("links the same saved copy and confirmed project once, independently of checkout", async () => {
    const { trackPlaygroundReady } = await openCopy();
    trackPlaygroundReady(draft, 2);
    trackPlaygroundReady(draft, 2);
    expect(requests.map(readBody).slice(2)).toEqual([
      { stage: "playground_ready", import_id: projectId, preview_id: id },
    ]);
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
    history.replaceState(null, "", "/catalog-importer/checkout");
    const { capturePosthogEvent } = await import("@/lib/analytics/posthog");
    capturePosthogEvent("checkout_started", { import_id: projectId });
    await vi.waitFor(() =>
      expect(posthog.capture).toHaveBeenCalledWith("checkout_started", {
        source_page: "/catalog-importer/checkout",
        import_id: projectId,
      }),
    );
  });

  it.each([
    "expired",
    "future",
    "wrong page",
    "opener",
    "bad suffix",
    "mixed",
    "skipped",
    "duplicate",
    "opted out",
    "storage",
    "corrupt",
    "no marker",
    "bad project",
    "DNT",
    "GPC",
    "webdriver",
    "cookie",
  ])("leaves unconnected drafts unattributed for %s", async (mode) => {
    const { trackPlaygroundReady, trackPreparedStage } = await openCopy();
    if (mode === "opener") vi.stubGlobal("opener", {});
    if (mode === "wrong page")
      history.replaceState(null, "", "/dashboard/imports");
    if (mode === "future")
      vi.spyOn(Date, "now").mockReturnValue(Date.now() - 900000);
    if (mode === "expired")
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 900000);
    if (mode === "opted out")
      localStorage.setItem("__ph_opt_in_out_" + key, "0");
    if (mode === "DNT") vi.stubGlobal("navigator", { doNotTrack: "1" });
    if (mode === "GPC")
      vi.stubGlobal("navigator", { globalPrivacyControl: true });
    if (mode === "webdriver") vi.stubGlobal("navigator", { webdriver: true });
    if (mode === "cookie") document.cookie = `__ph_opt_in_out_${key}=0; path=/`;
    if (mode === "storage")
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
    if (mode === "corrupt")
      sessionStorage.setItem("catalog-preview:ready", "not JSON");
    if (mode === "no marker") sessionStorage.clear();
    const rows =
      mode === "mixed"
        ? [row, { id: "preview-1186d48a-0187-48cf-b712-7bc08922c52e-2" }]
        : mode === "duplicate"
          ? [row, row]
          : mode === "bad suffix"
            ? [row, { id: `preview-${id}-02` }]
            : draft.matchedRows;
    if (mode !== "skipped" && mode !== "bad project")
      trackPreparedStage("playground_print_opened", rows);
    trackPlaygroundReady(
      {
        projectId: mode === "bad project" ? token : projectId,
        matchedRows: rows,
      },
      mode === "skipped" ? 3 : 2,
    );
    expect(requests).toHaveLength(2);
  });
});
