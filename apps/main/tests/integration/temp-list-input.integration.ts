import fs from "node:fs/promises";
import path from "node:path";
import readExcelFile from "read-excel-file/node";
import writeExcelFile from "write-excel-file/node";
import type { Page } from "@playwright/test";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "./fixtures";
import { DASHBOARD_LISTINGS_EXPORT_HEADERS } from "@/app/dashboard/listings/_lib/dashboard-listings-export";
import { createSpreadsheetCsv } from "@/lib/catalog-importer";
import { parseCatalogImportFile } from "@/lib/catalog-importer-file";

import {
  checkPlaygroundCsv,
  installPlaygroundSearchFixture,
} from "./playground-spreadsheet";

const secondCultivarId = "integration-playground-rose";
const cultivars = [
  { id: secondCultivarId, name: "Playground Rose" },
  { id: "integration-happy-returns", name: "Happy Returns" },
  { id: "integration-bela-lugosi", name: "Bela Lugosi" },
];
const db = new PrismaClient({
  adapter: new PrismaLibSql({ url: process.env.DATABASE_URL! }),
});
let restoreSearch:
  | Awaited<ReturnType<typeof installPlaygroundSearchFixture>>
  | undefined;
test.beforeAll(async () => {
  for (const { id, name } of cultivars) {
    await db.cultivarReference.create({
      data: {
        id,
        normalizedName: name.toLowerCase(),
        v2AhsCultivar: {
          create: {
            id: `${id}-v2`,
            link_normalized_name: name.toLowerCase(),
            post_title: name,
          },
        },
      },
    });
  }
  restoreSearch = await installPlaygroundSearchFixture();
});
test.afterAll(async () => {
  try {
    await restoreSearch?.();
    const ids = cultivars.map(({ id }) => id);
    await db.cultivarReference.deleteMany({ where: { id: { in: ids } } });
    await db.v2AhsCultivar.deleteMany({
      where: { id: { in: ids.map((id) => `${id}-v2`) } },
    });
  } finally {
    await db.$disconnect();
  }
});

test.beforeEach(async ({ context, baseURL, page }) => {
  await context.addCookies([
    { name: "integration-auth", value: "anonymous", url: baseURL! },
  ]);
  await page.goto("/playground");
  await expect(page.getByLabel("Search cultivars")).toBeVisible();
});

