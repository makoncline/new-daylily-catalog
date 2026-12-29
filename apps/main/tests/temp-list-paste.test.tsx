import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TempListClient } from "@/app/(public)/playground/_components/temp-list-client";
import {
  createTempListing,
  TEMP_LIST_STORAGE_KEY,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  commitTempReview,
  getTempReviewSnapshot,
  updateTempReview,
} from "@/app/(public)/playground/_lib/temp-list-review-store";
import {
  pastedColumns,
  readPastedColumns,
} from "@/app/(public)/playground/_lib/temp-list-sheet-source";
import { selectTempSheet } from "@/app/(public)/playground/_lib/temp-list-spreadsheet";
import { resetQueryClient } from "@/trpc/query-client";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/playground",
  useRouter: () => ({ push: vi.fn() }),
}));

const requests: unknown[] = [];
const matchNames: typeof fetch = async (url, init) => {
  if (url === "/api/catalog-importer/viewer-state") {
    return Response.json({ viewerState: "anonymous" });
  }
  if (url !== "/api/v1/cultivars/match" || typeof init?.body !== "string")
    throw new Error("Expected a cultivar lookup.");
  const body = JSON.parse(init.body) as { names: string[] };
  requests.push(body);
  return Response.json({
    results: body.names.map((inputName) => ({
      inputName,
      exactMatch: null,
      candidates: [],
    })),
  });
};

beforeEach(async () => {
  localStorage.clear();
  await resetQueryClient();
  updateTempReview(() => ({
    input: "paste",
    names: "",
    sheet: null,
    review: [],
    issues: [],
  }));
  vi.stubGlobal("matchMedia", () => new EventTarget());
  requests.length = 0;
  vi.stubGlobal("fetch", matchNames);
});

afterEach(async () => {
  cleanup();
  await resetQueryClient();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole("button", { name });
const textarea = () => screen.getByLabelText("Cultivar names");

it("checks only flower names and keeps the prices from the message", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  const text = "Million Dollar Baby $12.50\n\nBed 12  $16";
  await user.click(textarea());
  await user.paste(text);
  expect(requests).toEqual([]);
  expect(textarea()).toHaveValue(text);
  await user.click(button("Check names and prices"));
  const choices = await screen.findAllByRole("button", {
    name: "Keep unlinked",
  });
  expect(requests).toMatchObject([
    { names: ["Million Dollar Baby", "Bed 12"] },
  ]);
  for (const choice of choices) await user.click(choice);
  await user.click(button("Add 2 flowers"));
  expect(
    JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY) ?? "[]"),
  ).toMatchObject([
    { name: "Million Dollar Baby", price: 12.5 },
    { name: "Bed 12", price: 16 },
  ]);
});

