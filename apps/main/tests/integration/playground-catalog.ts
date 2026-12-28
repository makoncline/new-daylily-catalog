import type { Page } from "@playwright/test";
import { expect } from "./fixtures";

export function manageCard(page: Page, name: string) {
  return page
    .getByRole("tabpanel", { name: "Cards" })
    .locator('[data-slot="catalog-listing-card"]')
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
}

export async function setPlaygroundPrice(
  page: Page,
  name: string,
  price: string,
) {
  await page.getByRole("button", { name: "Edit " + name, exact: true }).click();
  const editor = page.getByRole("region", { name: "Edit listing" });
  await editor.getByLabel("Price", { exact: true }).fill(price);
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await expect(editor).toBeHidden();
}

export async function showBuyerView(page: Page) {
  const button = page.getByRole("button", { name: "Buyer view", exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  const buyer = page.getByRole("region", { name: "Buyer preview" });
  await expect(buyer).toBeVisible();
  return buyer;
}

export async function openBuyerRequest(page: Page, count: number) {
  await page
    .getByRole("button", { name: `View request (${count})`, exact: true })
    .click();
  const request = page.getByRole("dialog", { name: "Buyer request" });
  await expect(request).toBeVisible();
  return request;
}
