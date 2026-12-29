import "fake-indexeddb/auto";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CatalogImporterWorkbench } from "@/app/(public)/catalog-importer/_components/catalog-importer-workbench";
import { useCatalogImporterWorkbench } from "@/app/(public)/catalog-importer/_hooks/use-catalog-importer-workbench";
import { TempListClient } from "@/app/(public)/playground/_components/temp-list-client";
import { getTempListSnapshot } from "@/app/(public)/playground/_lib/temp-list-store";
import {
  clearCatalogImporterDraft,
  readCatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import { createSpreadsheetCsv } from "@/lib/catalog-importer";
import { parseCatalogImportFile } from "@/lib/catalog-importer-file";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/analytics/posthog", () => ({
  capturePosthogEvent: vi.fn(),
  getPosthogClient: async () => null,
}));

const publicFirst = "Name,Price,Description,Private note\r\n";
const privateFirst = "Name,Price,Private note,Description\r\n";
const prefix = privateFirst + "Reference Bloom 2,12.50,";
const damaged = prefix + '"Reserve 6", PRIVATE-2 bed 3"';
const invalid = [
  prefix + 'Reserve 6" pot (north, PRIVATE-2),Double fan',
  damaged + ",Double fan",
  damaged,
  prefix + 'Reserve 6" for PRIVATE-2,Double fan\r\n',
  prefix + 'Hold "north,PRIVATE-2",Double fan\r\n',
  prefix + 'Hold "north,PRIVATE-2"\r\n',
  prefix + 'Reserve 6.5" fan, PRIVATE-2 bed 3",Double fan\r\n',
  prefix + 'Keep 6" fan for "north,PRIVATE-2",Double fan\r\n',
  prefix + 'Hold "north\nRuby,0,PRIVATE-2",Double fan',
  prefix + 'Hold 6"north,PRIVATE-2",Double fan',
  prefix + 'Hold north",Double fan',
  prefix + '"Hold"north,Double fan',
  prefix + ' "Hold north",Double fan',
  publicFirst + 'Rose,12.50,"Double fan,NOTE-A\r\nRuby,0,Single fan,NOTE-B',
  publicFirst + 'Rose,12.50,"Double fan,NOTE-A\r\nRuby,0,"Single fan,NOTE-B',
];
const valid =
  privateFirst +
  'Rose,12.50,"Reserve 6"" pot (north, PRIVATE-2)","Double fan,\r\n6"" bloom"\r\n' +
  'Ruby,0,"Reserve 6"", PRIVATE-2 bed 3",Single fan\r\n' +
  "Gold,,Reserve 6″ for PRIVATE-3,Yellow";
const expected = [
  {
    price: 12.5,
    description: 'Double fan,\r\n6" bloom',
    privateNote: 'Reserve 6" pot (north, PRIVATE-2)',
  },
  {
    price: 0,
    description: "Single fan",
    privateNote: 'Reserve 6", PRIVATE-2 bed 3',
  },
  {
    price: null,
    description: "Yellow",
    privateNote: "Reserve 6″ for PRIVATE-3",
  },
];

function csv(contents: string, name = "flowers.csv") {
  return Object.assign(new File([contents], name, { type: "text/csv" }), {
    text: async () => contents,
  });
}

function upload(file: File) {
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [file] },
  });
}

const request = vi.fn<typeof fetch>(async (url, init) => {
  if (url === "/api/catalog-importer/submission-sample") return new Response();
  if (url !== "/api/v1/cultivars/match") throw new Error("Unexpected request");
  if (typeof init?.body !== "string") throw new Error("Missing match request");
  const { names } = JSON.parse(init.body) as { names: string[] };
  return Response.json({
    results: names.map((inputName) => ({
      inputName,
      exactMatch: null,
      candidates: [],
    })),
  });
});

