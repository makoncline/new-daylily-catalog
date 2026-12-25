import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PreviewCatalogView } from "@/app/catalog-importer/preview/preview-catalog";
import type { PreviewCatalog } from "@/app/catalog-importer/preview/types";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";

const catalog: PreviewCatalog = {
  previewId: "fixture",
  sourceName: "Example Garden",
  sourceUrl: "https://example.invalid/price-list",
  checkedAt: "2026-03-01",
  season: "Spring",
  review: ["Check the spelling of Pink Cloud and Pink Clouds."],
  rows: [
    {
      name: "BIRD’S SONG",
      priceCents: 1250,
      unit: "double fan",
      sourceRow: "item 1",
    },
    { name: "ALPINE", priceCents: null, unit: "", sourceRow: "item 2" },
    {
      name: "ZERO",
      priceCents: 0,
      unit: "fan",
      sourceRow: "item 3",
      limited: true,
      veryLimited: true,
    },
  ],
};

function props() {
  return {
    catalog,
    onTrack: vi.fn(),
    onEdit: vi.fn(),
    onUpgrade: vi.fn(),
    busy: false,
    error: null,
  };
}
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it("sorts known prices first, searches names and reports only settled outcomes", () => {
  vi.useFakeTimers();
  const view = props();
  const { rerender } = render(<PreviewCatalogView {...view} />);
  click("1 review note");
  expect(screen.getByText(/Check the spelling/)).toBeVisible();
  expect(screen.getByText("3 cultivars")).toBeVisible();
  const sort = screen.getByRole("combobox");
  fireEvent.change(sort, { target: { value: "low" } });
  expect(screen.getAllByRole("rowheader")[0]).toHaveTextContent("ZERO");
  fireEvent.change(sort, { target: { value: "high" } });
  expect(screen.getAllByRole("rowheader")[0]).toHaveTextContent("BIRD’S SONG");
  expect(screen.getAllByRole("rowheader").at(-1)).toHaveTextContent("ALPINE");
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "bi" } });
  fireEvent.change(input, { target: { value: "birds" } });
  expect(screen.getByText("1 of 3 cultivars")).toBeVisible();
  expect(screen.getByText("$12.50")).toBeVisible();
  vi.advanceTimersByTime(1000);
  rerender(
    <PreviewCatalogView
      {...view}
      onTrack={(event) => {
        view.onTrack(event);
      }}
    />,
  );
  vi.advanceTimersByTime(1000);
  fireEvent.change(input, { target: { value: "unlisted" } });
  vi.advanceTimersByTime(1000);
  click("Show all cultivars");
  expect(screen.getAllByRole("rowheader")).toHaveLength(3);
  expect(view.onTrack.mock.calls).toEqual([
    ["sort"],
    ["sort"],
    ["search"],
    ["empty_search"],
  ]);
});

it("downloads every row with safe spreadsheet cells, units and dated source notes", async () => {
  const createObjectURL = vi.fn((_blob: Blob) => "blob:fixture");
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = createObjectURL;
    },
  );
  const save = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => undefined);
  const view = props();
  const rows = [
    ...catalog.rows,
    {
      name: ' =SUM(1,2) "x"',
      priceCents: 100,
      unit: "\t@unit",
      sourceRow: "item 4",
    },
  ];
  render(<PreviewCatalogView {...view} catalog={{ ...catalog, rows }} />);
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "alpine" },
  });
  click("Download full CSV");
  expect(save).toHaveBeenCalledOnce();
  expect(view.onTrack.mock.calls).toEqual([["download"]]);
  const csv = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () =>
      reject(reader.error ?? new Error("Failed to read CSV"));
    reader.readAsText(createObjectURL.mock.calls[0]![0]);
  });
  expect(csv.split("\r\n")).toEqual([
    'Name,Price,Unit,"Price list note (Mar 1, 2026)"',
    "BIRD’S SONG,12.50,double fan,",
    "ALPINE,,,",
    "ZERO,0.00,fan,Very limited on price list",
    '"\' =SUM(1,2) ""x""",1.00,\'\t@unit,',
  ]);
});

it("shows only matched reference thumbnails and keeps the list useful offline", () => {
  const view = props();
  const url =
    "https://media.daylilycatalog.com/cultivars/cr-v2-ahs-1/test/thumb-200.webp";
  const rows = [
    {
      ...catalog.rows[0]!,
      reference: {
        id: "cr-v2-ahs-1",
        slug: "bird~27s-song",
        thumbnailUrl: url,
      },
    },
    {
      ...catalog.rows[1]!,
      reference: { id: "cr-ahs-2", slug: "alpine", thumbnailUrl: url },
    },
    {
      ...catalog.rows[2]!,
      reference: {
        id: "cr-ahs-3",
        slug: "../other",
        thumbnailUrl: "https://example.invalid/thumb-200.webp",
      },
    },
  ].map((row) => ({ ...row, unit: "" }));
  const { container } = render(
    <PreviewCatalogView {...view} catalog={{ ...catalog, rows }} />,
  );
  expect(screen.queryByRole("columnheader", { name: "Unit" })).toBeNull();
  const link = screen.getByRole("link", { name: "BIRD’S SONG" });
  expect(link).toHaveAttribute(
    "href",
    "https://daylilycatalog.com/cultivar/bird~27s-song",
  );
  expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
  expect(container.querySelectorAll("img")).toHaveLength(1);
  const image = within(link).getByAltText("");
  expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
  fireEvent.error(image);
  expect(container.querySelector("img")).toBeNull();
  expect(screen.getByRole("link", { name: "ALPINE" })).toBeVisible();
  expect(screen.queryByRole("link", { name: /ZERO/ })).toBeNull();
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
  expect(view.onTrack.mock.calls).toEqual([["row_open"]]);
  for (const control of container.querySelectorAll("a,input,select,button")) {
    expect(control).toHaveClass("ph-no-capture");
    expect(control).toHaveAttribute("data-sentry-mask");
  }
});

it("keeps free editing separate from paid publishing and permits retry after a failure", () => {
  const view = props();
  const { rerender } = render(<PreviewCatalogView {...view} />);
  click("Edit a free copy");
  expect(view.onEdit).toHaveBeenCalledOnce();
  expect(view.onUpgrade).not.toHaveBeenCalled();
  rerender(<PreviewCatalogView {...view} busy />);
  expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toBeDisabled();
  rerender(<PreviewCatalogView {...view} error="Please try again." />);
  expect(screen.getByRole("alert")).toHaveTextContent("Please try again.");
  expect(screen.getByRole("table")).toBeVisible();
  click("Pro options");
  expect(screen.getByRole("button", { name: "Upgrade to Pro" })).toHaveFocus();
  expect(screen.getByText(/Optional paid membership/)).toHaveTextContent(
    SUBSCRIPTION_CONFIG.OFFER.ANNUAL_USD,
  );
  click("Upgrade to Pro");
  expect(view.onUpgrade).toHaveBeenCalledOnce();
});

it("keeps private fragments out of print headers", () => {
  const view = props();
  const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
  render(<PreviewCatalogView {...view} />);
  history.replaceState(null, "", "/#example");
  click("Print visible cultivars");
  expect(print).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Download the CSV");
  history.replaceState(null, "", "/");
  click("Print visible cultivars");
  expect(print).toHaveBeenCalledOnce();
  expect(view.onTrack.mock.calls).toEqual([["print"]]);
});
