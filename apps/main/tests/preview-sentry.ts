import { createRequire } from "node:module";
import { expect } from "vitest";

// Use the serializer installed with Next.js Sentry without starting the SDK.
const nextSentry = createRequire(
  createRequire(import.meta.url).resolve("@sentry/nextjs"),
);
const browser = createRequire(nextSentry.resolve("@sentry/browser"));
const sentry = browser("@sentry/browser-utils") as {
  htmlTreeAsString(
    target: Element,
    options: { maxStringLength: number },
  ): string;
};

export function expectPrivateSelectors(root: Element, ...hidden: string[]) {
  for (const target of [root, ...root.querySelectorAll("*")]) {
    // Include ancestors even when the default length limit would hide the row ID.
    const selector = sentry.htmlTreeAsString(target, {
      maxStringLength: 10000,
    });
    expect(selector).not.toBe("<unknown>");
    for (const text of hidden) expect(selector).not.toContain(text);
  }
}
