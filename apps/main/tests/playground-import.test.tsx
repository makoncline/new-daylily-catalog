import "fake-indexeddb/auto";
import { expectPrivateSelectors } from "./preview-sentry";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { TempListClient } from "@/app/(public)/playground/_components/temp-list-client";
import { useCheckoutCanceledAnalytics } from "@/hooks/use-checkout-canceled-analytics";
import {
  PlaygroundImport as ListingActions,
  usePlaygroundViewer,
} from "@/app/(public)/playground/_components/playground-import";
import { del, get, set } from "idb-keyval";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canOpenPlaygroundCheckout,
  createPlaygroundImportDraft,
  loadPlaygroundReview,
  PLAYGROUND_VIEWER_TIMEOUT_MS,
  preparePlaygroundHandoff,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  TEMP_LIST_STORAGE_KEY,
  toTempPreviewRow,
  type TempListing,
} from "@/app/(public)/playground/_lib/temp-list";
import {
  readImportCheckout,
  rememberImportCheckout,
  updateImportCheckout,
  importCheckoutResumePath,
} from "@/lib/catalog-import-checkout-attempt";
import {
  getTempListSnapshot,
  writeTempList,
} from "@/app/(public)/playground/_lib/temp-list-store";
import {
  CATALOG_IMPORT_DRAFT_STORAGE_KEY,
  CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY,
} from "@/config/catalog-importer";
import {
  getCatalogImportRowDisposition,
  type CultivarMatchCandidate,
} from "@/lib/catalog-importer";
import {
  replaceCatalogImporterDraft,
  readPlaygroundReview,
  readCatalogImporterDraft,
} from "@/lib/catalog-importer-draft";
import {
  currentPlaygroundPublication,
  startPlaygroundPublication,
} from "@/app/(public)/playground/_lib/playground-publication";
import { resetQueryClient } from "@/trpc/query-client";

function PlaygroundImport(
  props: Omit<React.ComponentProps<typeof ListingActions>, "viewer">,
) {
  const viewer = usePlaygroundViewer(getTempListSnapshot().listings);
  return <ListingActions {...props} viewer={viewer} />;
}

const push = vi.fn();
const capture = vi.hoisted(() => vi.fn());
const trackPlaygroundStage = vi.hoisted(() => vi.fn());
const trackPlaygroundReady = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  usePathname: () => "/playground",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push }),
}));
vi.mock("@/lib/analytics/posthog", () => ({ capturePosthogEvent: capture }));
vi.mock("@/app/catalog-importer/preview/events", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/catalog-importer/preview/events")
  >()),
  trackPlaygroundStage,
  trackPlaygroundReady,
}));

const happyReturnsMatch: CultivarMatchCandidate = {
  bloomSizeIn: 3.15,
  bloomSeason: "E",
  color: "Light canary yellow self",
  confidence: 100,
  cultivarReferenceId: "cr-happy-returns",
  displayName: "Happy Returns",
  form: "Single",
  hybridizer: "Apps",
  imageAsset: null,
  imageUrl: null,
  listingCount: 12,
  normalizedName: "happy returns",
  ploidy: "Dip",
  rebloom: true,
  scapeHeightIn: 18,
  year: 1986,
};

const linkedListing: TempListing = {
  id: "listing-uuid-1",
  name: "Happy Returns (Divided 2026)",
  price: 15.5,
  description: "Bright yellow rebloomer\nDivided this spring",
  privateNote: "North bed\nRow 2",
  lists: ["Spring Sale"],
  cultivarReferenceId: "cr-happy-returns",
  extraFields: [{ label: "Bed", value: "B2" }],
};

const unmatchedListing: TempListing = {
  id: "listing-uuid-2",
  name: "Seedling - 2",
  price: 0,
  description: "",
  privateNote: "Keep for club sale",
  lists: ["  spring sale  "],
  cultivarReferenceId: null,
};

function matchFor(listing: TempListing) {
  return listing.cultivarReferenceId === happyReturnsMatch.cultivarReferenceId
    ? happyReturnsMatch
    : null;
}

function select(...listings: TempListing[]) {
  return selectPlaygroundListingsForImport(
    listings.map((listing) => toTempPreviewRow(listing, matchFor(listing))),
  );
}

afterEach(async () => {
  cleanup();
  await resetQueryClient();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  await del(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  history.replaceState(null, "", "/");
});

describe("Playground import draft preparation", () => {
  it("keeps Playground rows and notes out of upload sampling", () => {
    const draft = createPlaygroundImportDraft(
      select(linkedListing, unmatchedListing),
    );
    expect(draft.projectId).toMatch(/^playground-/);
    expect(draft.parsedSpreadsheet).toBeNull();
    expect(draft.source).toBe("playground");
    expect(draft.importListTitle).toBe("Spring Sale");
    expect(draft.matchedRows).toHaveLength(2);

    expect(draft.matchedRows?.[0]).toMatchObject({
      title: linkedListing.name,
      privateNote: linkedListing.privateNote,
      price: 15.5,
      match: happyReturnsMatch,
    });
  });

  it("omits importListTitle when rows have partial or multiple lists", () => {
    expect(
      select(linkedListing, { ...unmatchedListing, lists: [] }).sharedListTitle,
    ).toBeUndefined();
    expect(
      select(linkedListing, { ...unmatchedListing, lists: ["Fall Sale"] })
        .sharedListTitle,
    ).toBeUndefined();
  });

  it("excludes invalid rows, duplicate row IDs, and unverified cultivar links while flagging duplicate identities for review", () => {
    const invalidRows: TempListing[] = [
      { ...unmatchedListing, id: "blank-name", name: "   " },
      { ...unmatchedListing, id: "neg-price", price: -5 },
      {
        ...unmatchedListing,
        id: "missing-link",
        cultivarReferenceId: "cr-missing",
      },
      { ...unmatchedListing, id: "   ", name: "No ID" },
      { ...unmatchedListing, id: "x".repeat(280), name: "Too Long ID" },
      { ...unmatchedListing, id: linkedListing.id, name: "Duplicate Row ID" },
    ];
    const duplicateIdentity: TempListing = {
      ...linkedListing,
      id: "listing-uuid-dup",
      price: 20,
    };

    const selection = select(linkedListing, duplicateIdentity, ...invalidRows);
    expect(selection.valid.map((row) => row.listing.id)).toEqual([
      "listing-uuid-1",
      "listing-uuid-dup",
    ]);
    expect(selection.skipped).toBe(invalidRows.length);
    expect(selection.duplicates).toBe(1);
    const draft = createPlaygroundImportDraft(selection);
    expect(draft.matchedRows).toHaveLength(2);
    expect(getCatalogImportRowDisposition(draft.matchedRows![0]!)).toBe(
      "ready",
    );
    expect(getCatalogImportRowDisposition(draft.matchedRows![1]!)).toBe(
      "issue",
    );
    expect(draft.matchedRows![1]!.duplicateOfSourceRow).toBe(1);
  });
});

function asMember(id = "grower") {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      viewerState: "pro",
      account: { id, clerkUserId: "clerk-" + id },
    }),
  );
}