async function capture(page: Page, name: string) {
  const directory = process.env.TEMP_LIST_INPUT_EVIDENCE_DIR;
  if (!directory) return;
  await fs.mkdir(directory, { recursive: true });
  await page
    .getByRole("heading", { name: "Daylily Catalog Playground", exact: true })
    .scrollIntoViewIfNeeded();
  await page
    .getByRole("region", { name: "Add flowers", exact: true })
    .screenshot({
      path: path.join(directory, `${name}-input.png`),
      animations: "disabled",
    });
  await page.screenshot({
    path: path.join(directory, `${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

async function savedListings(page: Page) {
  return page.evaluate((): unknown =>
    JSON.parse(localStorage.getItem("daylily-catalog:temp-list") ?? "[]"),
  );
}

test("a visitor can try a search and keep a seedling without an account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const search = page.getByLabel("Search cultivars");
  await page
    .getByRole("button", { name: "Happy Returns", exact: true })
    .click();
  await expect(search).toHaveValue("Happy Returns");
  expect(await savedListings(page)).toEqual([]);
  await search.fill("North Bed Seedling 42");
  const add = page.getByRole("button", { name: "Add without a cultivar link" });
  await add.click();
  await expect(search).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Happy Returns", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Edit North Bed Seedling 42" }),
  ).toBeVisible();
  await search.fill(" north bed seedling 42 ");
  await add.click();
  await expect(page.getByText("Already in your list")).toBeVisible();
  expect(await savedListings(page)).toMatchObject([
    { name: "North Bed Seedling 42", cultivarReferenceId: null },
  ]);
});

test("a visitor can try real flowers, edit a card and avoid adding a second copy", async ({
  page,
}) => {
  const addExamples = page.getByRole("button", {
    name: "Add all 2",
    exact: true,
  });
  await expect(addExamples).toBeVisible();
  expect(await savedListings(page)).toEqual([]);
  await addExamples.click();
  await expect(
    page.getByRole("region", { name: "Your catalog", exact: true }),
  ).toBeFocused();
  await expect(page.getByRole("tab", { name: "Cards" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("button", { name: "Price for Happy Returns" }).click();
  const price = page.getByRole("spinbutton", {
    name: "Price for Happy Returns",
  });
  await price.fill("-1");
  await price.press("Enter");
  await expect(price).toHaveAccessibleDescription("Use 0 or more.");
  expect(await savedListings(page)).toMatchObject([
    { price: null },
    { price: null },
  ]);
  await price.fill("12.50");
  await price.press("Enter");
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "Edit Happy Returns", exact: true })
    .click();
  const save = page.getByRole("button", { name: "Save Changes", exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("a".repeat(201));
  await save.click();
  await expect(name).toHaveAccessibleDescription(/Use 200 characters or fewer/);
  await name.fill("Happy Returns");
  await page.getByLabel("Description", { exact: true }).fill("Two fans");
  await save.click();
  await expect(page.getByText("Two fans", { exact: true })).toBeVisible();
  await page.reload();
  await expect(addExamples).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Price for Happy Returns" }),
  ).toHaveText("$12.50");
  const search = page.getByLabel("Search cultivars");
  await search.fill("Happy Returns");
  const duplicate = page.getByRole("button", {
    name: "Happy Returns already in catalog",
  });
  await expect(duplicate).toBeDisabled();
  await search.press("ArrowDown");
  await expect(duplicate).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Happy Returns",
      cultivarReferenceId: "integration-happy-returns",
      description: "Two fans",
      price: 12.5,
    },
    {
      name: "Bela Lugosi",
      cultivarReferenceId: "integration-bela-lugosi",
      price: null,
    },
  ]);
});

test("a grower can map a wide spreadsheet on a phone and correct the name column", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Upload file", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "sale.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Name,Price,Row,Stock,Donor,Color,Bed,Size,Year,Division\nIntegration Bloom,15,1,5,Hill Farm,Pink,A,6,2026,Double fan",
    ),
  });
  const mapping = page.getByRole("table", { name: "Column mapping" });
  await expect(mapping.getByRole("combobox")).toHaveCount(10);
  const last = mapping.getByRole("combobox", { name: "Map Division" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(mapping.getByText("Double fan")).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const name = mapping.getByRole("combobox", { name: "Map Name", exact: true });
  await name.click();
  await page.getByRole("option", { name: "Download only" }).click();
  const check = page.getByRole("button", { name: "Check names" });
  await expect(check).toBeDisabled();
  await expect(page.getByText(/Choose “Cultivar name”/)).toBeVisible();
  await name.click();
  await page.getByRole("option", { name: "Cultivar name" }).click();
  await check.click();
  await expect(
    page.getByRole("region", { name: "Verify names" }),
  ).toBeFocused();
  await expect(mapping).toBeHidden();
  await expect(page.getByRole("button", { name: "Show input" })).toBeInViewport(
    { ratio: 1 },
  );
  await page.reload();
  await page.getByRole("button", { name: "Show input" }).click();
  await expect(name).toHaveText("Cultivar name");
  await expect(mapping.getByText("Double fan")).toBeVisible();
  await page.getByRole("button", { name: "Hide input" }).click();
  await expect(mapping).toBeHidden();
  await page.getByRole("button", { name: "Add ready" }).click();
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Integration Bloom",
      price: 15,
      extraFields: expect.arrayContaining([
        { label: "Division", value: "Double fan" },
      ]),
    },
  ]);
});

test("review accepts suggestions, skips duplicates and keeps unresolved names", async ({
  page,
}) => {
  await page.getByLabel("Search cultivars").fill("Integration Blo");
  await page.getByRole("button", { name: "Add Integration Bloom" }).click();
  await expect.poll(() => savedListings(page)).toHaveLength(1);
  await expect(page.getByRole("region", { name: "Verify names" })).toHaveCount(
    0,
  );
  await page.getByRole("tab", { name: "Paste names", exact: true }).click();
  await page
    .getByLabel("Cultivar names", { exact: true })
    .fill("Integration Bloom\nIntegration Blom\nUnknown Garden Seedling");
  await page.getByRole("button", { name: "Check names", exact: true }).click();
  await page.getByRole("button", { name: "Show input" }).click();
  await expect(page.getByLabel("Cultivar names", { exact: true })).toHaveValue(
    /Integration Blom/,
  );
  await page.getByRole("button", { name: "Hide input" }).click();
  const review = page.getByRole("region", { name: "Verify names" });
  await expect(
    review.getByRole("columnheader", { name: "Your name", exact: true }),
  ).toHaveCount(0);
  await expect(
    review.getByRole("button", { name: /Change match|Find a match/ }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: /Integration Bloom.*%/ }).click();
  await expect(
    review.getByText("Integration Blom", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "2 duplicates · skipped", exact: true }),
  ).toBeVisible();
  await review
    .getByRole("button", { name: "Keep unlinked", exact: true })
    .click();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await expect.poll(() => savedListings(page)).toHaveLength(2);
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Integration Bloom",
      cultivarReferenceId: "integration-cultivar-reference",
    },
    { name: "Unknown Garden Seedling", cultivarReferenceId: null },
  ]);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Your catalog (2)" }),
  ).toBeAttached();
  await page.getByRole("tab", { name: "Paste names", exact: true }).click();
  await expect(page.getByLabel("Cultivar names", { exact: true })).toHaveValue(
    "",
  );
});

test.describe("CSV imports", () => {
  const note = "Reserve two divisions for the west display bed";
  const csv = `Daylily,Price,Private note\nHappy Returns,8,${note}`;

  async function uploadCsv(page: Page, text: string) {
    await page.locator('input[type="file"]').setInputFiles({
      name: "spring.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(text),
    });
  }

  async function downloadRow(
    page: Page,
    button: string,
    reviewIncomplete = false,
  ) {
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: button, exact: true }).click();
    if (reviewIncomplete) {
      await page.getByRole("button", { name: "Download anyway" }).click();
    }
    const file = await downloaded;
    const path = await file.path();
    const name = file.suggestedFilename();
    const rows = name.endsWith(".xlsx")
      ? (await readExcelFile(path))[0]!.data
      : (
          await parseCatalogImportFile(
            new File([await fs.readFile(path)], name),
          )
        ).sheets[0]!.rows;
    expect(rows).toHaveLength(2);
    return Object.fromEntries(
      rows[0]!.map((header, i) => [String(header), rows[1]![i]]),
    );
  }

  async function buildPreview(page: Page) {
    await page.getByRole("button", { name: "Build catalog preview" }).click();
    const preview = page.getByRole("region", { name: "Catalog listings" });
    await expect(
      preview.getByRole("heading", { name: "Happy Returns", exact: true }),
    ).toBeVisible();
    return preview;
  }

  test("Playground keeps private notes out of Daylily names", async ({
    page,
  }) => {
    await page.getByRole("tab", { name: "Upload file" }).click();
    await uploadCsv(page, csv);
    await expect(
      page.getByRole("combobox", { name: "Map Daylily" }),
    ).toHaveText("Cultivar name");
    await page.getByRole("button", { name: "Check names" }).click();
    await page.getByRole("button", { name: "Add ready", exact: true }).click();
    const preview = page.getByRole("region", {
      name: "Playground catalog preview",
    });
    await preview.getByRole("tab", { name: "Cards" }).click();
    await expect(
      preview.getByRole("heading", { name: "Happy Returns", exact: true }),
    ).toBeVisible();
    await expect(preview).not.toContainText(note);
    expect(await downloadRow(page, "Download spreadsheet")).toMatchObject({
      "Cultivar name": "Happy Returns",
      "Registered name": "Happy Returns",
      "Private note": note,
    });
  });

  test("Catalog Importer keeps private notes out of Daylily names", async ({
    page,
  }) => {
    await page.goto("/catalog-importer");
    await uploadCsv(page, csv);
    await expect(
      page.getByRole("combobox", { name: "Cultivar name" }),
    ).toContainText("Daylily");
    const preview = await buildPreview(page);
    await expect(preview).not.toContainText(note);
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    expect(
      await downloadRow(page, "Download prepared import file"),
    ).toMatchObject({
      Name: "Happy Returns",
      "Private Note": note,
      "Daylily Catalog Cultivar Name": "Happy Returns",
    });
  });

  test("conflicting name and private note headings require a choice in both tools", async ({
    page,
  }) => {
    const source = `Spring Inventory,Daylily\nSelection,Private note\nHappy Returns,${note}`;
    await page.getByRole("tab", { name: "Upload file" }).click();
    await uploadCsv(page, source);
    await expect(page.getByText(/Choose “Cultivar name”/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Check names" }),
    ).toBeDisabled();
    await page.getByRole("combobox", { name: "Header row" }).click();
    await page.getByRole("option", { name: "Row 2", exact: true }).click();
    await expect(
      page.getByRole("combobox", { name: "Map Selection" }),
    ).toHaveText("Cultivar name");
    await expect(
      page.getByRole("combobox", { name: "Map Private note" }),
    ).toHaveText("Private note");
    await page.getByRole("button", { name: "Check names" }).click();
    await page.getByRole("button", { name: "Add ready", exact: true }).click();
    expect(await savedListings(page)).toMatchObject([
      { name: "Happy Returns", privateNote: note },
    ]);

    await page.goto("/catalog-importer");
    await uploadCsv(page, source);
    await expect(page.getByText("Cultivar name is required")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Build catalog preview" }),
    ).toBeDisabled();
    await page.getByRole("combobox", { name: "Header row" }).click();
    await page.getByRole("option", { name: /Selection/ }).click();
    await expect(
      page.getByRole("combobox", { name: "Cultivar name" }),
    ).toContainText("Selection");
    const preview = await buildPreview(page);
    await expect(preview).not.toContainText(note);
  });

  test("both tools require a name column on a phone when the sheet has only prices and notes", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const missingNames = `Price,Private note\n8,${note}`;
    await page.getByRole("tab", { name: "Upload file" }).click();
    await uploadCsv(page, missingNames);
    await expect(
      page.getByRole("combobox", { name: "Map Private note" }),
    ).toHaveText("Private note");
    await expect(page.getByText(/Choose “Cultivar name”/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Check names" }),
    ).toBeDisabled();

    await page.goto("/catalog-importer");
    await uploadCsv(page, missingNames);
    await expect(page.getByText("Cultivar name is required")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Build catalog preview" }),
    ).toBeDisabled();
  });

  test("Catalog Importer requires review of a decimal comma price", async ({
    page,
  }) => {
    await page.goto("/catalog-importer");
    await uploadCsv(page, 'name,price\nHappy Returns,"12,50"');
    const preview = await buildPreview(page);
    await expect(preview).not.toContainText("$1,250.00");
    await page.getByRole("button", { name: "Continue to issues" }).click();
    const price = page.getByLabel("Correct price for row 2");
    await expect(price).toHaveValue("12,50");
    const save = page.getByRole("button", { name: "Save price for row 2" });
    await expect(save).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Save all", exact: true }),
    ).toBeDisabled();

    const downloads = [
      "Download prepared import file",
      "Download enhanced original",
    ];
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    for (const button of downloads) {
      expect(await downloadRow(page, button, true)).toMatchObject({
        Name: "Happy Returns",
        Price: "12,50",
      });
    }

    await page.getByRole("button", { name: "Issues 0/1" }).click();
    await expect(price).toHaveValue("12,50");
    await price.fill("12.50");
    await save.click();
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(preview.getByText("$12.50", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    for (const button of downloads) {
      const row = await downloadRow(page, button);
      expect(row.Name).toBe("Happy Returns");
      expect(Number(row.Price)).toBe(12.5);
    }
  });
});

test("spreadsheet preserves donor rows, quantities and multiline notes through reload and download", async ({
  page,
}) => {
  await page.getByRole("tab", { name: "Upload file", exact: true }).click();
  await capture(page, "desktop-spreadsheet");
  const buffer = await writeExcelFile([
    { sheet: "Instructions", data: [["Use the Sale sheet"]] },
    {
      sheet: "Sale",
      data: [
        ["Name", "Price", "Quantity", "Donor", "Private note", "Lists"],
        [
          "Integration Bloom",
          12.5,
          3,
          "Garden A",
          "Keep separate\nBed 2",
          "Front, display\nSale",
        ],
        ["Integration Bloom", 8, 2, "Garden B", "Other donor"],
      ],
    },
  ]).toBuffer();
  await page.locator('input[type="file"]').setInputFiles({
    name: "sale.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer,
  });
  await page.getByRole("combobox", { name: "Sheet", exact: true }).click();
  await page.getByRole("option", { name: "Sale", exact: true }).click();
  await page.getByRole("tab", { name: "Paste names", exact: true }).click();
  await page.getByRole("tab", { name: "Upload file", exact: true }).click();
  await expect(page.getByText("sale.xlsx", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "mobile-spreadsheet-columns");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Check names" }).click();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await expect.poll(() => savedListings(page)).toHaveLength(2);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Your catalog (2)" }),
  ).toBeVisible();
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Integration Bloom",
      price: 12.5,
      privateNote: "Keep separate\nBed 2",
      lists: ["Front, display", "Sale"],
      extraFields: [
        { label: "Quantity", value: "3" },
        { label: "Donor", value: "Garden A" },
      ],
    },
    {
      name: "Integration Bloom",
      price: 8,
      privateNote: "Other donor",
      extraFields: [
        { label: "Quantity", value: "2" },
        { label: "Donor", value: "Garden B" },
      ],
    },
  ]);
  await page
    .getByRole("button", { name: "Search and filters", exact: true })
    .click();
  const search = page.getByPlaceholder("Search listings...");
  await search.fill("No matching listing");
  await expect(
    page.getByText("0 of 2 listings", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download all 2 listings", exact: true }),
  ).toHaveAccessibleDescription(
    "This spreadsheet includes your private notes.",
  );
  const filteredDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download all 2 listings", exact: true })
    .click();
  const filteredOutput = await readExcelFile(
    await (await filteredDownload).path(),
  );
  expect(filteredOutput[0]?.data).toHaveLength(3);
  await expect(page.getByText(/Spreadsheet downloaded/)).toBeVisible();
  await expect(
    page.locator(
      'main a[href^="/dashboard"], main a[href^="/catalog-importer"], main a[href^="/sign-up"], main a[href^="/start-membership"]',
    ),
  ).toHaveCount(0);
  await search.clear();
  await page
    .getByRole("region", { name: "Playground catalog preview" })
    .getByRole("tab", { name: "Table", exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: "Select Integration Bloom", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Show selected", exact: true })
    .click();
  await expect(
    page.getByText("1 of 2 listings", { exact: true }),
  ).toBeVisible();

  const downloaded = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download all 2 listings", exact: true })
    .click();
  const output = await readExcelFile(await (await downloaded).path());
  expect(output).toEqual(filteredOutput);
  const headers = output[0]!.data[0]!;
  expect(output[0]!.data[1]![headers.indexOf("Imported: Donor")]).toBe(
    "Garden A",
  );
  expect(output[0]!.data[2]![headers.indexOf("Imported: Donor")]).toBe(
    "Garden B",
  );
  expect(output[0]!.data[1]![headers.indexOf("Private note")]).toBe(
    "Keep separate\nBed 2",
  );
  await page
    .getByRole("button", { name: "Reset catalog", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Reset to empty", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("tab", { name: "Upload file", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Upload file", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.locator('input[type="file"]').setInputFiles({
    name: "round-trip.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await fs.readFile(await (await downloaded).path()),
  });
  await page.getByRole("button", { name: "Check names", exact: true }).click();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await expect.poll(() => savedListings(page)).toHaveLength(2);
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Integration Bloom",
      price: 12.5,
      privateNote: "Keep separate\nBed 2",
      lists: ["Front, display", "Sale"],
      extraFields: [
        { label: "Quantity", value: "3" },
        { label: "Donor", value: "Garden A" },
      ],
    },
    { name: "Integration Bloom", price: 8, privateNote: "Other donor" },
  ]);
});

test("invalid input is kept for correction without adding partial rows", async ({
  page,
}) => {
  await page.getByRole("tab", { name: "Paste names", exact: true }).click();
  await page
    .getByLabel("Cultivar names", { exact: true })
    .fill("Flower\tPrice\nIntegration Bloom\t12");
  await expect(
    page.getByRole("button", { name: "Check names", exact: true }),
  ).toBeDisabled();
  await page.getByRole("tab", { name: "Upload file", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "prices.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Name,Price\nIntegration Bloom,12\nAnother Flower,two for $30",
    ),
  });
  await page.getByRole("button", { name: "Check names" }).click();
  await expect(
    page.getByRole("region", { name: "Invalid data", exact: true }),
  ).toBeVisible();
  expect(await savedListings(page)).toEqual([]);
  await page.getByRole("button", { name: "Show input" }).click();
  await page.getByRole("combobox", { name: "Map Price", exact: true }).click();
  await page
    .getByRole("option", { name: "Download only", exact: true })
    .click();
  await page.getByRole("button", { name: "Check names" }).click();
  await page
    .getByRole("button", { name: "Keep unlinked", exact: true })
    .click();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await expect.poll(() => savedListings(page)).toHaveLength(2);
  expect(await savedListings(page)).toMatchObject([
    { price: null, extraFields: [{ label: "Price", value: "12" }] },
    { price: null, extraFields: [{ label: "Price", value: "two for $30" }] },
  ]);
});

test("members can separate dashboard lists or keep a comma in a list name", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  async function upload(name: string) {
    await page.getByRole("tab", { name: "Upload file" }).click();
    const csv = createSpreadsheetCsv([
      [...DASHBOARD_LISTINGS_EXPORT_HEADERS],
      [name, 0, "", "Bed 1", "", "", "", 0, "Favorites, Spring Sale"],
    ]);
    await page.locator('input[type="file"]').setInputFiles({
      name: "listings.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
  }
  await upload("Garden seedling");
  const check = page.getByRole("button", { name: "Check names", exact: true });
  const split = page.getByRole("radio", { name: "Separate lists at commas" });
  await expect(split).toBeVisible();
  await capture(page, "dashboard-lists-phone");
  await expect(check).toBeDisabled();
  await page.getByRole("radio", { name: "Keep commas in list names" }).check();
  await check.click();
  const add = page.getByRole("button", { name: "Add ready", exact: true });
  await add.click();
  expect(await savedListings(page)).toMatchObject([
    { lists: ["Favorites, Spring Sale"] },
  ]);
  await upload("Second seedling");
  await split.check();
  await page.reload();
  await expect(split).toBeChecked();
  await check.click();
  await add.click();
  expect(await savedListings(page)).toMatchObject([
    { lists: ["Favorites, Spring Sale"] },
    {
      name: "Second seedling",
      lists: ["Favorites", "Spring Sale"],
      price: 0,
      privateNote: "Bed 1",
    },
  ]);
});

test("spreadsheet match choices keep sale names, notes and extra fields in the local catalog", async ({
  page,
}) => {
  await page.getByRole("tab", { name: "Upload file", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "sizes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Name,Price,Notes,Donor\nIntegration Bloom double fan,20.50,North bed,Garden A\nIntegration Bloom single fan,10,South bed,Garden B",
    ),
  });
  await expect(
    page.getByRole("combobox", { name: "Map Notes", exact: true }),
  ).toHaveText(/Private note/);
  await page.getByRole("button", { name: "Check names", exact: true }).click();
  const potential = page.getByRole("region", {
    name: "Potential matches",
    exact: true,
  });
  await expect(potential.getByText("$20.50", { exact: false })).toBeVisible();
  await expect(
    potential.getByText("North bed", { exact: false }),
  ).toBeVisible();
  await potential
    .getByRole("button", { name: /Integration Bloom .*%/ })
    .first()
    .click();
  await potential
    .getByRole("button", { name: /Integration Bloom .*%/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Integration Bloom double fan",
      price: 20.5,
      privateNote: "North bed",
      cultivarReferenceId: "integration-cultivar-reference",
      extraFields: [{ label: "Donor", value: "Garden A" }],
    },
    {
      name: "Integration Bloom single fan",
      price: 10,
      privateNote: "South bed",
      cultivarReferenceId: "integration-cultivar-reference",
    },
  ]);
  await page
    .getByRole("button", {
      name: "Price for Integration Bloom double fan",
      exact: true,
    })
    .click();
  await page
    .getByRole("spinbutton", {
      name: "Price for Integration Bloom double fan",
      exact: true,
    })
    .fill("22");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", {
      name: "Price for Integration Bloom double fan",
      exact: true,
    }),
  ).toBeFocused();
  await page.getByRole("tab", { name: "Paste names", exact: true }).click();
  await page
    .getByLabel("Cultivar names", { exact: true })
    .fill("Integration Bloom");
  await page.getByRole("button", { name: "Check names", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "1 duplicate · skipped", exact: true }),
  ).toBeVisible();
  expect(await savedListings(page)).toMatchObject([
    { price: 22 },
    { price: 10 },
  ]);
});

async function rejectNextCatalogWrite(page: Page) {
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "daylily-catalog:temp-list") {
        Storage.prototype.setItem = write;
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return write.call(this, key, value);
    };
  });
}

test("Add ready keeps a failed batch and retries without exceeding the combined quota", async ({
  page,
}) => {
  const note = "x".repeat(4_400);
  await checkPlaygroundCsv(
    page,
    `Name,Private note,Cultivar reference ID\nGarden seedling,${note},`,
  );
  const review = page.getByRole("region", { name: "Verify names" });
  const addReady = review.getByRole("button", {
    name: "Add ready",
    exact: true,
  });
  await expect(
    review.getByText("Garden seedling", { exact: true }),
  ).toBeVisible();
  const savedDraft = () =>
    page.evaluate(() => localStorage.getItem("daylily-catalog:temp-review"));
  const original = await savedDraft();
  expect(original?.length).toBeGreaterThan(8_800);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      const draftSize =
        this.getItem("daylily-catalog:temp-review")?.length ?? 0;
      if (
        key === "daylily-catalog:temp-list" &&
        value.length + draftSize > 12_000
      )
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  await rejectNextCatalogWrite(page);
  await addReady.click();

  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "This browser could not save the list" }),
  ).toBeVisible();
  await expect(
    review.getByText("Garden seedling", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("1 added", { exact: true })).toHaveCount(0);
  expect(await savedListings(page)).toEqual([]);
  expect(await savedDraft()).toBe(original);

  await addReady.click();
  await expect(review).toHaveCount(0);
  await expect(page.getByText("1 added", { exact: true })).toBeVisible();
  expect(await savedDraft()).toBeNull();
  expect(await savedListings(page)).toMatchObject([
    { name: "Garden seedling", privateNote: note },
  ]);
});

test("catalog edits, bulk removal, and Undo stay available after a failed write", async ({
  page,
}) => {
  await checkPlaygroundCsv(
    page,
    "Name,Cultivar reference ID\nRetry rose,\nRetry gold,",
  );
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await page
    .getByRole("button", { name: "Edit Retry rose", exact: true })
    .click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("New rose name");
  await rejectNextCatalogWrite(page);
  const save = page.getByRole("button", { name: "Save Changes", exact: true });
  await save.click();
  await expect(
    page.getByRole("button", { name: "Edit New rose name", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Download it before you leave this page/),
  ).toBeVisible();
  expect(await savedListings(page)).toMatchObject([
    { name: "Retry rose" },
    { name: "Retry gold" },
  ]);
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download spreadsheet", exact: true })
    .click();
  expect(
    JSON.stringify(await readExcelFile(await (await download).path())),
  ).toContain("New rose name");

  await page
    .getByRole("checkbox", { name: "Select New rose name", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Bulk actions (1)", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Remove selected" }).click();
  await expect.poll(() => savedListings(page)).toHaveLength(1);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await rejectNextCatalogWrite(page);
  await undo.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Your catalog (2)", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Download it before you leave this page/),
  ).toBeVisible();
  expect(await savedListings(page)).toHaveLength(1);
});

test("a listing cannot get a 101st list through the picker or bulk actions", async ({
  page,
}) => {
  const lists = Array.from({ length: 100 }, (_, index) => `List ${index + 1}`);
  await checkPlaygroundCsv(
    page,
    [
      "Name,Lists,Cultivar reference ID",
      `Limit rose,"${lists.join("\n")}",`,
      "Extra rose,List 101,",
    ].join("\n"),
  );
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Lists for Limit rose" });
  const search = page.getByRole("combobox", { name: "Find or create a list" });
  await picker.click();
  await search.fill("List 101");
  await expect(
    page.getByRole("option", { name: "List 101", exact: true }),
  ).toBeDisabled();
  await search.fill("New list");
  await expect(page.getByRole("option", { name: /Create/ })).toHaveCount(0);
  await expect(
    page.getByText("Remove a list before you add another."),
  ).toBeVisible();
  await search.fill("List 1");
  await page.getByRole("option", { name: "List 1", exact: true }).click();
  if ((await picker.getAttribute("aria-expanded")) === "false")
    await picker.click();
  await search.fill("New list");
  await page
    .getByRole("option", { name: "Create “New list”", exact: true })
    .click();
  await page.keyboard.press("Escape");

  await page.getByRole("checkbox", { name: "Select Limit rose" }).click();
  await page.getByRole("button", { name: "Bulk actions (1)" }).click();
  await page.getByRole("menuitem", { name: "Add to list" }).click();
  const dialog = page.getByRole("dialog", { name: "Add 1 to list" });
  await dialog.getByRole("combobox", { name: "Choose a list" }).click();
  await search.fill("List 101");
  await page.getByRole("option", { name: "List 101", exact: true }).click();
  await dialog.getByRole("button", { name: "Add to list" }).click();
  await expect(
    page.getByText("A listing can be on at most 100 lists."),
  ).toBeVisible();
  expect(await savedListings(page)).toMatchObject([
    { name: "Limit rose", lists: [...lists.slice(1), "New list"] },
    { name: "Extra rose", lists: ["List 101"] },
  ]);
});

test("spreadsheet skips only exact repeats and preserves the selected view", async ({
  page,
}) => {
  await checkPlaygroundCsv(
    page,
    [
      "Name,Cultivar reference ID",
      "Garden Bloom,integration-cultivar-reference",
      `Garden Bloom,${secondCultivarId}`,
      `Rose division,${secondCultivarId}`,
      "Garden Bloom,integration-cultivar-reference",
    ].join("\n"),
  );
  await expect(
    page.getByRole("button", { name: "1 duplicate · skipped" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ready (3)", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your catalog (3)", exact: true }),
  ).toBeVisible();
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Garden Bloom",
      cultivarReferenceId: "integration-cultivar-reference",
    },
    { name: "Garden Bloom", cultivarReferenceId: secondCultivarId },
    { name: "Rose division", cultivarReferenceId: secondCultivarId },
  ]);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Download spreadsheet", exact: true }),
  ).toBeEnabled();
  await capture(page, "playground-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("tab", { name: "Cards", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "Edit Rose division", exact: true }),
  ).toBeVisible();
  await capture(page, "playground-phone");
  await page
    .getByRole("region", { name: "Playground catalog preview" })
    .getByRole("tab", { name: "Table", exact: true })
    .click();
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Playground catalog preview" })
      .getByRole("tab", { name: "Table", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});

test("an overlong cultivar ID stays in review without blocking valid rows", async ({
  page,
}) => {
  await checkPlaygroundCsv(
    page,
    [
      "Name,Cultivar reference ID",
      "Valid Bloom,integration-cultivar-reference",
      `ID to correct,${"x".repeat(201)}`,
      "Valid seedling,",
    ].join("\n"),
  );
  const invalid = page.getByRole("region", {
    name: "Invalid data",
    exact: true,
  });
  await expect(
    invalid.getByText("Use 200 characters or fewer for the cultivar ID."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ready (2)", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await expect(invalid).toBeVisible();
  expect(await savedListings(page)).toMatchObject([
    {
      name: "Valid Bloom",
      cultivarReferenceId: "integration-cultivar-reference",
    },
    { name: "Valid seedling", cultivarReferenceId: null },
  ]);
  await invalid.getByRole("textbox", { name: /ID to correct/ }).clear();
  await invalid.getByRole("button", { name: "Check again" }).click();
  await expect(invalid).toHaveCount(0);
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  expect(await savedListings(page)).toHaveLength(3);
});

test("temp-list opens an unlisted Playground and keeps the original saved flowers", async ({
  page,
  request,
}) => {
  const response = await request.get("/temp-list", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toBe("/playground");
  const legacy = {
    id: "saved-temp-flower",
    name: "My seedling",
    price: 15,
    description: "Double fan",
    privateNote: "Row 7",
    cultivarReferenceId: null,
  };
  await page.evaluate(
    (row) =>
      localStorage.setItem("daylily-catalog:temp-list", JSON.stringify([row])),
    legacy,
  );
  await page.goto("/temp-list");
  await expect(page).toHaveURL("/playground");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  await expect(
    page.getByRole("button", { name: "Edit My seedling", exact: true }),
  ).toBeVisible();
  expect(await savedListings(page)).toEqual([legacy]);
  await expect(page.locator('nav a[href="/playground"]')).toHaveCount(0);
  await expect(
    page.locator('nav a[href="/catalog-importer"]').first(),
  ).toBeAttached();
  await page.goto("/sign-up");
  await expect(page).toHaveURL("/catalog-importer");
  await page.getByRole("button", { name: "Use sample catalog" }).click();
  const buildPreview = page.getByRole("button", {
    name: "Build catalog preview",
  });
  await expect(buildPreview).toBeVisible();
  await page.reload();
  await expect(buildPreview).toBeVisible();
  await page.goto("/temp-list");
  expect(await savedListings(page)).toEqual([legacy]);
  await page
    .getByRole("button", { name: "Reset catalog", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Reset to empty", exact: true })
    .click();
  await expect.poll(() => savedListings(page)).toEqual([]);
  await page.goto("/onboarding");
  await expect(page).toHaveURL("/catalog-importer");
  await expect(buildPreview).toBeVisible();
  await expect(
    page.getByText("Sample daylily catalog.csv", { exact: true }),
  ).toBeVisible();
  expect(await savedListings(page)).toEqual([]);
});

test("capacity Undo and corrupt-storage recovery preserve the local source", async ({
  page,
}) => {
  test.setTimeout(60_000);
  page.setDefaultTimeout(15_000);
  await page.evaluate(() =>
    localStorage.setItem(
      "daylily-catalog:temp-list",
      JSON.stringify(
        Array.from({ length: 5000 }, (_, index) => ({
          id: `boundary-${index}`,
          name: `Boundary ${index}`,
          price: null,
          description: "",
          privateNote: "",
          cultivarReferenceId: null,
        })),
      ),
    ),
  );
  await page.reload();
  await expect(page.getByLabel("Search cultivars")).toBeDisabled();
  await expect(
    page.getByText("Your catalog is full.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Delete Boundary 0", exact: true })
    .click();
  await page.getByRole("tab", { name: "Paste names", exact: true }).click();
  await page
    .getByLabel("Cultivar names", { exact: true })
    .fill("First missing name\nSecond missing name");
  await expect(
    page.getByText("Room for 1 more flower. The limit is 5,000.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Check names", exact: true }),
  ).toBeDisabled();
  await page.getByRole("tab", { name: "Search", exact: true }).click();
  await page.getByLabel("Search cultivars").fill("Integration Blo");
  await page
    .getByRole("button", { name: "Add Integration Bloom", exact: true })
    .click();
  await page.locator('[data-sonner-toast][data-front="true"]').hover();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => savedListings(page)).toHaveLength(5001);
  let releaseDetails!: () => void;
  const details = new Promise<void>((resolve) => {
    releaseDetails = resolve;
  });
  await page.route("**/api/v1/cultivars/match", async (route) => {
    await details;
    await route.fallback();
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Your catalog (5001)", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download spreadsheet", exact: true }),
  ).toBeEnabled();
  const edit = page.getByRole("button", {
    name: "Edit Boundary 1",
    exact: true,
  });
  const price = page.getByRole("spinbutton", {
    name: "Price for Boundary 1",
    exact: true,
  });
  try {
    await expect(edit).toBeDisabled();
    await page
      .getByRole("button", { name: "Price for Boundary 1", exact: true })
      .click();
    await price.fill("15");
  } finally {
    releaseDetails();
  }
  await expect(edit).toBeEnabled();
  await expect(price).toBeFocused();
  await expect(price).toHaveValue("15");
  await page.keyboard.press("Enter");
  await expect
    .poll(
      async () =>
        (
          (await savedListings(page)) as {
            name: string;
            price: number | null;
          }[]
        ).find((row) => row.name === "Boundary 1")?.price,
    )
    .toBe(15);
  const raw = '[{"name":"Preserve this raw source"},';
  await page.evaluate(
    (value) => localStorage.setItem("daylily-catalog:temp-list", value),
    raw,
  );
  await page.reload();
  await expect(page.getByLabel("Search cultivars")).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Download saved data", exact: true }),
  ).toBeEnabled();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download saved data", exact: true })
    .click();
  expect(await fs.readFile(await (await download).path(), "utf8")).toBe(raw);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("daylily-catalog:temp-list"),
    ),
  ).toBe(raw);
  await page
    .getByRole("button", { name: "Reset saved data", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Reset to empty", exact: true })
    .click();
  await rejectNextCatalogWrite(page);
  await page.getByLabel("Search cultivars").fill("Integration Blo");
  await page
    .getByRole("button", { name: "Add Integration Bloom", exact: true })
    .click();
  await expect(
    page.getByText(/This browser could not save the list/),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Your catalog (1)", exact: true }),
  ).toBeVisible();
  const workingDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download spreadsheet", exact: true })
    .click();
  const output = await readExcelFile(await (await workingDownload).path());
  expect(JSON.stringify(output)).toContain("Integration Bloom");
  await page
    .getByRole("button", { name: "Price for Integration Bloom", exact: true })
    .click();
  await page
    .getByRole("spinbutton", {
      name: "Price for Integration Bloom",
      exact: true,
    })
    .fill("10");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => savedListings(page))
    .toMatchObject([{ name: "Integration Bloom", price: 10 }]);
});

test("print preview follows filters and downloads the selected cards", async ({
  page,
}) => {
  await checkPlaygroundCsv(
    page,
    "Name,Cultivar reference ID\nPrint Red,\nPrint Gold,",
  );
  await page.getByRole("button", { name: "Add ready", exact: true }).click();
  await page.getByRole("button", { name: "Print cards", exact: true }).click();
  const print = page.getByRole("region", {
    name: "Printable cards",
    exact: true,
  });
  await expect(print).toBeFocused();
  await expect(print.getByAltText("First page preview")).toBeVisible();
  await expect(
    print.getByRole("button", { name: "Generate all 2 cards", exact: true }),
  ).toBeVisible();
  await print.getByRole("button", { name: "Close printable cards" }).click();
  const printButton = page.getByRole("button", {
    name: "Print cards",
    exact: true,
  });
  await expect(printButton).toBeFocused();
  await printButton.click();
  await expect(print).toBeVisible();
  await page
    .getByRole("button", { name: "Search and filters", exact: true })
    .click();
  await page.getByPlaceholder("Search listings...").fill("Print Red");
  await expect(print).toHaveCount(0);
  await page
    .getByRole("button", { name: "Print 1 filtered card", exact: true })
    .click();
  await expect(print.getByAltText("First page preview")).toBeVisible();
  const download = page.waitForEvent("download");
  await print.getByRole("link", { name: "Download PDF", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.pdf$/);
  const pdf = await fs.readFile(await file.path(), "latin1");
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
  if (process.env.TEMP_LIST_INPUT_EVIDENCE_DIR)
    await file.saveAs(
      path.join(
        process.env.TEMP_LIST_INPUT_EVIDENCE_DIR,
        "playground-print.pdf",
      ),
    );
  await capture(page, "playground-print");
});
