import { afterEach, describe, expect, it, vi } from "vitest";
import {
  importCheckoutResumePath,
  readImportCheckout,
  rememberImportCheckout,
  updateImportCheckout,
} from "@/lib/catalog-import-checkout-attempt";

const project = "playground-spring";
const member = "grower";
const review = "/dashboard/imports?import_id=playground-spring";
const retry =
  "/subscribe/success?redirect=%2Fdashboard%2Fimports%3Fimport_id%3Dplayground-spring";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("import checkout in this browser", () => {
  it("sends the original member back to confirmation only when it is pending", () => {
    rememberImportCheckout(project, member);
    expect(importCheckoutResumePath(project, member)).toBeNull();
    expect(importCheckoutResumePath(project, "other")).toBe(review);
    updateImportCheckout(project, "confirming");
    expect(importCheckoutResumePath(project, member)).toBe(retry);
    expect(importCheckoutResumePath(project, "other")).toBe(review);
    expect(importCheckoutResumePath("a different import", member)).toBeNull();
    updateImportCheckout(project, "canceled");
    expect(importCheckoutResumePath(project, member)).toBe(retry);
    updateImportCheckout(project, "confirmed");
    expect(importCheckoutResumePath(project, member)).toBeNull();
    expect(importCheckoutResumePath(project, "other")).toBe(review);
  });

  it("lets a canceled purchase be retried with a different account", () => {
    rememberImportCheckout(project, member);
    updateImportCheckout(project, "canceled");
    expect(importCheckoutResumePath(project, "other")).toBeNull();
  });

  it("ignores an older draft's cancellation or membership check", () => {
    rememberImportCheckout(project, member);
    updateImportCheckout("old", "canceled");
    updateImportCheckout("old", "confirming");
    expect(readImportCheckout(project)).toEqual({
      projectId: project,
      clerkUserId: member,
      confirming: false,
    });
  });

  it("does not hide the recovery link if the browser stops accepting writes", () => {
    rememberImportCheckout(project, member);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    expect(() => updateImportCheckout(project, "confirming")).not.toThrow();
    expect(() => rememberImportCheckout("next", member)).toThrow();
  });
});
