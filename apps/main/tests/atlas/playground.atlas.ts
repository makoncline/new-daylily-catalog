import { captureAtlasState, expect, test } from "./atlas-test";

const linkedName = "A Little Bit Famous";
const unlinkedName = "Atlas Back Border Seedling";

test("Build and download a Playground catalog", async ({ page }) => {
  await page.goto("/playground");
  const input = page.getByRole("region", { name: "Add flowers", exact: true });
  for (const name of ["Search", "Paste names", "Upload file"]) {
    await expect(input.getByRole("tab", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByLabel("Search cultivars")).toBeEnabled();
  await captureAtlasState(page, "playground-input");

  await input.getByRole("tab", { name: "Paste names", exact: true }).click();
  await input
    .getByLabel("Cultivar names")
    .fill(`${linkedName}\n${unlinkedName}`);
  await input.getByRole("button", { name: "Check names", exact: true }).click();
  const review = page.getByRole("region", { name: "Verify names" });
  const keepUnlinked = review.getByRole("button", { name: "Keep unlinked" });
  await expect(review.getByRole("button", { name: "Ready (1)" })).toBeVisible();
  await expect(
    review.getByRole("button", { name: "Add 1 flower", exact: true }),
  ).toBeVisible();
  await expect(keepUnlinked).toBeEnabled();
  await captureAtlasState(page, "playground-review");

  await keepUnlinked.click();
  await review
    .getByRole("button", { name: "Add 2 flowers", exact: true })
    .click();
  await page.reload();
  const catalog = page.getByRole("region", {
    name: "Your catalog",
    exact: true,
  });
  await expect(
    catalog.getByRole("heading", { name: "Your catalog (2)" }),
  ).toBeVisible();
  await catalog.getByRole("tab", { name: "Cards", exact: true }).click();
  await expect(
    catalog.getByRole("button", { name: `Edit ${unlinkedName}` }),
  ).toBeEnabled();
  await captureAtlasState(page, "playground-catalog");

  await catalog.getByRole("tab", { name: "Table", exact: true }).click();
  const options = catalog.getByRole("button", {
    name: "Catalog options",
    exact: true,
  });
  await options.click();
  const download = page.waitForEvent("download");
  await page
    .getByRole("menuitem", { name: "Download spreadsheet", exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(options).toBeEnabled();
  await expect(page.getByText(/Spreadsheet downloaded/)).toBeVisible();
  await expect(catalog.getByRole("link", { name: /Importer/ })).toHaveCount(0);
  await captureAtlasState(page, "playground-download");
});
