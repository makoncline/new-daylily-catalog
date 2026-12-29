// @vitest-environment node
import assert from "node:assert/strict";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, expect, it, vi } from "vitest";
import {
  createTempListing,
  toTempPreviewRow,
} from "@/app/(public)/playground/_lib/temp-list";
import { generateTempCatalogPdf } from "@/app/(public)/playground/_lib/temp-list-downloads";
import { CULTIVAR_NOTE_TOP_HEADER } from "@/lib/social-card";

const happyReturns = {
  cultivarReferenceId: "cr-happy-returns",
  displayName: "Happy Returns",
  normalizedName: "happy returns",
  bloomSizeIn: 3.15,
  bloomSeason: "E",
  color: "Yellow",
  confidence: 100,
  form: "Single",
  hybridizer: "Apps",
  imageAsset: null,
  imageUrl: null,
  listingCount: 12,
  ploidy: "Dip",
  rebloom: true,
  scapeHeightIn: 18,
  year: 1986,
};

afterEach(() => vi.restoreAllMocks());

it("prints sale details in list order without private notes", async () => {
  const names = ["Seedling B", "Seedling C", "Seedling A", "Seedling D"];
  const rows = names.map((name, index) =>
    toTempPreviewRow(
      {
        ...createTempListing(name),
        description: index === 1 ? "Single fan\nPickup only" : "Single fan",
        price: index === 1 ? null : 8 + index,
        privateNote: "West bed",
      },
      null,
    ),
  );
  const sale = {
    ...createTempListing("Happy Returns (Club sale)"),
    cultivarReferenceId: happyReturns.cultivarReferenceId,
    description:
      "Double fan. Pick up at the club sale on Saturday. We can also bring this plant to the next meeting if you tell us ahead of time. Look for our table by the garden gate. The price covers both fans.",
    price: 12,
    privateNote: "East bed",
  };
  rows.push(toTempPreviewRow(sale, happyReturns));

  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const fetchCard = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(png, { headers: { [CULTIVAR_NOTE_TOP_HEADER]: "468" } }),
    );
  const { signal } = new AbortController();
  const pdf = await generateTempCatalogPdf({
    rows,
    cardsPerPage: 4,
    variant: "print",
    imageCache: new Map(),
    onProgress: vi.fn(),
    signal,
  });
  expect(fetchCard).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
    signal,
  });
  const request = fetchCard.mock.calls[0]?.[0];
  assert(typeof request === "string");
  const [path, query] = request.split("?");
  expect(path).toBe("/api/og/cultivar/happy-returns");
  expect([...new URLSearchParams(query)].sort()).toEqual([
    ["layout", "sheet"],
    ["v", expect.stringMatching(/^\d+$/)],
    ["variant", "print"],
  ]);

  const task = getDocument({
    data: await pdf.arrayBuffer(),
    useSystemFonts: true,
  });
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(2);
    async function pageText(number: number) {
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      return items.map((item) => ("str" in item ? item.str : "")).join(" ");
    }
    const first = await pageText(1);
    const second = await pageText(2);
    expect(first.match(/Seedling [A-D]/g)).toEqual(names);
    expect(first).toContain("Single fan");
    expect(first).toContain("Pickup only");
    expect(first.match(/\$\d+\.\d{2}/g)).toEqual(["$8.00", "$10.00", "$11.00"]);
    expect(first).not.toContain(sale.name);
    expect(second).toContain(sale.name);
    expect(second.replace(/\s+/g, " ")).toContain(sale.description);
    expect(second).toContain("$12.00");
    expect(second).not.toContain("Seedling");
    expect(first + second).not.toMatch(/West bed|East bed/);
  } finally {
    await task.destroy();
  }
});