it("reviews a hidden selection and restores the search after the last deselection", async () => {
  const user = userEvent.setup();
  localStorage.setItem(
    TEMP_LIST_STORAGE_KEY,
    JSON.stringify(["Ruby Spider", "Happy Returns"].map(createTempListing)),
  );
  render(<TempListClient />);
  const ruby = () =>
    screen.getByRole("checkbox", { name: "Select Ruby Spider" });
  await user.click(ruby());
  await user.click(button("Search and filters"));
  const search = screen.getByPlaceholderText("Search listings...");
  await user.type(search, "Happy");
  expect(screen.getByText("Hidden by your filters: 1 selected.")).toBeVisible();
  await user.click(button("View selected"));
  expect(ruby()).toBeChecked();
  await user.click(button("Back to results"));
  expect(search).toHaveValue("Happy");
  expect(screen.getByText("Hidden by your filters: 1 selected.")).toBeVisible();
  await user.click(button("View selected"));
  await user.click(ruby());
  expect(button("Search and filters")).toBeVisible();
  expect(
    screen.getByRole("checkbox", { name: "Select Happy Returns" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
});

it("selects matches across pages and leaves the selected view on clear", async () => {
  const user = userEvent.setup();
  const listings = Array.from({ length: 26 }, (_, index) =>
    createTempListing(`Yellow ${index + 1}`),
  );
  localStorage.setItem(
    TEMP_LIST_STORAGE_KEY,
    JSON.stringify([...listings, createTempListing("Ruby Spider")]),
  );
  render(<TempListClient />);
  await user.click(button("Search and filters"));
  const search = screen.getByPlaceholderText("Search listings...");
  fireEvent.change(search, { target: { value: "Yellow" } });
  await user.click(screen.getByRole("checkbox", { name: "Select page" }));
  await user.click(button("25 selected"));
  await user.click(
    screen.getByRole("menuitem", { name: "Select all 26 matching listings" }),
  );
  expect(button("26 selected")).toBeVisible();
  await user.click(button("View selected"));
  await user.click(button("Clear selection"));
  expect(search).toBeVisible();
  expect(search).toHaveValue("Yellow");
  expect(
    screen.getByRole("checkbox", { name: "Select page" }),
  ).not.toBeChecked();
});

it("keeps missing and zero prices distinct in one pasted message", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste("Happy Returns $12.50\nRuby Spider\nBela Lugosi $0");
  await user.click(button("Check names and prices"));
  const choices = await screen.findAllByRole("button", {
    name: "Keep unlinked",
  });
  expect(requests).toMatchObject([
    { names: ["Happy Returns", "Ruby Spider", "Bela Lugosi"] },
  ]);
  for (const choice of choices) await user.click(choice);
  await user.click(button("Add 3 flowers"));
  expect(
    JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY) ?? "[]"),
  ).toMatchObject([
    { name: "Happy Returns", price: 12.5 },
    { name: "Ruby Spider", price: null },
    { name: "Bela Lugosi", price: 0 },
  ]);
  await user.click(button("Buyer view"));
  expect(button("Add Bela Lugosi to cart")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Add Ruby Spider to cart" }),
  ).toBeNull();
});

it.each([
  {
    text: "Happy Returns $12 (DF)\nRuby Spider $16 double fan",
    offers: [
      { name: "Happy Returns", price: 12, description: "(DF)" },
      { name: "Ruby Spider", price: 16, description: "double fan" },
    ],
  },
  {
    text: "Happy Returns $0 Single fan\nRuby Spider $12.50\nCafé, Rose",
    offers: [
      { name: "Happy Returns", price: 0, description: "Single fan" },
      { name: "Ruby Spider", price: 12.5, description: "" },
      { name: "Café, Rose", price: null, description: "" },
    ],
  },
])(
  "keeps fan sizes with prices and checks only the names (%#)",
  async ({ text, offers }) => {
    const user = userEvent.setup();
    render(<TempListClient />);
    await user.click(textarea());
    await user.paste(text);
    expect(screen.getByText(/fan sizes.*descriptions/i)).toBeVisible();
    expect(requests).toEqual([]);
    await user.click(button("Check names and prices"));
    const choices = await screen.findAllByRole("button", {
      name: "Keep unlinked",
    });
    expect(requests).toMatchObject([{ names: offers.map(({ name }) => name) }]);
    for (const choice of choices) await user.click(choice);
    await user.click(
      button(
        `Add ${offers.length} ${offers.length === 1 ? "flower" : "flowers"}`,
      ),
    );
    expect(
      JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY) ?? "[]"),
    ).toMatchObject(offers);
  },
);

it.each([
  { names: ["My Last $10"] },
  { names: ["Bed 12", "My Last $10", "$10 Smile"] },
  { names: ["My Last $10 (DF)"] },
])("lets the grower keep a dollar amount in a name (%#)", async ({ names }) => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste(names.join("\n"));
  expect(button("Check names and prices")).toBeEnabled();
  await user.click(button("Use full names"));
  await screen.findAllByRole("button", { name: "Keep unlinked" });
  expect(requests).toMatchObject([{ names }]);
});

it("asks before checking a name with a dollar amount inside it", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste("A $10 Smile");
  expect(button("Check names and prices")).toBeDisabled();
  expect(requests).toEqual([]);
  await user.click(button("Use full names"));
  await screen.findByRole("button", { name: "Keep unlinked" });
  expect(requests).toMatchObject([{ names: ["A $10 Smile"] }]);
});

