import type { Locator } from "@playwright/test";
import { expect } from "./fixtures";

export async function publicImportPath(link: Locator, seller: string) {
  await expect(link).toHaveAttribute("href", /^\/[^/?#]+\?live=1#listings$/);
  const path = await link.getAttribute("href");
  if (!path || !path.startsWith(`/${seller}?`))
    throw new Error("Wrong garden link");
  return path;
}
