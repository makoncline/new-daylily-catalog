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
import userEvent from "@testing-library/user-event";
import { PrivateCatalog } from "@/components/private-catalog";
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
  const viewer = usePlaygroundViewer();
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
vi.mock("@/app/catalog-importer/preview/events", () => ({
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

function select(...listings: TempListing[]) {
  return selectPlaygroundListingsForImport(
    listings.map((listing) =>
      toTempPreviewRow(
        listing,
        listing.cultivarReferenceId === happyReturnsMatch.cultivarReferenceId
          ? happyReturnsMatch
          : null,
      ),
    ),
  );
}

afterEach(async () => {
  cleanup();
  await resetQueryClient();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
  await del(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
  vi.unstubAllGlobals();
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
    viewerState = "anonymous",
  ) {
    vi.stubGlobal("matchMedia", () => new EventTarget());
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
    mockViewerResponses(() => Response.json({ viewerState }));
    writeTempList(listings);
    render(<TempListClient />);
    return userEvent.setup();
  }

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
    const user = userEvent.setup();
    mockViewerResponses(() => Response.json({ viewerState: "anonymous" }));
    render(
      <PrivateCatalog>
        <PlaygroundImport
          rows={select(edited, other, duplicate).rows}
          disabled={false}
        />
      </PrivateCatalog>,
    );
    const trigger = await screen.findByRole("button", {
      name: "Preview as buyer",
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Buyer preview" });
    expect(dialog.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expect(dialog).not.toHaveTextContent(
      /North bed|Hold for club|Keep for club|B2|Spring Sale|Other label/,
    );
    expect(dialog).not.toHaveTextContent(
      /checkout|Publish with Pro|\/month|\/year/,
    );
    expect(within(dialog).getByRole("button", getLink)).toBeEnabled();
    expect(within(dialog).queryByRole("searchbox")).toBeNull();
    expect(dialog).toHaveTextContent("Single fan · April");
    expect(dialog).toHaveTextContent(/1 .*review/i);
    expectPrivateSelectors(
      dialog,
      "Happy Returns",
      "Seedling",
      edited.id,
      other.id,
      "Single fan",
      "April",
    );
    const inside = within(dialog);
    const click = async (name: string | RegExp) =>
      user.click(inside.getByRole("button", { name }));
    await click("Add " + edited.name + " to cart");
    await click("Add " + other.name + " to cart");
    await click(/View request/);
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
    await click("Increase quantity for " + edited.name);
    expect(inside.getByText("$32.00")).toBeVisible();
    await click("Remove " + other.name + " from cart");
    expect(inside.getByText("$16.00")).toBeVisible();
    expect(inside.queryByRole("textbox")).toBeNull();
    expect(inside.queryByRole("link")).toBeNull();
    await click("Back to flowers");
    await click("Close");
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    expect(screen.queryByRole("button", { name: /View request/ })).toBeNull();
    await user.keyboard("{Escape}");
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
    const user = userEvent.setup();
    const duplicate = { ...linkedListing, id: "duplicate" };
    mockViewerResponses(() => Response.json({ viewerState: "anonymous" }));
    render(
      <PrivateCatalog>
        <PlaygroundImport
          rows={select(linkedListing, duplicate).rows}
          disabled={false}
        />
      </PrivateCatalog>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Preview as buyer" }),
    );
    const preview = screen.getByRole("dialog", { name: "Buyer preview" });
    const inside = within(preview);
    await user.click(
      inside.getByRole("button", { name: `Add ${linkedListing.name} to cart` }),
    );
    await user.click(inside.getByRole("button", { name: "View request (1)" }));
    expect(preview).not.toHaveTextContent(
      /checkout|Publish with Pro|\/month|\/year/,
    );
    await user.click(inside.getByRole("button", getLink));
    const dialog = await screen.findByRole("dialog", shareDialog);
    expect(dialog.closest(".ph-no-capture.sentry-block")).not.toBeNull();
    expect(dialog).toHaveTextContent(/1 possible duplicate/i);
    expect(dialog).toHaveTextContent("Spring Sale");
    expect(within(dialog).getByRole("button", publish)).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_buyer_preview"],
      ["playground_request_viewed"],
      ["playground_offer_viewed"],
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Sign in" }));
    expect(push).toHaveBeenCalledWith("/sign-in?returnTo=%2Fplayground");
    expect(currentPlaygroundPublication()).toBeUndefined();
  });

  const priced = { ...unmatchedListing, price: 12.39 };
  const priceLabel = { name: `Price for ${priced.name}` };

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

  it("finds the last flower in a large catalog without searching notes or losing the first pick", async () => {
    mockViewerResponses(() => Response.json({ viewerState: "anonymous" }));
    const rows = select(
      ...Array.from({ length: 600 }, (_, index) => ({
        ...unmatchedListing,
        id: `lot-${index}`,
        name: index === 599 ? "Cédar’s Gold" : `Bloom ${index + 1}`,
        price: index === 599 ? 16 : 8,
      })),
    ).rows;
    const user = userEvent.setup();
    render(
      <PrivateCatalog>
        <PlaygroundImport rows={rows} disabled={false} />
      </PrivateCatalog>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Preview as buyer" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Buyer preview" });
    const inside = within(dialog);
    const click = async (name: string) =>
      user.click(inside.getByRole("button", { name }));
    const search = inside.getByRole("searchbox", { name: "Search flowers" });
    expect(search).not.toHaveFocus();
    expect(inside.getAllByRole("button", { name: /to cart/ })).toHaveLength(6);
    await click("Show more flowers");
    await click("Add Bloom 1 to cart");
    fireEvent.change(search, { target: { value: "club" } });
    expect(inside.getByText("No flowers found.")).toBeVisible();
    await click("Clear search");
    expect(inside.queryByText("Bloom 7")).toBeNull();
    fireEvent.change(search, { target: { value: "  CEDARS Gold " } });
    expect(inside.queryByText("Bloom 1")).toBeNull();
    await click("Add Cédar’s Gold to cart");
    expectPrivateSelectors(dialog, "Cédar’s Gold", "lot-599", "CEDARS");
    await click("View request (2)");
    expect(inside.getByText("$24.00")).toBeVisible();
    expect(inside.getByText("Bloom 1")).toBeVisible();
    expect(inside.getByText("Cédar’s Gold")).toBeVisible();
    expect(inside.queryByRole("searchbox")).toBeNull();
    await click("Back to flowers");
    expect(inside.getByRole("searchbox")).toHaveValue("  CEDARS Gold ");
    await click("Remove Cédar’s Gold from cart");
    await click("View request (1)");
    expect(inside.queryByText("Cédar’s Gold")).toBeNull();
    expect(inside.getByText("Bloom 1")).toBeVisible();
    await click("Close");
    await user.click(
      await screen.findByRole("button", { name: "Preview as buyer" }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByRole("searchbox"),
    ).toHaveValue("");
  });

  it("keeps sold and unpriced flowers out of a preview request, including after another tab clears a price", async () => {
    mockViewerResponses(() =>
      Response.json({ viewerState: "signed_in_nonpro" }),
    );
    const other = {
      ...unmatchedListing,
      id: "nfs",
      price: null,
      name: "Not for sale",
    };
    const offer = (listing: TempListing) => (
      <PlaygroundImport rows={select(other, listing).rows} disabled={false} />
    );
    const user = userEvent.setup();
    const { rerender } = render(offer(priced));
    await user.click(
      await screen.findByRole("button", { name: "Preview as buyer" }),
    );
    const inside = within(
      screen.getByRole("dialog", { name: "Buyer preview" }),
    );
    expect(inside.getByText("Not for sale")).toBeVisible();
    expect(
      inside.queryByRole("button", { name: "Add Not for sale to cart" }),
    ).toBeNull();
    await user.click(
      inside.getByRole("button", { name: "Add Seedling - 2 to cart" }),
    );
    await user.click(inside.getByRole("button", { name: "View request (1)" }));
    expect(inside.getByRole("button", getLink)).toBeEnabled();
    rerender(offer({ ...priced, price: null }));
    expect(inside.getByRole("button", getLink)).toBeEnabled();
    expect(inside.queryByRole("button", publish)).toBeNull();
    expect(inside.queryByRole("button", { name: /cart/ })).toBeNull();
    expect(inside.getByText(/add a price/i)).toBeVisible();
    await user.click(inside.getByRole("button", { name: "Back to catalog" }));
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
    act(() => observers.get(screen.getByRole("button", label))!(0.5));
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
    render(<PlaygroundImport rows={select(priced).rows} disabled={false} />);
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

  it("blocks sharing from a card with an invalid price and uses the corrected cents on the first click", async () => {
    const user = renderPlayground([priced]);
    const share = await screen.findByRole("button", getLink);
    await user.click(screen.getByRole("tab", { name: "Cards" }));
    await user.click(screen.getByRole("button", priceLabel));
    const price = screen.getByRole("spinbutton", priceLabel);
    fireEvent.change(price, { target: { value: "-0.01" } });
    await user.click(share);
    expect(price).toHaveAccessibleDescription("Use 0 or more.");
    expect(share).toBeDisabled();
    expect(screen.queryByRole("dialog", shareDialog)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Preview as buyer" }),
    ).toBeNull();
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
    expect(screen.getByRole("button", priceLabel)).toHaveTextContent("$12.39");
    expect(
      screen.getByRole("button", { name: "Price for Seedling B" }),
    ).toHaveTextContent("$0.00");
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
        rows={select(...listings).rows}
        disabled={false}
        review={{ count: 5, ready: 3, saved: true, onReview: viewReview }}
      />,
    );

    const panel = await screen.findByRole("region", {
      name: "Save to your account",
    });
    expect(within(panel).getByRole("button", getLink)).toBeEnabled();
    expect(
      within(panel).getByRole("button", { name: "Preview as buyer" }),
    ).toBeEnabled();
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
    expect(dialog).toHaveTextContent("Spring Sale");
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
        <PlaygroundImport rows={select(...oneValid).rows} disabled={false} />,
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status")).toHaveTextContent(
        "Checking your account",
      );
      expect(screen.queryByRole("button", getLink)).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Preview as buyer" }),
      ).toBeNull();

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
        <PlaygroundImport rows={select(...twoValid).rows} disabled={false} />,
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
      <PlaygroundImport rows={select(...listings).rows} disabled={false} />,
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
      <PlaygroundImport rows={select(...listings).rows} disabled={false} />,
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
      <PlaygroundImport rows={select(...listings).rows} disabled={false} />,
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
      <PlaygroundImport rows={select(...listings).rows} disabled={false} />,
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
      <PlaygroundImport rows={select(...listings).rows} disabled={false} />,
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
        rows={select(linkedListing).rows}
        disabled={false}
        review={{ count: 1, ready: 0, saved: false, onReview }}
      />,
    );
    expect(await screen.findByRole("button", getLink)).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Preview as buyer" }),
    ).toBeNull();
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
      <PlaygroundImport rows={select(linkedListing).rows} disabled={false} />,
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

  it("keeps the free catalog and sends no preview when membership cannot be checked", async () => {
    const listings = [linkedListing, unmatchedListing];
    writeTempList(listings);
    mockViewerResponses(() => new Response(null, { status: 503 }));
    render(
      <PlaygroundImport rows={select(...listings).rows} disabled={false} />,
    );

    expect(
      await screen.findByText("Could not check your account."),
    ).toBeVisible();
    expect(screen.queryByRole("button", getLink)).toBeNull();
    expect(screen.queryByText(/month|checkout/i)).toBeNull();
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