it.each([
  "Happy Returns $12,50\nRuby Spider $16,00",
  "Happy Returns $12,50\nRuby Spider\nBela Lugosi $0",
  "Ruby Spider\nHappy Returns $12..50",
  "Ruby Spider\nHappy Returns $-12",
  "Happy Returns $12.50\nRuby Spider $-16 double fan",
  "Happy Returns $12,50 (DF)",
  "Happy Returns $.50 (DF)\nRuby Spider $16",
  "Happy Returns $8 single fan or $12 double fan",
  "Happy Returns $8-$12",
  "Happy Returns $12 (hold for pickup)\nRuby Spider $16",
])(
  "flags a damaged message price before looking up names (%#)",
  async (text) => {
    const user = userEvent.setup();
    render(<TempListClient />);
    await user.click(textarea());
    await user.paste(text);
    expect(
      screen.queryByRole("button", { name: "Use these columns" }),
    ).toBeNull();
    expect(screen.getByText(/check the dollar amounts/i)).toBeVisible();
    expect(button("Check names and prices")).toBeDisabled();
    expect(textarea()).toHaveValue(text);
    expect(requests).toEqual([]);
  },
);

it.each([",", "\t"])(
  "keeps the first flower and confirms an unlabelled price in %j cells",
  async (delimiter) => {
    const user = userEvent.setup();
    render(<TempListClient />);
    await user.click(textarea());
    const text = [
      ["Happy Returns", "$12.50"],
      ["Ruby Spider", "16"],
    ]
      .map((row) => row.join(delimiter))
      .join("\n");
    await user.paste(text);
    await user.click(button("Use these columns"));
    expect(getTempReviewSnapshot().draft.sheet?.header).toBeNull();
    expect(button("Check names")).toBeDisabled();
    expect(requests).toEqual([]);
    await user.click(screen.getByRole("radio", { name: /Column 2.*12\.50/ }));
    await user.click(button("Check names"));
    const choices = await screen.findAllByRole("button", {
      name: "Keep unlinked",
    });
    expect(requests).toEqual([
      expect.objectContaining({ names: ["Happy Returns", "Ruby Spider"] }),
    ]);
    for (const choice of choices) await user.click(choice);
    await user.click(button("Add 2 flowers"));
    expect(
      JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY) ?? "[]"),
    ).toMatchObject([
      { name: "Happy Returns", price: 12.5 },
      { name: "Ruby Spider", price: 16 },
    ]);
  },
);
it.each(["", "NFS", "Sold"])(
  "keeps the unpriced first row (%s) before a pasted price",
  (first) => {
    const text = "Happy Returns," + first + "\nRuby Spider,16";
    expect(pastedColumns(text)).toBe(",");
    const sheet = readPastedColumns(text, ",");
    expect(sheet.header).toBeNull();
    expect(sheet.mapping.title).toBe(0);
    expect(sheet.mapping.price).toBeNull();
  },
);

it("uses an explicit sold-out status without reading private notes or guessing from zero prices", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste(
    [
      "Name\tPrice\tStatus\tPrivate note",
      "Happy Returns\t12\t  SOLD   OUT  \tWest bed",
      "Ruby Spider\t0\tLimited\tSold out",
      "Bela Lugosi\t18\tAvailable\tHold for pickup",
    ].join("\n"),
  );
  await user.click(button("Use these columns"));
  expect(
    screen.getByRole("checkbox", { name: "Skip 1 sold-out row" }),
  ).toBeChecked();
  expect(screen.getByText("Row 2 won’t be added or downloaded.")).toBeVisible();
  expect(screen.getByLabelText("Spreadsheet summary")).toHaveTextContent(
    "2 rows ready",
  );
  await user.click(button("Check names"));
  await screen.findAllByRole("button", { name: "Keep unlinked" });
  expect(requests).toMatchObject([{ names: ["Ruby Spider", "Bela Lugosi"] }]);
});

