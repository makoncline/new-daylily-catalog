import type { Page } from "@playwright/test";
import { expect } from "./fixtures";

export async function openCatalogOptions(page: Page) {
  await page
    .getByRole("button", { name: "Catalog options", exact: true })
    .click();
  return page.getByRole("menu");
}

export async function downloadPlaygroundSpreadsheet(
  page: Page,
  name = "Download spreadsheet",
) {
  const options = await openCatalogOptions(page);
  const download = page.waitForEvent("download");
  await options.getByRole("menuitem", { name, exact: true }).click();
  return download;
}

export async function resetPlaygroundCatalog(page: Page) {
  const options = await openCatalogOptions(page);
  await options
    .getByRole("menuitem", { name: "Reset catalog", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Reset to empty", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

export async function expectSelectedView(page: Page, count: number) {
  await expect(
    page.getByRole("button", { name: `${count} selected`, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back to results", exact: true }),
  ).toBeVisible();
}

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

export async function showBuyerView(page: Page, count?: number) {
  const name = count === undefined ? "Buyer view" : `Buyer view (${count})`;
  const button = page.getByRole("button", { name, exact: true });
  await button.click();
  const buyer = page.getByRole("region", { name: "Buyer preview" });
  await expect(buyer).toBeVisible();
  await expect(
    buyer.getByRole("button", { name: "Buyer view", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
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