beforeEach(async () => {
  localStorage.clear();
  await clearCatalogImporterDraft();
  vi.stubGlobal("fetch", request.mockClear());
  vi.stubGlobal("matchMedia", () => new EventTarget());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const importer = (
  <CatalogImporterWorkbench
    viewerResolution={{ status: "ready", viewerState: "anonymous" }}
  />
);

it.each(invalid)(
  "rejects a broken CSV at the Importer upload screen (%#)",
  async (rows) => {
    render(importer);
    upload(csv(rows));
    expect(
      await screen.findByText(/quote.*original spreadsheet.*XLSX.*CSV/i),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Build catalog preview" }),
    ).toBeNull();
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(request).not.toHaveBeenCalled();
  },
);

it("keeps a saved Importer review when the next CSV is malformed", async () => {
  const view = render(importer);
  upload(csv(valid));
  fireEvent.click(
    await screen.findByRole("button", { name: "Build catalog preview" }),
  );
  await screen.findByRole("region", { name: "Spreadsheet processed" });
  await waitFor(async () =>
    expect((await readCatalogImporterDraft())?.matchedRows).toMatchObject(
      expected,
    ),
  );
  const saved = await readCatalogImporterDraft();
  expect(request.mock.calls.map(([url]) => url)).toEqual(
    expect.arrayContaining([
      "/api/v1/cultivars/match",
      "/api/catalog-importer/submission-sample",
    ]),
  );
  view.unmount();
  const { result } = renderHook(() => useCatalogImporterWorkbench(saved));
  request.mockClear();
  for (const rows of invalid) {
    await act(async () => {
      expect(await result.current.loadFile(csv(rows, "broken.csv"))).toBe(
        false,
      );
      await result.current.flushDraft();
    });
    expect(result.current.matchedRows).toEqual(saved?.matchedRows);
    expect(await readCatalogImporterDraft()).toEqual(saved);
    expect(request).not.toHaveBeenCalled();
  }
});

it("rejects broken Playground replacements without changing a saved review", async () => {
  render(<TempListClient />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Upload file" }), {
    button: 0,
    ctrlKey: false,
  });
  upload(csv(valid));
  fireEvent.click(await screen.findByRole("button", { name: "Check names" }));
  const keep = await screen.findAllByRole("button", { name: "Keep unlinked" });
  keep.forEach((button) => fireEvent.click(button));
  fireEvent.click(screen.getByRole("button", { name: "Show input" }));
  const saved = localStorage.getItem("daylily-catalog:temp-review");
  expect(new Set(request.mock.calls.map(([url]) => url))).toEqual(
    new Set(["/api/v1/cultivars/match"]),
  );
  expect(saved).toBeTruthy();
  request.mockClear();
  for (const [index, rows] of invalid.entries()) {
    const name = `broken-${index}.csv`;
    upload(csv(rows, name));
    expect(
      await screen.findByText(
        new RegExp(name + ".*quote.*original spreadsheet.*XLSX.*CSV", "i"),
      ),
    ).toBeVisible();
    expect(localStorage.getItem("daylily-catalog:temp-review")).toEqual(saved);
    expect(request).not.toHaveBeenCalled();
  }
  fireEvent.click(screen.getByRole("button", { name: "Add 3 flowers" }));
  await waitFor(() =>
    expect(getTempListSnapshot().listings).toMatchObject(expected),
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Cards" }), {
    button: 0,
    ctrlKey: false,
  });
  const cards = screen.getByRole("region", {
    name: "Playground catalog preview",
  });
  expect(cards).toHaveTextContent("Rose");
  expect(cards).toHaveTextContent("Ruby");
  expect(cards).not.toHaveTextContent(/PRIVATE-[23]/);
});

it("round-trips exporter quotes, line endings and commas in both text fields", async () => {
  const parts = ["", " ", "Gold", '6"', '"', '""', ",", "\n", "\r", "\r\n"];
  const rows = parts.flatMap((a) =>
    parts.flatMap((b) =>
      parts.map((c) => ["Rose", "", a + b + c, "note " + c + b + a]),
    ),
  );
  const file = csv(createSpreadsheetCsv(rows));
  expect((await parseCatalogImportFile(file)).sheets[0]?.rows).toEqual(rows);
});