it("lets the grower include an entire sold-out sheet and keeps that choice when reopening it", async () => {
  const user = userEvent.setup();
  const view = render(<TempListClient />);
  await user.click(textarea());
  await user.paste(
    "Name,Price,Availability\nHappy Returns,12,Sold out\nRuby Spider,16,Sold out",
  );
  await user.click(button("Use these columns"));
  const skip = () =>
    screen.getByRole("checkbox", { name: "Skip 2 sold-out rows" });
  expect(skip()).toBeChecked();
  expect(button("Check names")).toBeDisabled();
  expect(screen.getByLabelText("Spreadsheet summary")).toHaveTextContent(
    "All rows are marked sold out",
  );
  expect(requests).toEqual([]);
  await user.click(skip());
  expect(skip()).not.toBeChecked();
  expect(screen.getByText(/Buyers can request these flowers/)).toBeVisible();
  view.unmount();
  render(<TempListClient />);
  expect(skip()).not.toBeChecked();
  await user.click(button("Check names"));
  await screen.findAllByRole("button", { name: "Keep unlinked" });
  expect(requests).toMatchObject([{ names: ["Happy Returns", "Ruby Spider"] }]);
});

it("leaves ambiguous stock columns and other uses of sold out alone", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste(
    "Name,Price,Availability,Status\nSold Out,12,Available,Sold out\nRuby Spider,0,Sold out,Limited",
  );
  await user.click(button("Use these columns"));
  expect(screen.queryByRole("checkbox", { name: /sold-out/ })).toBeNull();
  await user.click(button("Check names"));
  await screen.findAllByRole("button", { name: "Keep unlinked" });
  expect(requests).toMatchObject([{ names: ["Sold Out", "Ruby Spider"] }]);
});

it("never treats the whole pasted price and note as one flower name", () => {
  const text = "Happy Returns,$12.50,Bed 7\nRuby Spider,$16,Bed 8";
  expect(pastedColumns(text)).toBe(",");
  const draft = readPastedColumns(text, ",");
  expect(draft.header).toBeNull();
  expect(draft.mapping.title).toBeNull();
  expect(draft.mapping.price).toBeNull();
  expect(pastedColumns('"Café, Rose"\nSoleil')).toBeNull();
});

it("checks only the names in pasted CSV and keeps private notes and quoted cells local", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste(
    [
      '"Name","Price","Description","Private note","Lot","Lot"',
      '"Café, Rose",12.50,"Double fan, 6"" bloom","Keep\ttwo",A,B',
      'Soleil d’été,0,"Early\nOrange",Bed 7,C,D',
    ].join("\n"),
  );
  await user.click(button("Use these columns"));
  expect(screen.getByLabelText("Spreadsheet summary")).toHaveTextContent(
    "2 rows ready",
  );
  expect(requests).toEqual([]);
  await user.click(button("Check names"));
  const choices = await screen.findAllByRole("button", {
    name: "Keep unlinked",
  });
  expect(requests).toEqual([
    {
      names: ["Café, Rose", "Soleil d’été"],
      includeCandidates: true,
      cultivarReferenceIds: [null, null],
    },
  ]);
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
  for (const choice of choices) await user.click(choice);
  await user.click(button("Add 2 flowers"));
  expect(
    JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY) ?? "[]"),
  ).toMatchObject([
    {
      name: "Café, Rose",
      price: 12.5,
      description: 'Double fan, 6" bloom',
      privateNote: "Keep\ttwo",
      extraFields: [
        { label: "Lot (column 5)", value: "A" },
        { label: "Lot (column 6)", value: "B" },
      ],
    },
    {
      name: "Soleil d’été",
      price: 0,
      description: "Early\nOrange",
      privateNote: "Bed 7",
    },
  ]);
  await user.click(button("Buyer view"));
  const preview = screen.getByRole("region", { name: "Buyer preview" });
  expect(preview).toHaveTextContent("$12.50");
  expect(preview).not.toHaveTextContent(/Bed 7|Keep two/);
});