describe("Playground handoff safety", () => {
  it("keeps later additions out of an explicit selection of every listing", async () => {
    asMember();
    writeTempList([unmatchedListing]);
    const sale = selectPlaygroundListingsForImport(
      select(unmatchedListing).rows,
      new Set([unmatchedListing.id]),
    );
    const { draft } = await preparePlaygroundHandoff(sale, "review");
    const extra = { ...unmatchedListing, id: "other", name: "Later addition" };
    writeTempList([unmatchedListing, extra]);
    const id = startPlaygroundPublication();
    expect(id).toBe(draft.projectId);
    const resumed = await loadPlaygroundReview(id);
    expect(resumed?.draft.matchedRows?.map((row) => row.id)).toEqual([
      unmatchedListing.id,
    ]);
    await preparePlaygroundHandoff(select(unmatchedListing, extra), "review");
    expect((await loadPlaygroundReview(id))?.draft.matchedRows).toHaveLength(2);
  });

  it("keeps the selected sale across retry and stops a stale tab from using a different selection", async () => {
    asMember();
    const other = { ...unmatchedListing, id: "other", name: "Keep this plant" };
    const all = select(unmatchedListing, other);
    writeTempList([unmatchedListing, other]);
    const selected = selectPlaygroundListingsForImport(
      all.rows,
      new Set([unmatchedListing.id]),
    );
    const { draft } = await preparePlaygroundHandoff(selected, "review");
    const id = draft.projectId!;
    const tab = { ...sessionStorage };
    const first = await loadPlaygroundReview(id);
    expect(first?.draft.matchedRows?.map((row) => row.id)).toEqual([
      unmatchedListing.id,
    ]);
    expect(startPlaygroundPublication()).toBe(id);
    expect((await loadPlaygroundReview(id))?.draft.matchedRows).toHaveLength(1);
    sessionStorage.clear();
    const allAgain = await preparePlaygroundHandoff(all, "review");
    expect(allAgain.draft.projectId).toBe(id);
    expect(first?.isCurrent()).toBe(false);
    expect((await loadPlaygroundReview(id))?.draft.matchedRows).toHaveLength(2);
    Object.assign(sessionStorage, tab);
    expect(await loadPlaygroundReview(id)).toBeNull();
    expect(await canOpenPlaygroundCheckout(id, "clerk-grower")).toBe(false);
    await preparePlaygroundHandoff(selected, "review");
    const restarted = startPlaygroundPublication({ fresh: true });
    expect(restarted).not.toBe(id);
    expect(
      (await loadPlaygroundReview(restarted))?.draft.matchedRows,
    ).toHaveLength(1);
    writeTempList([other]);
    expect(() => startPlaygroundPublication()).toThrow(/selection/i);
  });

  it("keeps a seller's title on retry but switches lists for a different sale", async () => {
    asMember();
    const autumn = {
      ...unmatchedListing,
      id: "autumn",
      name: "Autumn plant",
      lists: ["Autumn"],
    };
    writeTempList([unmatchedListing, autumn]);
    async function review(id: string) {
      const project = startPlaygroundPublication({ selectedIds: [id] });
      return (await loadPlaygroundReview(project))!;
    }
    const spring = await review(unmatchedListing.id);
    const saved = spring.forStorage({
      ...spring.draft,
      importListTitle: "April sale",
      importUncheckedRowIds: [unmatchedListing.id],
    });
    expect(await replaceCatalogImporterDraft(saved, null)).toBe("saved");
    expect((await review(unmatchedListing.id)).draft.importListTitle).toBe(
      "April sale",
    );
    const next = await review(autumn.id);
    expect(next.draft.importListTitle).toBe("Autumn");
    expect(next.draft.importUncheckedRowIds).toEqual([unmatchedListing.id]);
    expect(next.needsNewReview).toBe(false);
    const pending = next.forStorage({
      ...next.draft,
      importPendingRows: [{ rowId: autumn.id }],
    });
    expect(await replaceCatalogImporterDraft(pending, next.saved)).toBe(
      "saved",
    );
    expect((await review(autumn.id)).needsNewReview).toBe(false);
    // The server could have saved the list before this tab received the response.
    expect((await review(unmatchedListing.id)).needsNewReview).toBe(true);
    const published = next.forStorage({ ...next.draft, importListId: "fall" });
    expect(await replaceCatalogImporterDraft(published, pending)).toBe("saved");
    const project = startPlaygroundPublication({ selectedIds: null });
    const all = await loadPlaygroundReview(project);
    expect(all?.needsNewReview).toBe(true);
    expect(all?.draft.importListTitle).toBeUndefined();
  });

  it("keeps an earlier review decision on a plant left out of this sale", async () => {
    asMember();
    const other = {
      ...unmatchedListing,
      id: "other",
      name: "Autumn plant",
      price: 20,
    };
    const all = select(unmatchedListing, other);
    writeTempList([unmatchedListing, other]);
    const { draft } = await preparePlaygroundHandoff(all, "review");
    const id = draft.projectId!;
    const previous = {
      ...draft,
      importOwnerId: "grower",
      importPendingRows: [{ rowId: other.id }],
    };
    expect(await replaceCatalogImporterDraft(previous, null)).toBe("saved");
    const selected = selectPlaygroundListingsForImport(
      all.rows,
      new Set([unmatchedListing.id]),
    );
    await preparePlaygroundHandoff(selected, "review");
    const narrow = (await loadPlaygroundReview(id))!;
    expect(narrow.draft.matchedRows).toHaveLength(1);
    const updated = narrow.forStorage({
      ...narrow.draft,
      importListTitle: "My sale",
      importPendingRows: [],
    });
    expect(await replaceCatalogImporterDraft(updated, narrow.saved)).toBe(
      "saved",
    );
    const changed = { ...other, price: 25 };
    writeTempList([unmatchedListing, changed]);
    await preparePlaygroundHandoff(select(unmatchedListing, changed), "review");
    const restored = await loadPlaygroundReview(id);
    expect(restored?.draft).toMatchObject({
      importOwnerId: "grower",
      importListTitle: "My sale",
      importPendingRows: [{ rowId: other.id }],
      importReviewRowIds: [other.id],
    });
  });

  it("keeps an unrelated import untouched through checkout, review, edits, and reset", async () => {
    const other = { projectId: "my-sheet", raw: "unreadable" };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, other);
    localStorage.setItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY, "legacy");
    writeTempList([unmatchedListing]);
    asMember();
    const { draft } = await preparePlaygroundHandoff(
      select(unmatchedListing),
      "continue",
    );
    const id = draft.projectId!;
    expect(currentPlaygroundPublication()).toBe(id);
    expect(await readPlaygroundReview(id)).toBeNull();
    const review = await loadPlaygroundReview(id);
    expect(review?.draft.matchedRows?.[0]?.privateNote).toBe(
      unmatchedListing.privateNote,
    );
    expect(await readPlaygroundReview(id)).toBeNull();
    const chosen = {
      ...draft,
      importOwnerId: "grower",
      importListId: "list",
      importUncheckedRowIds: [unmatchedListing.id],
    };
    expect(await replaceCatalogImporterDraft(chosen, null)).toBe("saved");
    expect(await replaceCatalogImporterDraft(draft, null)).toBe("changed");
    expect(await canOpenPlaygroundCheckout(id, "clerk-grower")).toBe(true);
    asMember("other");
    expect(await canOpenPlaygroundCheckout(id, "clerk-other")).toBe(false);
    asMember();
    const renamed = { ...unmatchedListing, name: "New name", price: 15 };
    writeTempList([
      { ...unmatchedListing, id: "new", name: "Seedling 3" },
      renamed,
    ]);
    expect(review?.isCurrent()).toBe(false);
    expect(await loadPlaygroundReview(id)).toBeNull();
    expect(startPlaygroundPublication()).toBe(id);
    const next = await loadPlaygroundReview(id);
    expect(next?.draft).toMatchObject({
      importOwnerId: "grower",
      importListId: "list",
      importReviewRowIds: [renamed.id],
      importUncheckedRowIds: [renamed.id],
      matchedRows: [
        { id: "new" },
        { id: renamed.id, title: "New name", price: 15 },
      ],
    });
    writeTempList([]);
    expect(currentPlaygroundPublication()).toBeUndefined();
    expect(await loadPlaygroundReview(id)).toBeNull();
    writeTempList([{ ...renamed, id: "unrelated" }]);
    expect(startPlaygroundPublication()).not.toBe(id);
    expect(await get(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toEqual(other);
    expect(localStorage.getItem(CATALOG_IMPORT_LEGACY_DRAFT_STORAGE_KEY)).toBe(
      "legacy",
    );
  });

  it("keeps each checkout with its own account while a payment is pending", () => {
    const id = "playground-first";
    rememberImportCheckout(id, "grower");
    rememberImportCheckout(id, "grower");
    rememberImportCheckout("spreadsheet", "someone-else");
    updateImportCheckout(id, "canceled");
    expect(importCheckoutResumePath(id, "someone-else")).toBe(
      "/dashboard/imports?import_id=" + id,
    );
    updateImportCheckout(id, "confirming");
    updateImportCheckout(id, "canceled");
    expect(readImportCheckout(id)).toMatchObject({
      clerkUserId: "grower",
      confirming: true,
    });
    expect(readImportCheckout("spreadsheet")?.clerkUserId).toBe("someone-else");
    expect(importCheckoutResumePath(id, "grower")).toContain(
      "/subscribe/success",
    );
  });

  it("keeps two approved fan sizes but requires a new decision about an edited price", async () => {
    const second = {
      ...unmatchedListing,
      id: "two",
      description: "Double fan",
      price: 20,
    };
    writeTempList([unmatchedListing, second]);
    const id = startPlaygroundPublication();
    const original = createPlaygroundImportDraft(
      select(unmatchedListing, second),
      id,
    );
    for (const row of original.matchedRows!) {
      row.duplicateAccepted = true;
      row.duplicateOfSourceRow = null;
    }
    expect(await replaceCatalogImporterDraft(original, null)).toBe("saved");
    writeTempList([unmatchedListing, { ...second, price: 25 }]);
    const review = await loadPlaygroundReview(id);
    expect(
      review?.draft.matchedRows?.map(getCatalogImportRowDisposition),
    ).toEqual(["ready", "ready"]);
    expect(review?.draft.importReviewRowIds).toEqual([second.id]);
    expect(review?.draft.matchedRows?.[1]?.price).toBe(25);
  });

  it("stops before saving if Playground changes while checking the account", async () => {
    writeTempList([linkedListing]);
    vi.stubGlobal("fetch", async () => {
      writeTempList([unmatchedListing]);
      return Response.json({ viewerState: "anonymous" });
    });
    await expect(
      preparePlaygroundHandoff(select(linkedListing), "continue"),
    ).rejects.toThrow(/Playground catalog changed/);
    expect(await readCatalogImporterDraft()).toBeNull();
  });
});

