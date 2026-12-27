import { describe, expect, it } from "vitest";
import { getImportSignInDestination } from "@/lib/catalog-importer-membership";
import {
  getSafeSubscribeSuccessRedirect,
  withSubscribeSuccessSyncedParam,
} from "@/lib/utils/safe-redirect";

describe("getSafeSubscribeSuccessRedirect", () => {
  it("allows local redirect paths", () => {
    expect(getSafeSubscribeSuccessRedirect("/dashboard?tab=billing")).toBe(
      "/dashboard?tab=billing",
    );
  });

  it("allows Stripe billing portal redirects", () => {
    const stripeUrl = "https://billing.stripe.com/p/session/test_123";

    expect(getSafeSubscribeSuccessRedirect(stripeUrl)).toBe(stripeUrl);
  });

  it("rejects protocol-relative and untrusted external redirects", () => {
    expect(getSafeSubscribeSuccessRedirect("//evil.example/path")).toBe(
      "/dashboard",
    );
    expect(getSafeSubscribeSuccessRedirect("https://evil.example/path")).toBe(
      "/dashboard",
    );
    expect(getSafeSubscribeSuccessRedirect("javascript:alert(1)")).toBe(
      "/dashboard",
    );
  });
});

describe("withSubscribeSuccessSyncedParam", () => {
  it("marks local redirects for client subscription refresh", () => {
    expect(withSubscribeSuccessSyncedParam("/dashboard?tab=billing")).toBe(
      "/dashboard?tab=billing&subscriptionSynced=1",
    );
  });

  it("does not alter external redirects", () => {
    const stripeUrl = "https://billing.stripe.com/p/session/test_123";

    expect(withSubscribeSuccessSyncedParam(stripeUrl)).toBe(stripeUrl);
  });
});

describe("import sign-in", () => {
  const origin = "https://daylilycatalog.test";
  const check = "/subscribe/success?redirect=%2Fdashboard%2Fimports";
  const resume = check + "%3Fimport_id%3Ddraft%252B1";

  it("keeps the draft across a local account switch or a hosted sign-in", () => {
    for (const path of [
      "/playground",
      "/dashboard/imports",
      "/dashboard/imports?import_id=draft%2B1",
      withSubscribeSuccessSyncedParam(
        "/dashboard/imports?import_id=playground-123",
      ),
      withSubscribeSuccessSyncedParam("/dashboard/imports?import_id=draft%2B1"),
      check,
      resume,
    ]) {
      expect(getImportSignInDestination(path, origin)).toBe(path);
      expect(getImportSignInDestination(origin + path, origin)).toBe(path);
    }
  });

  it.each([
    "/dashboard/imports?import_id=one&subscriptionSynced=0",
    "/dashboard/imports?import_id=one&subscriptionSynced=1&redirect=/go",
    "/dashboard/imports?import_id=one&import_id=two&subscriptionSynced=1",
    "/dashboard/imports?import_id=one&subscriptionSynced=1&subscriptionSynced=1",
    "/dashboard?import_id=one&subscriptionSynced=1",
    "https://unrelated.test/dashboard/imports?import_id=one&subscriptionSynced=1",
    "/playground?catalog=another",
    "https://unrelated.test/playground",
    "https://unrelated.test" + resume,
    "/subscribe/success?redirect=https://unrelated.test/",
    check + "%3Fother%3Dx",
    resume + "%26redirect%3D%2Fgo",
    "/catalog-importer/checkout?import_id=original",
    [resume, check],
  ])("keeps unrelated sign-ins on the dashboard", (value) => {
    expect(getImportSignInDestination(value, origin)).toBe("/dashboard");
  });
});