it("keeps punctuation in names and protects the unfinished review from replacement", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  const names = [
    '"Café, Rose"',
    "Coeur, mon amour",
    "Soleil d’été",
    "Million Dollar Baby",
    "Bed 12",
    "$10 Smile",
  ];
  await user.click(textarea());
  await user.paste(names.join("\n"));
  await user.click(button("Check names"));
  await screen.findAllByRole("button", { name: "Keep unlinked" });
  expect(requests).toMatchObject([{ names }]);
  await user.click(button("Show input"));
  const original = getTempReviewSnapshot().draft;
  fireEvent.change(textarea(), {
    target: { value: "Name\tPrice\nOther flower\t18" },
  });
  expect(screen.getByText(/Finish or clear the current review/)).toBeVisible();
  expect(getTempReviewSnapshot().draft).toEqual(original);
  expect(textarea()).toHaveValue(names.join("\n"));
});

it.each([
  [
    'Name\tPrice\tPrivate note\tDescription\nRose\t12\tHold "north\tPrivate"',
    /quotes/,
  ],
  [
    'Name,Price,Description,Private note\nRose,12,"Red,Private',
    /unclosed quote/,
  ],
  ["Name,Price,Private note\nRose,12", /same columns/],
  ["Other name\nName,Price,Private note\nRose,12,Bed 7", /same columns/],
  ["Name\tPrice\nRose\t12\tBed 7", /same columns/],
  ["Happy Returns $12.50\nRuby Spider,$16", /same columns/],
  ["Happy Returns $12.50\nRuby Spider\t$16", /same columns/],
] as const)(
  "leaves damaged columns open for correction (%#)",
  async (text, problem) => {
    const user = userEvent.setup();
    render(<TempListClient />);
    await user.click(textarea());
    await user.paste(text);
    await user.click(button("Use these columns"));
    expect(screen.getByText(problem)).toBeVisible();
    expect(textarea()).toHaveValue(text);
    expect(getTempReviewSnapshot().draft.sheet).toBeNull();
    expect(requests).toEqual([]);
  },
);

it("retains an open upload until it is explicitly removed", async () => {
  const user = userEvent.setup();
  const sheet = selectTempSheet(
    {
      fileName: "spring.csv",
      source: "upload",
      sheets: [
        {
          name: "Spring",
          rows: [
            ["Name", "Price"],
            ["Rose", "12"],
          ],
        },
      ],
    },
    0,
  );
  updateTempReview((current) => ({ ...current, sheet }));
  render(<TempListClient />);
  await user.click(textarea());
  const text = "Name\tPrice\nOther flower\t18";
  await user.paste(text);
  expect(button("Use these columns")).toBeDisabled();
  expect(getTempReviewSnapshot().draft.sheet).toEqual(sheet);
  await user.click(screen.getByRole("tab", { name: "Upload file" }));
  await user.click(button("Remove file"));
  await user.click(screen.getByRole("tab", { name: "Paste names" }));
  expect(textarea()).toHaveValue(text);
  expect(button("Use these columns")).toBeEnabled();
});

it.each([
  { choice: "Sale price", expected: 2 },
  { choice: "No prices", expected: null },
])("uses $choice when pasted prices compete", async ({ choice, expected }) => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste(
    "Name,Price,Sale price,Private note\nHappy Returns,17.50,12.50,Bed 7",
  );
  await user.click(button("Use these columns"));
  expect(button("Check names")).toBeDisabled();
  expect(requests).toEqual([]);
  await user.click(
    screen.getByRole("radio", { name: new RegExp("^" + choice) }),
  );
  expect(getTempReviewSnapshot().draft.sheet?.mapping.price).toBe(expected);
  await user.click(button("Check names"));
  await screen.findByRole("button", { name: "Keep unlinked" });
  expect(requests).toMatchObject([{ names: ["Happy Returns"] }]);
});