describe("Continuing from Playground", () => {
  const getLink = { name: "Get my catalog link" };
  const buyerView = { name: "Buyer view" };
  const manage = { name: "Manage" };
  const buyerPreview = { name: "Buyer preview" };
  const buyerRequest = { name: "Buyer request" };
  const searchListings = { name: "Search listings..." };
  const shareDialog = { name: "Share your catalog" };
  const publish = { name: "Publish with Pro" };
  const { MONTHLY_USD, ANNUAL_USD } = SUBSCRIPTION_CONFIG.OFFER;

  async function openShareDialog() {
    fireEvent.click(await screen.findByRole("button", getLink));
    return screen.findByRole("dialog", shareDialog);
  }

  async function publishWithPro() {
    const dialog = await openShareDialog();
    fireEvent.click(within(dialog).getByRole("button", publish));
  }

  function mockViewerResponses(
    ...responses: Array<() => Promise<Response> | Response>
  ) {
    let index = 0;
    const fetchMock = vi.fn(async () => {
      const next = responses[Math.min(index, responses.length - 1)]!;
      index++;
      return next();
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function renderPlayground(
    listings: TempListing[],
    viewerState: string | null = "anonymous",
  ) {
    if (typeof HTMLElement.prototype.scrollIntoView !== "function")
      HTMLElement.prototype.scrollIntoView = () => undefined;
    vi.stubGlobal("matchMedia", () => new EventTarget());
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/catalog-importer/preview/events")
          return new Response(null, { status: 204 });
        if (url === "/api/catalog-importer/viewer-state")
          return viewerState
            ? Response.json({ viewerState })
            : new Response(null, { status: 503 });
        if (url === "/api/v1/cultivars/match")
          return Response.json({
            results: listings
              .filter((row) => row.cultivarReferenceId)
              .map((row) => ({ exactMatch: matchFor(row), candidates: [] })),
          });
        throw new Error(`Unexpected request to ${url}`);
      }),
    );
    writeTempList(listings);
    render(<TempListClient />);
    return userEvent.setup();
  }

  async function showBuyerView(user: UserEvent) {
    const button = screen.getByRole("button", buyerView);
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    return screen.getByRole("region", buyerPreview);
  }

  async function openBuyerRequest(user: UserEvent, count: number) {
    await user.click(
      screen.getByRole("button", { name: `View request (${count})` }),
    );
    return screen.getByRole("dialog", buyerRequest);
  }

  it("uses checked rows over Manage filters for Print, Buyer view and sharing, and exits cleanly if another tab removes the last pick", async () => {
    const other = {
      ...unmatchedListing,
      id: "other",
      name: "Collection plant",
      price: 45,
    };
    const user = renderPlayground([unmatchedListing, other]);
    await screen.findByRole("button", getLink);
    await user.click(screen.getByRole("tab", { name: "Table" }));
    const pick = () =>
      screen.getByRole("checkbox", { name: "Select " + unmatchedListing.name });
    await user.click(pick());

    // Checking a row immediately scopes Print, Buyer view, and Get link without View selected.
    expect(screen.getByRole("button", { name: "Print 1 card" })).toBeEnabled();
    expect(screen.queryByText("Includes private notes.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Catalog options" }));
    expect(
      screen.getByRole("menuitem", { name: "Download all 2 listings" }),
    ).toHaveAccessibleDescription("Includes private notes.");
    await user.keyboard("{Escape}");
    const getScopedLink = screen.getByRole("button", {
      name: "Get my catalog link for 1 listing",
    });
    expect(getScopedLink).toBeEnabled();
    expect(getScopedLink).not.toHaveTextContent("(1)");

    // Checked items take precedence over a Manage filter.
    await user.click(
      screen.getByRole("button", { name: "Search and filters" }),
    );
    const manageSearch = screen.getByPlaceholderText("Search listings...");
    fireEvent.change(manageSearch, { target: { value: "Collection" } });
    expect(
      screen.getByRole("button", { name: "Buyer view (1)" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Print 1 card" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Buyer view (1)" }));
    const preview = screen.getByRole("region", buyerPreview);
    expect(preview).toHaveTextContent(unmatchedListing.name);
    expect(preview).not.toHaveTextContent(other.name);

    // Buyer-side search never changes the Manage selection.
    const buyerSearch = within(preview).getByRole("textbox", searchListings);
    fireEvent.change(buyerSearch, { target: { value: "no-match" } });
    const buyerScopedLink = screen.getByRole("button", {
      name: "Get my catalog link for 1 listing",
    });
    expect(buyerScopedLink).toBeEnabled();
    expect(buyerScopedLink).not.toHaveTextContent("(1)");

    await user.click(
      screen.getByRole("button", { name: "Get my catalog link for 1 listing" }),
    );
    expect(await screen.findByRole("dialog", shareDialog)).toHaveTextContent(
      "1 selected listing",
    );
    act(() => {
      writeTempList([other]);
    });
    expect(screen.queryByRole("region", buyerPreview)).toBeNull();
    expect(screen.queryByRole("dialog", shareDialog)).toBeNull();
    expect(screen.getByRole("button", manage)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Select " + other.name }),
    );
    expect(screen.getByRole("button", { name: "View selected" })).toBeVisible();
  });

  it("scopes filtered Manage results without persisting typing, blocks zero-result handoff, and resets via Show all", async () => {
    const other = {
      ...unmatchedListing,
      id: "other",
      name: "Collection plant",
      price: 45,
      lists: ["Fall Sale"],
    };
    const user = renderPlayground([linkedListing, other]);
    await screen.findByRole("button", getLink);
    await user.click(
      screen.getByRole("button", { name: "Search and filters" }),
    );
    const search = screen.getByPlaceholderText("Search listings...");

    // Zero-result Manage filter must disable Print, Buyer view, and Get link.
    fireEvent.change(search, { target: { value: "No such cultivar" } });
    expect(
      screen.getByRole("button", { name: "Buyer view (0)" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Print cards" })).toBeDisabled();
    expect(screen.getByRole("button", getLink)).toBeDisabled();
    expect(
      sessionStorage.getItem("daylily-catalog:playground-selection"),
    ).toBeNull();

    // Matching filter scopes all actions without writing transient typing to sessionStorage.
    fireEvent.change(search, { target: { value: "Happy Returns" } });
    expect(
      sessionStorage.getItem("daylily-catalog:playground-selection"),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Print 1 card" })).toBeEnabled();
    const getScopedLink = screen.getByRole("button", {
      name: "Get my catalog link for 1 listing",
    });
    expect(getScopedLink).toBeEnabled();
    expect(getScopedLink).not.toHaveTextContent("(1)");

    await user.click(screen.getByRole("button", { name: "Buyer view (1)" }));
    const preview = screen.getByRole("region", buyerPreview);
    expect(
      within(preview).getByRole("button", { name: "Buyer view" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(preview).getByRole("button", { name: "Show all 2" }),
    ).toBeVisible();
    expect(preview).toHaveTextContent(linkedListing.name);
    expect(preview).not.toHaveTextContent(other.name);

    await user.click(screen.getByRole("button", { name: "Show all 2" }));
    expect(preview).toHaveTextContent(other.name);
    expect(screen.getByRole("button", buyerView)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", getLink)).toBeEnabled();
  });

  it("shows a scoped secondary Review button for Pro members without upsell", async () => {
    const other = {
      ...unmatchedListing,
      id: "other",
      name: "Collection plant",
      price: 45,
    };
    const user = renderPlayground([unmatchedListing, other], "pro");
    await screen.findByRole("button", { name: "Review for my catalog" });
    await user.click(
      screen.getByRole("button", { name: "Search and filters" }),
    );
    fireEvent.change(screen.getByPlaceholderText("Search listings..."), {
      target: { value: "Collection" },
    });
    expect(screen.getByRole("button", { name: "Print 1 card" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Buyer view (1)" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Review 1 for my catalog" }),
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Get .*link/ })).toBeNull();
  });

  it("switches the first linked card from editing to buyer details with cultivar measurements", async () => {
    const user = renderPlayground([linkedListing]);
    await screen.findByRole("button", getLink);
    const mode = within(screen.getByRole("group", { name: "Catalog mode" }));
    expect(mode.getByRole("button", manage)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(mode.getByRole("button", buyerView)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const cards = screen.getByRole("tabpanel", { name: "Cards" });
    expect(await within(cards).findByText("Apps, 1986")).toBeVisible();
    expect(
      within(cards).getByRole("button", { name: `Edit ${linkedListing.name}` }),
    ).toBeEnabled();
    expect(cards).toHaveTextContent("$15.50");
    expect(cards).not.toHaveTextContent(/3\.15|18″ tall|North bed|B2/);
    expect(
      within(cards).queryByRole("button", { name: /^Price for|to cart/ }),
    ).toBeNull();

    const preview = await showBuyerView(user);
    expect(screen.getByRole("button", buyerView)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", manage)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "Add flowers" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Cards" })).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: /^Edit |Reset catalog|Print cards|Download spreadsheet/,
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Save to your account" }),
    ).toBeNull();
    expect(within(preview).getByRole("textbox", searchListings)).toBeVisible();
    const viewListing = { name: `View ${linkedListing.name}` };
    await user.click(within(preview).getByRole("button", viewListing));
    const details = screen.getByRole("dialog", viewListing);
    expect(details.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expect(details).toHaveTextContent("Bright yellow rebloomer");
    expect(details).toHaveTextContent("Spring Sale");
    expect(details).toHaveTextContent("Bloom Size");
    expect(details).toHaveTextContent("3.15");
    expect(details).not.toHaveTextContent(/North bed|B2/);
    expectPrivateSelectors(
      details,
      "Happy Returns",
      linkedListing.id,
      "Bright yellow",
    );
    await user.click(
      within(details).getByRole("button", {
        name: `Add ${linkedListing.name} to cart`,
      }),
    );
    await user.keyboard("{Escape}");
    await user.click(
      within(preview).getByRole("button", {
        name: `${linkedListing.name} is already in cart`,
      }),
    );
    const request = await openBuyerRequest(user, 2);
    expect(within(request).getByText("$31.00")).toBeVisible();
  });

  it("explains a missing cultivar and lets the grower unlink it without losing the listing", async () => {
    vi.stubGlobal("scrollTo", vi.fn());
    const stale = { ...linkedListing, cultivarReferenceId: "cr-missing" };
    const user = renderPlayground([stale, unmatchedListing]);
    const checkLink = { name: "Check cultivar link" };
    expect(screen.queryByText(/Buyer view hides/)).toBeNull();
    await screen.findByRole("button", checkLink);
    const preview = await showBuyerView(user);
    expect(preview).toHaveTextContent("Buyer view hides 1 listing");
    expect(preview).toHaveTextContent(
      "A saved cultivar link is unavailable. Check it in Manage.",
    );
    expect(preview).toHaveTextContent(unmatchedListing.name);
    expect(preview).not.toHaveTextContent(stale.name);
    expect(within(preview).getByRole("button", getLink)).toBeDisabled();

    await user.click(screen.getByRole("button", manage));
    await user.click(screen.getByRole("button", checkLink));
    const editor = within(screen.getByRole("region", { name: "Edit listing" }));
    expect(
      editor.getByRole("button", { name: /Select Daylily Database/ }),
    ).toBeEnabled();
    await user.click(editor.getByRole("button", { name: "Unlink" }));
    await user.click(editor.getByRole("button", { name: "Save Changes" }));
    expect(getTempListSnapshot().listings).toEqual([
      { ...stale, cultivarReferenceId: null },
      unmatchedListing,
    ]);
    const restored = await showBuyerView(user);
    expect(restored).not.toHaveTextContent("Buyer view hides");
    expect(restored).toHaveTextContent(stale.name);
    expect(restored).toHaveTextContent(unmatchedListing.name);
    expect(within(restored).getByRole("button", getLink)).toBeEnabled();
  });

  it("lets guests try their own buyer request without saving a cart or replacing the draft", async () => {
    const previous = createPlaygroundImportDraft(select(unmatchedListing));
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, previous);
    localStorage.setItem("cart_a-real-grower", "existing cart");
    const originalCart = Object.entries(localStorage).filter(([key]) =>
      key.startsWith("cart_"),
    );
    const edited = {
      ...linkedListing,
      price: 8,
      description: "Single fan · April",
    };
    const other = { ...unmatchedListing, price: 16, description: "Double fan" };
    const duplicate = {
      ...edited,
      id: "also-happy",
      name: "Other label",
      price: 40,
    };
    const user = renderPlayground([edited, other, duplicate]);
    await screen.findByRole("button", getLink);
    vi.mocked(fetch).mockClear();
    const preview = await showBuyerView(user);
    expect(preview.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expect(preview).not.toHaveTextContent(
      /North bed|Hold for club|Keep for club|B2|Other label/,
    );
    expect(preview).not.toHaveTextContent(
      /checkout|Publish with Pro|\/month|\/year/,
    );
    expect(within(preview).getByRole("button", getLink)).toBeEnabled();
    expect(preview).toHaveTextContent("Single fan · April");
    expect(preview).toHaveTextContent(/1 .*review/i);
    expectPrivateSelectors(
      preview,
      "Happy Returns",
      "Seedling",
      edited.id,
      other.id,
      "Single fan",
      "April",
    );
    for (const listing of [edited, other]) {
      await user.click(
        within(preview).getByRole("button", {
          name: `Add ${listing.name} to cart`,
        }),
      );
    }
    const dialog = await openBuyerRequest(user, 2);
    const inside = within(dialog);
    expect(dialog.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expectPrivateSelectors(
      dialog,
      "Happy Returns",
      "Seedling",
      edited.id,
      other.id,
      "Single fan",
      "April",
    );
    expect(inside.getByText("$24.00")).toBeVisible();
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_buyer_preview"],
      ["playground_request_viewed"],
    ]);
    expect(inside.getByText("Single fan · April")).toBeVisible();
    await user.click(
      inside.getByRole("button", {
        name: `Increase quantity for ${edited.name}`,
      }),
    );
    expect(inside.getByText("$32.00")).toBeVisible();
    await user.click(
      inside.getByRole("button", { name: `Remove ${other.name} from cart` }),
    );
    expect(inside.getByText("$16.00")).toBeVisible();
    expect(inside.queryByRole("textbox")).toBeNull();
    expect(inside.queryByRole("link")).toBeNull();
    expect(
      inside.queryByRole("button", { name: /send|submit|email/i }),
    ).toBeNull();
    expect(dialog).not.toHaveTextContent(/North bed|Keep for club|B2/);
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("button", { name: "View request (2)" }),
    ).toHaveFocus();
    await user.click(screen.getByRole("button", manage));
    expect(screen.queryByRole("region", buyerPreview)).toBeNull();
    expect(screen.getByRole("region", { name: "Add flowers" })).toBeVisible();
    await showBuyerView(user);
    expect(screen.queryByRole("button", { name: /View request/ })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(
      Object.entries(localStorage).filter(([key]) => key.startsWith("cart_")),
    ).toEqual(originalCart);
    expect(await readCatalogImporterDraft()).toEqual(previous);
    expect(push).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalledWith(
      "catalog_import_previewed",
      expect.anything(),
    );
    expect(trackPlaygroundReady).not.toHaveBeenCalled();
  });

  it("opens the share offer from a buyer request without starting checkout", async () => {
    const duplicate = { ...linkedListing, id: "duplicate" };
    const user = renderPlayground([linkedListing, duplicate]);
    await screen.findByRole("button", getLink);
    const preview = await showBuyerView(user);
    await user.click(
      within(preview).getByRole("button", {
        name: `Add ${linkedListing.name} to cart`,
      }),
    );
    const request = await openBuyerRequest(user, 1);
    expect(request).not.toHaveTextContent(
      /checkout|Publish with Pro|\/month|\/year/,
    );
    await user.click(within(request).getByRole("button", getLink));
    const dialog = await screen.findByRole("dialog", shareDialog);
    expect(dialog.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expect(dialog).toHaveTextContent(/1 possible duplicate/i);
    expect(dialog).toHaveTextContent("List: Spring Sale");
    expect(within(dialog).getByRole("button", publish)).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_buyer_preview"],
      ["playground_request_viewed"],
      ["playground_offer_viewed"],
    ]);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", buyerRequest)).toHaveTextContent(
      linkedListing.name,
    );
    await user.click(within(request).getByRole("button", getLink));
    const offer = await screen.findByRole("dialog", shareDialog);
    await user.click(within(offer).getByRole("button", { name: "Sign in" }));
    expect(push).toHaveBeenCalledWith("/sign-in?returnTo=%2Fplayground");
    expect(currentPlaygroundPublication()).toBeUndefined();
  });

  const priced = { ...unmatchedListing, price: 12.39 };
  const priceLabel = { name: `Price for ${priced.name}` };

  function preparedCopy() {
    vi.stubEnv("NODE_ENV", "production");
    history.replaceState(null, "", "/playground");
    const id = crypto.randomUUID();
    sessionStorage.setItem(
      "catalog-preview:ready",
      JSON.stringify({ id, expires: Date.now() + 60_000 }),
    );
    return { id, listing: { ...priced, id: `preview-${id}-1` } };
  }

  function preparedActions() {
    return vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => url === "/catalog-importer/preview/events")
      .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
  }

  it("measures a guest's prepared copy after a price edit without counting organic steps", async () => {
    const { id, listing } = preparedCopy();
    const user = renderPlayground([listing]);
    await screen.findByRole("button", getLink);
    await user.click(screen.getByRole("button", priceLabel));
    fireEvent.change(screen.getByRole("spinbutton", priceLabel), {
      target: { value: "28" },
    });
    await user.keyboard("{Enter}");
    expect(getTempListSnapshot().listings[0]?.price).toBe(28);

    const print = screen.getByRole("button", { name: "Print cards" });
    await user.click(print);
    expect(print).toHaveAttribute("aria-expanded", "true");
    expect(preparedActions()).toEqual([
      { preview_id: id, stage: "playground_print_opened" },
    ]);
    await user.click(print);
    await user.click(screen.getByRole("button", { name: "Catalog options" }));
    await user.click(
      screen.getByRole("menuitem", { name: "Download spreadsheet" }),
    );
    const buyer = await showBuyerView(user);
    await user.click(
      within(buyer).getByRole("button", {
        name: `Add ${listing.name} to cart`,
      }),
    );
    const request = await openBuyerRequest(user, 1);
    await user.click(within(request).getByRole("button", getLink));
    const offer = await screen.findByRole("dialog", shareDialog);
    await user.click(within(offer).getByRole("button", publish));
    await waitFor(() => expect(push).toHaveBeenCalledOnce());
    expect(preparedActions()).toEqual(
      [
        "playground_print_opened",
        "playground_download_clicked",
        "playground_buyer_preview",
        "playground_request_viewed",
        "playground_offer_viewed",
        "playground_pro_clicked",
      ].map((stage) => ({ preview_id: id, stage })),
    );
    expect(trackPlaygroundStage).not.toHaveBeenCalled();
    expect(trackPlaygroundReady).toHaveBeenCalledOnce();
  });

  it.each(["pro", "signed_in_nonpro", null])(
    "keeps prepared actions anonymous-only for %s",
    async (viewer) => {
      const { listing } = preparedCopy();
      const user = renderPlayground([listing], viewer);
      await waitFor(() =>
        expect(screen.queryByText("Checking your account…")).toBeNull(),
      );
      await user.click(screen.getByRole("button", { name: "Print cards" }));
      await showBuyerView(user);
      expect(preparedActions()).toEqual([]);
      expect(trackPlaygroundStage).not.toHaveBeenCalled();
    },
  );

  it("checks the whole saved list even for a single selected card", async () => {
    const { listing } = preparedCopy();
    const user = renderPlayground([
      listing,
      { ...priced, id: "local", name: "Other" },
    ]);
    await screen.findByRole("button", getLink);
    await user.click(
      screen.getByRole("checkbox", { name: "Select " + listing.name }),
    );
    await user.click(screen.getByRole("button", { name: "Print 1 card" }));
    await user.click(screen.getByRole("button", { name: "Buyer view (1)" }));
    expect(preparedActions()).toEqual([]);
    expect(trackPlaygroundStage).not.toHaveBeenCalled();
  });

  it("skips a stale click before another tab’s storage event arrives", async () => {
    const { listing } = preparedCopy();
    const user = renderPlayground([listing]);
    await screen.findByRole("button", getLink);
    const print = screen.getByRole("button", { name: "Print cards" });
    localStorage.setItem(TEMP_LIST_STORAGE_KEY, JSON.stringify([priced]));
    await user.click(print);
    expect(preparedActions()).toEqual([]);
  });

  it("stops attributing actions when another tab edits the same copy", async () => {
    const { listing } = preparedCopy();
    const user = renderPlayground([listing]);
    await screen.findByRole("button", getLink);
    const newValue = JSON.stringify([{ ...listing, price: 42 }]);
    act(() => {
      localStorage.setItem(TEMP_LIST_STORAGE_KEY, newValue);
      window.dispatchEvent(
        new StorageEvent("storage", { key: TEMP_LIST_STORAGE_KEY, newValue }),
      );
    });
    expect(getTempListSnapshot().listings[0]?.price).toBe(42);
    await showBuyerView(user);
    expect(preparedActions()).toEqual([]);
  });

  it("measures photo interest without sending listing data or starting an import on sign-in", async () => {
    vi.stubGlobal("scrollTo", vi.fn());
    const user = renderPlayground([priced]);
    await screen.findByRole("button", getLink);
    await user.click(
      screen.getByRole("button", { name: `Edit ${priced.name}` }),
    );
    await user.click(await screen.findByRole("button", { name: "Add photos" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Add your own photos",
    });
    await user.click(within(dialog).getByRole("button", { name: "Sign in" }));
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_photos_clicked"],
      ["playground_offer_viewed"],
    ]);
    expect(push).toHaveBeenCalledWith("/sign-in?returnTo=%2Fplayground");
    expect(currentPlaygroundPublication()).toBeUndefined();
    expect(await readCatalogImporterDraft()).toBeNull();
  });

  it("filters buyer cards by list even when the names differ in spacing or case", async () => {
    const user = renderPlayground([
      linkedListing,
      {
        ...unmatchedListing,
        id: "seedling-3",
        name: "Seedling 3",
        lists: [" spring   SALE "],
      },
      { ...unmatchedListing, lists: ["Fall Sale"] },
    ]);
    const preview = within(await showBuyerView(user));
    const url = window.location.href;
    await user.click(preview.getByRole("button", { name: "Lists" }));
    await user.click(screen.getByRole("option", { name: "Spring Sale" }));
    await user.keyboard("{Escape}");
    const other = { name: `View ${unmatchedListing.name}` };
    expect(preview.queryByRole("button", other)).toBeNull();
    expect(
      preview.getByRole("button", { name: "View Seedling 3" }),
    ).toBeVisible();
    expect(
      preview.getByRole("button", { name: `View ${linkedListing.name}` }),
    ).toBeVisible();
    expect(window.location.href).toBe(url);
    await user.click(preview.getByRole("button", { name: "Reset" }));
    expect(preview.getByRole("button", other)).toBeVisible();
  });

  it("finds the last flower in a large catalog without searching notes or losing the first pick", async () => {
    const user = renderPlayground(
      Array.from({ length: 600 }, (_, index) => ({
        ...unmatchedListing,
        id: `lot-${index}`,
        name: index === 599 ? "Cédar’s Gold" : `Bloom ${index + 1}`,
        price: index === 599 ? 16 : 8,
      })),
    );
    const preview = await showBuyerView(user);
    const inside = within(preview);
    const click = async (name: string) =>
      user.click(inside.getByRole("button", { name }));
    const search = inside.getByRole("textbox", searchListings);
    const url = window.location.href;
    const heading = inside.getByRole("heading", { name: "Listings" });
    const summary = heading.closest("#public-search-results-summary")!;
    const table = heading.closest("#data-table")!;
    const scrollSummary = vi.spyOn(summary, "scrollIntoView");
    const scrollTable = vi.spyOn(table, "scrollIntoView");
    expect(search).not.toHaveFocus();
    expect(inside.getAllByRole("button", { name: /to cart/ })).toHaveLength(12);
    await click("Add Bloom 1 to cart");
    await click("Go to next page");
    await waitFor(() => expect(scrollTable).toHaveBeenCalledOnce());
    expect(window.location.href).toBe(url);
    expect(inside.getByText("Page 2 of 50")).toBeVisible();
    expect(inside.queryByText("Bloom 1")).toBeNull();
    fireEvent.change(search, { target: { value: "club" } });
    expect(inside.getByText("0 / 600")).toBeVisible();
    expect(inside.queryByRole("button", { name: /to cart/ })).toBeNull();
    await click("Reset");
    expect(inside.getByText("Page 1 of 50")).toBeVisible();
    fireEvent.change(search, { target: { value: "  CEDARS Gold " } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(scrollSummary).toHaveBeenCalledOnce();
    expect(window.location.href).toBe(url);
    expect(JSON.stringify(localStorage)).not.toContain("CEDARS");
    expect(inside.queryByText("Bloom 1")).toBeNull();
    await click("Add Cédar’s Gold to cart");
    expectPrivateSelectors(preview, "Cédar’s Gold", "lot-599", "CEDARS");
    const request = within(await openBuyerRequest(user, 2));
    expect(request.getByText("$24.00")).toBeVisible();
    expect(request.getByText("Bloom 1")).toBeVisible();
    expect(request.getByText("Cédar’s Gold")).toBeVisible();
    expect(request.queryByRole("textbox")).toBeNull();
    await user.click(
      request.getByRole("button", { name: "Remove Cédar’s Gold from cart" }),
    );
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("  CEDARS Gold ");
    const remaining = within(await openBuyerRequest(user, 1));
    expect(remaining.queryByText("Cédar’s Gold")).toBeNull();
    expect(remaining.getByText("Bloom 1")).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", manage));
    const reopened = await showBuyerView(user);
    expect(within(reopened).getByRole("textbox", searchListings)).toHaveValue(
      "",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps unpriced flowers out of a preview request, including after another tab clears a price", async () => {
    const other = {
      ...unmatchedListing,
      id: "nfs",
      price: null,
      name: "Not for sale",
    };
    const user = renderPlayground([other, priced], "signed_in_nonpro");
    await screen.findByRole("button", getLink);
    const inside = within(await showBuyerView(user));
    await user.click(inside.getByRole("button", { name: "Contact Seller" }));
    const question = screen.getByRole("dialog", { name: "Contact seller" });
    expect(question).toHaveTextContent("Nothing is sent in this preview.");
    expect(within(question).queryByRole("textbox")).toBeNull();
    expect(
      within(question).queryByRole("button", { name: /send|submit/i }),
    ).toBeNull();
    await user.keyboard("{Escape}");
    expect(inside.getByText("Not for sale")).toBeVisible();
    expect(
      inside.queryByRole("button", { name: "Add Not for sale to cart" }),
    ).toBeNull();
    await user.click(
      inside.getByRole("button", { name: "Add Seedling - 2 to cart" }),
    );
    const request = await openBuyerRequest(user, 1);
    expect(within(request).getByRole("button", getLink)).toBeEnabled();
    act(() => {
      const newValue = JSON.stringify([other, { ...priced, price: null }]);
      localStorage.setItem(TEMP_LIST_STORAGE_KEY, newValue);
      window.dispatchEvent(
        new StorageEvent("storage", { key: TEMP_LIST_STORAGE_KEY, newValue }),
      );
    });
    expect(screen.queryByRole("dialog", buyerRequest)).toBeNull();
    expect(screen.queryByRole("button", { name: /View request/ })).toBeNull();
    expect(inside.getByRole("button", getLink)).toBeEnabled();
    expect(inside.queryByRole("button", publish)).toBeNull();
    expect(inside.queryByRole("button", { name: /cart/ })).toBeNull();
    expect(inside.getByText(priced.name)).toBeVisible();
    await user.click(screen.getByRole("button", manage));
    expect(screen.getByRole("button", getLink)).toBeEnabled();
    expect(trackPlaygroundStage).not.toHaveBeenCalled();
  });

  it("counts a first price only after a guest's own saved price is in view", async () => {
    const observers = new Map<Element, (ratio: number) => void>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(
          private publish: (
            entries: Partial<IntersectionObserverEntry>[],
          ) => void,
        ) {}
        observe(target: Element) {
          observers.set(target, (ratio) =>
            this.publish([
              { target, isIntersecting: true, intersectionRatio: ratio },
            ]),
          );
        }
        unobserve(target: Element) {
          observers.delete(target);
        }
        disconnect() {
          observers.clear();
        }
      },
    );
    const user = renderPlayground([]);
    vi.stubGlobal("fetch", (url: string) =>
      Promise.resolve(
        Response.json(
          url.startsWith("/api/v1/cultivars/search")
            ? { results: [] }
            : { viewerState: "anonymous" },
        ),
      ),
    );
    await user.type(
      await screen.findByLabelText("Search cultivars"),
      "My seedling",
    );
    await user.click(
      await screen.findByRole("button", {
        name: "Add without a cultivar link",
      }),
    );
    await screen.findByRole("button", getLink);
    const label = { name: "Price for My seedling" };
    await user.click(screen.getByRole("button", label));
    const input = screen.getByRole("spinbutton", label);
    fireEvent.change(input, { target: { value: "24.50" } });
    await user.keyboard("{Enter}");
    const button = await screen.findByRole("button", label);
    const seen = observers.get(button)!;
    expect(seen).toBeDefined();
    act(() => seen(0.4));
    expect(trackPlaygroundStage).not.toHaveBeenCalled();
    await user.click(button);
    act(() => seen(1));
    expect(trackPlaygroundStage).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("tab", { name: "Cards" }));
    const badge = screen.getByText("$24.50");
    const price = [...observers.keys()].find((target) =>
      target.contains(badge),
    );
    expect(price).toBeDefined();
    act(() => observers.get(price!)!(0.5));
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_price_visible"],
    ]);
    expect(observers.size).toBe(0);
  });

  it("reports a guest's failed attempt without the draft contents", async () => {
    writeTempList([priced]);
    mockViewerResponses(
      () => Response.json({ viewerState: "anonymous" }),
      () => Response.json({}, { status: 503 }),
      () => Response.json({ viewerState: "anonymous" }),
    );
    render(<PlaygroundImport selection={select(priced)} disabled={false} />);
    await publishWithPro();
    await screen.findByRole("alert");
    expect(screen.queryByRole("dialog", shareDialog)).toBeNull();
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_offer_viewed"],
      ["playground_pro_clicked"],
      ["playground_handoff_failed"],
    ]);
    expect(await readCatalogImporterDraft()).toBeNull();
    await publishWithPro();
    await waitFor(() => expect(push).toHaveBeenCalledOnce());
    expect(trackPlaygroundStage.mock.calls.slice(3)).toEqual([
      ["playground_offer_viewed"],
      ["playground_pro_clicked"],
    ]);
  });

  it("blocks buyer view and sharing for an invalid table price and uses the corrected cents on the first click", async () => {
    const user = renderPlayground([priced]);
    const share = await screen.findByRole("button", getLink);
    await user.click(screen.getByRole("tab", { name: "Table" }));
    await user.click(screen.getByRole("button", priceLabel));
    const price = screen.getByRole("spinbutton", priceLabel);
    fireEvent.change(price, { target: { value: "-0.01" } });
    await user.click(share);
    expect(price).toHaveAccessibleDescription("Use 0 or more.");
    expect(share).toBeDisabled();
    expect(screen.queryByRole("dialog", shareDialog)).toBeNull();
    expect(screen.getByRole("button", buyerView)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();

    await user.click(price);
    fireEvent.change(price, { target: { value: "16.57" } });
    await user.click(share);
    await user.click(await screen.findByRole("button", publish));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        expect.stringContaining("/catalog-importer/checkout?"),
      ),
    );
    expect(getTempListSnapshot().listings[0]?.price).toBe(16.57);
    expect(await readCatalogImporterDraft()).toBeNull();
  });

  it("blocks Sign in from the table until Escape restores the saved price", async () => {
    const user = renderPlayground([priced]);
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    await user.click(screen.getByRole("button", priceLabel));
    const price = screen.getByRole("spinbutton", priceLabel);
    fireEvent.change(price, { target: { value: "-0.01" } });
    await user.click(signIn);
    expect(signIn).toBeDisabled();
    expect(screen.getByText(/Correct each invalid price/)).toBeVisible();
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();

    await user.click(price);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", priceLabel)).toHaveTextContent("$12.39");
    await user.click(signIn);
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(push).toHaveBeenCalledWith("/sign-in?returnTo=%2Fplayground");
    expect(getTempListSnapshot().listings).toEqual([priced]);
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(capture).not.toHaveBeenCalledWith(
      "catalog_import_previewed",
      expect.anything(),
    );
    expect(trackPlaygroundReady).not.toHaveBeenCalled();
  });

  it("blocks Pro review until all invalid price fields are corrected or closed", async () => {
    const second = { ...priced, name: "Seedling B", id: "second", price: 0 };
    const user = renderPlayground([priced, second], "pro");
    const review = await screen.findByRole("button", {
      name: "Review for my catalog",
    });
    for (const listing of [priced, second]) {
      const label = { name: `Price for ${listing.name}` };
      await user.click(screen.getByRole("button", label));
      fireEvent.change(screen.getByRole("spinbutton", label), {
        target: { value: "-1" },
      });
      await user.keyboard("{Enter}");
    }
    await user.keyboard("{Escape}");
    expect(review).toBeDisabled();
    await user.click(screen.getByRole("tab", { name: "Cards" }));
    expect(review).toBeEnabled();
    const cards = within(screen.getByRole("tabpanel", { name: "Cards" }));
    expect(cards.getByText("$12.39")).toBeVisible();
    expect(cards.getByText("$0.00")).toBeVisible();
    expect(cards.queryByRole("button", { name: /^Price for/ })).toBeNull();
  });

  it("lets Pro members filter and try a request without showing an upgrade or publishing", async () => {
    const other = {
      ...priced,
      id: "unpriced",
      name: "Not listed for sale",
      price: null,
    };
    const user = renderPlayground([priced, other], "pro");
    await screen.findByRole("button", { name: "Review for my catalog" });
    const preview = await showBuyerView(user);
    const inside = within(preview);
    expect(inside.queryByRole("button", getLink)).toBeNull();
    expect(
      inside.getByRole("button", { name: `View ${other.name}` }),
    ).toBeVisible();
    await user.click(inside.getByRole("button", { name: "For Sale" }));
    expect(
      inside.queryByRole("button", { name: `View ${other.name}` }),
    ).toBeNull();
    await user.click(
      inside.getByRole("button", { name: `Add ${priced.name} to cart` }),
    );
    const request = await openBuyerRequest(user, 1);
    expect(request).toHaveTextContent("$12.39");
    expect(within(request).queryByRole("button", getLink)).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", manage));
    expect(
      screen.getByRole("button", { name: "Review for my catalog" }),
    ).toBeEnabled();
    expect(getTempListSnapshot().listings).toEqual([priced, other]);
    expect(push).not.toHaveBeenCalled();
    expect(trackPlaygroundStage).not.toHaveBeenCalled();
  });

  it("keeps the spreadsheet draft and sends only aggregate counts without replacement prompts", async () => {
    const listings = [linkedListing, unmatchedListing];
    writeTempList(listings);
    const previous = createPlaygroundImportDraft(select(unmatchedListing));
    const viewReview = vi.fn();
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, previous);
    mockViewerResponses(() => Response.json({ viewerState: "anonymous" }));
    render(
      <PlaygroundImport
        selection={select(...listings)}
        disabled={false}
        review={{ count: 5, ready: 3, saved: true, onReview: viewReview }}
      />,
    );

    const panel = await screen.findByRole("region", {
      name: "Save to your account",
    });
    expect(within(panel).getByRole("button", getLink)).toBeEnabled();
    expect(within(panel).queryByRole("button", buyerView)).toBeNull();
    expect(
      within(panel).getByRole("button", { name: "Sign in" }),
    ).toBeEnabled();
    expect(panel).not.toHaveTextContent(
      /one link|email you|checkout|Publish with Pro|Spring Sale/,
    );
    expect(panel).not.toHaveTextContent(MONTHLY_USD);
    expect(panel).not.toHaveTextContent(ANNUAL_USD);
    fireEvent.click(screen.getByRole("button", { name: "Review 5 more" }));
    expect(viewReview).toHaveBeenCalledOnce();
    expect(panel).toHaveTextContent("3 ready to add");
    expect(push).not.toHaveBeenCalled();
    const dialog = await openShareDialog();
    expect(dialog).toHaveTextContent(
      `${MONTHLY_USD}/month or ${ANNUAL_USD}/year`,
    );
    expect(dialog).toHaveTextContent("After checkout, choose what to publish.");
    expect(dialog).toHaveTextContent("List: Spring Sale");
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_offer_viewed"],
    ]);
    expect(currentPlaygroundPublication()).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("button", publish));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog", shareDialog)).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await get(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toEqual(previous);
    const projectId = currentPlaygroundPublication();
    expect(projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenCalledWith(
      "/catalog-importer/checkout?import_id=" +
        projectId! +
        "&return_to=%2Fplayground",
    );
    expect(capture.mock.calls).toEqual([
      [
        "catalog_import_previewed",
        {
          source: "playground",
          import_id: projectId,
          ready_count: 2,
          row_count: 2,
          matched_count: 1,
          issue_count: 0,
          review_count: 0,
          warning_count: 0,
        },
      ],
    ]);
  });

  it("keeps Pro work temporary and blocks review until every row is valid", async () => {
    const invalid: TempListing = {
      ...unmatchedListing,
      id: "blank",
      name: " ",
    };
    const oneValid = [linkedListing, invalid];
    writeTempList(oneValid);
    const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any");
    Object.defineProperty(AbortSignal, "any", {
      configurable: true,
      value: undefined,
    });

    try {
      let resolveInitial!: (response: Response) => void;
      const fetchMock = mockViewerResponses(
        () =>
          new Promise<Response>((resolve) => {
            resolveInitial = resolve;
          }),
      );
      const { rerender } = render(
        <PlaygroundImport selection={select(...oneValid)} disabled={false} />,
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status")).toHaveTextContent(
        "Checking your account",
      );
      expect(screen.queryByRole("button", getLink)).toBeNull();
      expect(screen.queryByRole("button", buyerView)).toBeNull();

      resolveInitial(Response.json({ viewerState: "pro" }));
      await screen.findByRole("button", { name: "Review for my catalog" });

      const panel = screen.getByRole("region", {
        name: "Save to your account",
      });
      expect(panel).not.toHaveTextContent(
        /publish|upgrade|checkout|Add to your catalog/i,
      );
      expect(
        within(panel).getByRole("button", { name: "Review for my catalog" }),
      ).toBeDisabled();
      expect(panel).not.toHaveTextContent(MONTHLY_USD);
      expect(within(panel).queryByRole("button", getLink)).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Sign in" }),
      ).not.toBeInTheDocument();

      const twoValid = [linkedListing, unmatchedListing];
      writeTempList(twoValid);
      rerender(
        <PlaygroundImport selection={select(...twoValid)} disabled={false} />,
      );
      expect(
        within(panel).getByRole("button", { name: "Review for my catalog" }),
      ).toBeEnabled();
      expect(within(panel).queryByRole("button", getLink)).toBeNull();
    } finally {
      if (anyDescriptor)
        Object.defineProperty(AbortSignal, "any", anyDescriptor);
    }
  });

  it("opens checkout for a free member and skips it if they upgraded before publishing", async () => {
    const listings = [linkedListing];
    writeTempList(listings);
    const fetchMock = mockViewerResponses(
      () => Response.json({ viewerState: "signed_in_nonpro" }),
      () => Response.json({ viewerState: "signed_in_nonpro" }),
      () => Response.json({ viewerState: "pro" }),
    );

    render(
      <PlaygroundImport selection={select(...listings)} disabled={false} />,
    );
    const share = await screen.findByRole("button", getLink);
    expect(
      screen.queryByRole("button", { name: "Sign in" }),
    ).not.toBeInTheDocument();

    const dialog = await openShareDialog();
    expect(
      within(dialog).queryByRole("button", { name: "Sign in" }),
    ).toBeNull();
    expect(trackPlaygroundStage).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", publish));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const projectId = currentPlaygroundPublication();
    expect(projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenNthCalledWith(
      1,
      "/catalog-importer/checkout?import_id=" +
        projectId! +
        "&return_to=%2Fplayground",
    );

    fireEvent(window, new PageTransitionEvent("pageshow"));
    await waitFor(() => expect(share).toBeEnabled());
    await publishWithPro();
    await waitFor(() => expect(push).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(push).toHaveBeenNthCalledWith(
      2,
      `/dashboard/imports?import_id=${projectId}&subscriptionSynced=1`,
    );
  });

  it("never starts checkout from a stale Pro Review for my catalog click when auth is lost or downgraded", async () => {
    const listings = [linkedListing];
    writeTempList(listings);

    mockViewerResponses(
      () => Response.json({ viewerState: "pro" }),
      () => Response.json({ viewerState: "anonymous" }),
    );
    const first = render(
      <PlaygroundImport selection={select(...listings)} disabled={false} />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Review for my catalog" }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const projectId = currentPlaygroundPublication();
    expect(projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenLastCalledWith(
      `/sign-in?returnTo=%2Fdashboard%2Fimports%3Fimport_id%3D${projectId}`,
    );
    expect(trackPlaygroundReady).not.toHaveBeenCalled();
    expect(await readCatalogImporterDraft()).toBeNull();
    first.unmount();
    push.mockClear();

    mockViewerResponses(
      () => Response.json({ viewerState: "pro" }),
      () => Response.json({ viewerState: "signed_in_nonpro" }),
    );
    render(
      <PlaygroundImport selection={select(...listings)} disabled={false} />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Review for my catalog" }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(push).toHaveBeenLastCalledWith(
      `/dashboard/imports?import_id=${projectId}&subscriptionSynced=1`,
    );
    expect(trackPlaygroundReady).toHaveBeenCalledTimes(1);
  });

  it("times out a hanging viewer check on click without writing a draft and retries cleanly", async () => {
    const listings = [linkedListing];
    writeTempList(listings);
    const timeoutController = new AbortController();
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timeoutController.signal);

    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        calls++;
        if (calls === 1) {
          return Promise.resolve(
            Response.json({ viewerState: "signed_in_nonpro" }),
          );
        }
        if (calls === 2) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Timed out", "TimeoutError"));
            });
          });
        }
        return Promise.resolve(
          Response.json({ viewerState: "signed_in_nonpro" }),
        );
      }),
    );

    render(
      <PlaygroundImport selection={select(...listings)} disabled={false} />,
    );
    const dialog = await openShareDialog();
    timeoutSpy.mockClear();
    fireEvent.click(within(dialog).getByRole("button", publish));
    await waitFor(() => expect(calls).toBe(2));
    expect(timeoutSpy).toHaveBeenCalledWith(PLAYGROUND_VIEWER_TIMEOUT_MS);
    timeoutController.abort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not check your account. Try again.",
    );
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", getLink)).toBeEnabled();

    await publishWithPro();
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const projectId = currentPlaygroundPublication();
    expect(push).toHaveBeenCalledWith(
      "/catalog-importer/checkout?import_id=" +
        projectId! +
        "&return_to=%2Fplayground",
    );
  });

  it("captures checkout_canceled once on /playground and cleans the return URL", () => {
    function PlaygroundCancelProbe() {
      useCheckoutCanceledAnalytics();
      return null;
    }

    window.history.replaceState(
      null,
      "",
      "/playground?checkout=canceled&import_id=playground-abc-123#top",
    );
    render(<PlaygroundCancelProbe />);
    window.dispatchEvent(new PageTransitionEvent("pageshow"));

    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith("checkout_canceled", {
      import_id: "playground-abc-123",
    });
    expect(window.location.pathname).toBe("/playground");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("#top");
    window.history.replaceState(null, "", "/");
  });

  it("bounds an unresponsive lookup with AbortSignal.timeout and retries on activation", async () => {
    const listings = [linkedListing, unmatchedListing];
    writeTempList(listings);
    const timeoutController = new AbortController();
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timeoutController.signal);

    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        calls++;
        if (calls === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Timed out", "TimeoutError"));
            });
          });
        }
        return Promise.resolve(Response.json({ viewerState: "pro" }));
      }),
    );

    render(
      <PlaygroundImport selection={select(...listings)} disabled={false} />,
    );
    expect(timeoutSpy).toHaveBeenCalledWith(PLAYGROUND_VIEWER_TIMEOUT_MS);

    timeoutController.abort();
    expect(await screen.findByRole("button", { name: "Retry" })).toBeEnabled();
    expect(screen.queryByRole("button", getLink)).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    expect(
      await screen.findByRole("button", { name: "Review for my catalog" }),
    ).toBeEnabled();
  });

  it("keeps an unsaved review on this page until the grower can leave safely", async () => {
    writeTempList([linkedListing]);
    const onReview = vi.fn();
    mockViewerResponses(() => Response.json({ viewerState: "anonymous" }));
    render(
      <PlaygroundImport
        selection={select(linkedListing)}
        disabled={false}
        review={{ count: 1, ready: 0, saved: false, onReview }}
      />,
    );
    expect(await screen.findByRole("button", getLink)).toBeDisabled();
    expect(screen.queryByRole("button", buyerView)).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This review is not saved",
    );
    fireEvent.click(screen.getByRole("button", { name: "Review 1 more" }));
    expect(onReview).toHaveBeenCalledOnce();
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("hides stale guest pricing while membership refreshes and retries an unconfirmed subscription", async () => {
    writeTempList([linkedListing]);
    let finish!: (value: Response) => void;
    mockViewerResponses(
      () => Response.json({ viewerState: "anonymous" }),
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
      () => Response.json({ viewerState: "pro" }),
    );
    render(
      <PlaygroundImport selection={select(linkedListing)} disabled={false} />,
    );
    const dialog = await openShareDialog();
    expect(dialog).toHaveTextContent(MONTHLY_USD);
    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    expect(await screen.findByText("Checking your account…")).toBeVisible();
    expect(screen.queryByText(/month|checkout/i)).toBeNull();
    expect(screen.queryByRole("dialog", shareDialog)).toBeNull();
    expect(screen.queryByRole("button", getLink)).toBeNull();
    finish(
      Response.json({
        viewerState: "signed_in_nonpro",
        membershipConfirmed: false,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("button", { name: "Review for my catalog" }),
    ).toBeEnabled();
    expect(screen.queryByText(/month|checkout/i)).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(currentPlaygroundPublication()).toBeUndefined();
  });

  it("keeps the catalog and buyer view available without upgrade offers when membership cannot be checked", async () => {
    const user = renderPlayground([linkedListing, unmatchedListing], null);

    expect(
      await screen.findByText("Could not check your account."),
    ).toBeVisible();
    expect(screen.queryByRole("button", getLink)).toBeNull();
    expect(screen.queryByText(/month|checkout/i)).toBeNull();
    const preview = await showBuyerView(user);
    expect(
      within(preview).getByRole("button", {
        name: `View ${linkedListing.name}`,
      }),
    ).toBeVisible();
    expect(within(preview).queryByRole("button", getLink)).toBeNull();
    expect(preview).not.toHaveTextContent(/month|checkout/i);
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