it.each(["Retail", "$"])(
  "confirms %s and keeps wholesale, cost and notes off buyer cards",
  async (heading) => {
    const user = userEvent.setup();
    render(<TempListClient />);
    await user.click(textarea());
    await user.paste(
      ["Name", heading, "Wholesale", "Cost", "Private note"].join("\t") +
        "\nHappy Returns\t12.50\t8.75\t4.25\tBed 7",
    );
    await user.click(button("Use these columns"));
    expect(button("Check names")).toBeDisabled();
    expect(
      screen.getByRole("radio", { name: /Wholesale.*8\.75/ }),
    ).not.toBeChecked();
    expect(screen.queryByRole("radio", { name: /Cost|Bed 7/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: /12\.50/ }));
    await user.click(button("Check names"));
    await user.click(
      await screen.findByRole("button", { name: "Keep unlinked" }),
    );
    expect(requests).toMatchObject([{ names: ["Happy Returns"] }]);
    await user.click(button("Add 1 flower"));
    await user.click(button("Buyer view"));
    const buyer = screen.getByRole("region", { name: "Buyer preview" });
    expect(buyer).toHaveTextContent("$12.50");
    expect(buyer).not.toHaveTextContent(/8\.75|4\.25|Bed 7/);
    expect(
      JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY) ?? "[]"),
    ).toMatchObject([
      {
        price: 12.5,
        privateNote: "Bed 7",
        extraFields: [
          { label: "Wholesale", value: "8.75" },
          { label: "Cost", value: "4.25" },
        ],
      },
    ]);
  },
);

it("lets a grower keep a pasted wholesale price off buyer cards", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(textarea());
  await user.paste("Name\tWholesale price\tCost\nHappy Returns\t8\t4");
  await user.click(button("Use these columns"));
  expect(button("Check names")).toBeDisabled();
  expect(
    screen.getByRole("radio", { name: /Wholesale price.*8/ }),
  ).not.toBeChecked();
  expect(screen.queryByRole("radio", { name: /Cost/ })).toBeNull();
  await user.click(screen.getByRole("radio", { name: "No prices" }));
  await user.click(button("Check names"));
  await user.click(
    await screen.findByRole("button", { name: "Keep unlinked" }),
  );
  await user.click(button("Add 1 flower"));
  await user.click(button("Buyer view"));
  const preview = screen.getByRole("region", { name: "Buyer preview" });
  expect(
    within(preview).getByRole("button", { name: "View Happy Returns" }),
  ).toBeVisible();
  expect(within(preview).queryByRole("button", { name: /to cart/ })).toBeNull();
  expect(preview).not.toHaveTextContent(
    /Wholesale|Cost|\$8|\$4|Publish with Pro/,
  );
  await user.click(
    within(preview).getByRole("button", { name: "Get my catalog link" }),
  );
  const offer = await screen.findByRole("dialog", {
    name: "Share your catalog",
  });
  expect(
    within(offer).getByRole("button", { name: "Publish with Pro" }),
  ).toBeEnabled();
});

it("requires a name choice for ambiguous text and limits the mapping size", () => {
  expect(pastedColumns("Happy Returns, Gold\nRuby Spider")).toBeNull();
  expect(pastedColumns("Flower,Private note\nRose,Bed 7")).toBe(",");
  expect(
    readPastedColumns("Flower,Private note\nRose,Bed 7", ",").mapping,
  ).toMatchObject({
    title: null,
    privateNote: 1,
  });
  expect(pastedColumns("Name,Sale price\nRose,12")).toBe(",");
  const sheet = readPastedColumns("Rose\tBed 1\t12\nLily\tBed 2\t14", "\t");
  expect(sheet.mapping.title).toBeNull();
  expect(() => readPastedColumns("Rose" + "\t".repeat(256), "\t")).toThrow(
    /256 columns/,
  );
  const full = "Name\tPrice\n" + "Rose\t12\n".repeat(5000);
  expect(readPastedColumns(full, "\t").header).toBe(0);
  expect(() => readPastedColumns(full + "Lily\t15", "\t")).toThrow(/5,000/);
});

it("retains the source on a failed save and keeps a new paste in another tab on success", () => {
  const names = "Name\tPrice\nRose\t12";
  const sheet = readPastedColumns(names, "\t");
  updateTempReview((current) => ({
    ...current,
    names,
    sheet,
    input: "spreadsheet",
  }));
  const original = getTempReviewSnapshot().draft;
  commitTempReview(null, () => false);
  expect(getTempReviewSnapshot().draft).toEqual(original);
  const newer = {
    ...original,
    input: "paste",
    names: "A second rose",
    sheet: null,
  };
  commitTempReview(null, () => {
    localStorage.setItem("daylily-catalog:temp-review", JSON.stringify(newer));
    return true;
  });
  expect(getTempReviewSnapshot().draft).toEqual(newer);
});
