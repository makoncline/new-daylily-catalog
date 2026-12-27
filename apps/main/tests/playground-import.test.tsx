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
import { TempListClient } from "@/app/(public)/playground/_components/temp-list-client";
import { useCheckoutCanceledAnalytics } from "@/hooks/use-checkout-canceled-analytics";
import { PlaygroundImport } from "@/app/(public)/playground/_components/playground-import";
import { del, get, set } from "idb-keyval";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPlaygroundImportDraft,
  PLAYGROUND_VIEWER_TIMEOUT_MS,
  preparePlaygroundHandoff,
  selectPlaygroundListingsForImport,
} from "@/app/(public)/playground/_lib/playground-import";
import {
  toTempPreviewRow,
  type TempListing,
} from "@/app/(public)/playground/_lib/temp-list";
import { rememberImportCheckout } from "@/lib/catalog-import-checkout-attempt";
import { writeTempList } from "@/app/(public)/playground/_lib/temp-list-store";
import { CATALOG_IMPORT_DRAFT_STORAGE_KEY } from "@/config/catalog-importer";
import {
  getCatalogImportRowDisposition,
  type CultivarMatchCandidate,
} from "@/lib/catalog-importer";
import { readCatalogImporterDraft } from "@/lib/catalog-importer-draft";
import { getCatalogImporterSubmissionSample } from "@/lib/catalog-importer-submission-sample";
import { resetQueryClient } from "@/trpc/query-client";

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
    expect(draft.parsedSpreadsheet?.source).toBe("playground");
    expect(draft.importListTitle).toBe("Spring Sale");
    expect(draft.matchedRows).toHaveLength(2);

    const sample = getCatalogImporterSubmissionSample({
      headerRowIndex: draft.headerRowIndex,
      importId: draft.projectId!,
      mapping: draft.mapping,
      parsedSpreadsheet: draft.parsedSpreadsheet!,
      resultCounts: {
        issueCount: 0,
        matchedCount: 1,
        readyCount: 2,
        reviewCount: 0,
        rowCount: 2,
        warningCount: 0,
      },
      selectedSheetIndex: draft.selectedSheetIndex,
    });
    expect(sample).toBeNull();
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
    expect(draft.matchedRows![1]!.duplicateOfSourceRow).toBe(2);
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
  it("keeps the import ID if a cultivar lookup adds details on reload", async () => {
    writeTempList([linkedListing]);
    const initial = createPlaygroundImportDraft(select(linkedListing));
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, initial);
    const updated = toTempPreviewRow(linkedListing, {
      ...happyReturnsMatch,
      color: "yellow",
      awardNames: "Award",
    });
    const resumed = await preparePlaygroundHandoff(
      selectPlaygroundListingsForImport([updated]),
      "sign-in",
    );
    expect(resumed.status).toBe("ready");
    expect(resumed.draft.projectId).toEqual(initial.projectId);
  });

  it("resumes an unchanged draft and asks before replacing an unbound draft", async () => {
    writeTempList([unmatchedListing]);
    const selection = select(unmatchedListing);
    const original = createPlaygroundImportDraft(selection);
    const edit = {
      ...original,
      importListTitle: "Edited list",
    };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, edit);
    const retry = await preparePlaygroundHandoff(selection, "sign-in");
    expect(retry.draft).toMatchObject(edit);

    const renamed = { ...unmatchedListing, name: "Seedling B" };
    writeTempList([renamed]);
    const next = select(renamed);
    const prompt = await preparePlaygroundHandoff(next, "sign-in");
    expect(prompt.status).toBe("confirm-overwrite");
    expect(await readCatalogImporterDraft()).toMatchObject(edit);

    const result = await preparePlaygroundHandoff(
      next,
      "sign-in",
      prompt.draft,
    );
    expect(result.status).toBe("ready");
    expect(result.draft.projectId).not.toBe(original.projectId);
    expect(result.draft.importListId).toBeUndefined();
    expect(result.draft.matchedRows?.[0]?.title).toBe("Seedling B");
  });

  it("carries a bound list, member, and row choices through a rename, reorder and addition", async () => {
    asMember();
    const old = createPlaygroundImportDraft(
      select(linkedListing, unmatchedListing),
    );
    const draft = {
      ...old,
      importListTitle: "Spring Sale",
      importListId: "saved-list",
      importOwnerId: "grower",
      importUncheckedRowIds: [linkedListing.id],
      importReviewRowIds: [unmatchedListing.id],
      importSource: {
        sheetIndex: 0,
        titleColumn: 0,
        rowIds: ["", linkedListing.id, unmatchedListing.id],
      },
    };
    draft.matchedRows![0]!.description = "Saved review decision";
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, draft);
    const renamed = { ...unmatchedListing, name: "Seedling B", price: 12 };
    const added = {
      ...unmatchedListing,
      id: "new-id",
      name: "New seedling",
      lists: [],
    };
    writeTempList([renamed, added, linkedListing]);
    const next = select(renamed, added, linkedListing);
    const prompt = await preparePlaygroundHandoff(next, "sign-in");
    expect(prompt.status).toBe("confirm-update");
    expect(await readCatalogImporterDraft()).toMatchObject(draft);
    const result = await preparePlaygroundHandoff(
      next,
      "sign-in",
      prompt.draft,
    );
    expect(result.status).toBe("ready");
    expect(result.draft).toMatchObject({
      projectId: draft.projectId,
      importListTitle: "Spring Sale",
      importListId: "saved-list",
      importOwnerId: "grower",
      importUncheckedRowIds: [linkedListing.id],
      importReviewRowIds: [unmatchedListing.id],
      matchedRows: [
        { id: renamed.id, title: "Seedling B", price: 12, sourceRow: 2 },
        { id: added.id, title: "New seedling", sourceRow: 3 },
        {
          id: linkedListing.id,
          description: "Saved review decision",
          sourceRow: 4,
        },
      ],
    });
    expect(result.draft.importSource).toBeUndefined();
    expect(await readCatalogImporterDraft()).toMatchObject(result.draft);
  });

  it("keeps the owner’s unchecked flowers when another member opens the edited Playground", async () => {
    const draft = {
      ...createPlaygroundImportDraft(select(linkedListing, unmatchedListing)),
      importOwnerId: "grower",
      importUncheckedRowIds: [linkedListing.id],
    };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, draft);
    const changed = { ...unmatchedListing, price: 25 };
    writeTempList([changed]);
    const selection = select(changed);
    asMember("another-member");
    const prompt = await preparePlaygroundHandoff(selection, "review");
    const result = await preparePlaygroundHandoff(
      selection,
      "review",
      prompt.draft,
    );
    expect(result.status).toBe("recover-account");
    expect(await get(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toEqual(draft);
  });

  it("protects the paid draft while a signed-out grower signs back in after changes", async () => {
    const draft = createPlaygroundImportDraft(select(unmatchedListing));
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, draft);
    rememberImportCheckout(draft.projectId!, "clerk-grower");
    const edited = { ...unmatchedListing, price: 24 };
    writeTempList([edited]);
    const selection = select(edited);
    vi.stubGlobal("fetch", async () =>
      Response.json({ viewerState: "anonymous" }),
    );
    const { draft: previous } = await preparePlaygroundHandoff(
      selection,
      "sign-in",
    );
    await expect(
      preparePlaygroundHandoff(selection, "sign-in", previous),
    ).resolves.toMatchObject({
      status: "recover-account",
      destination: "/sign-in?returnTo=%2Fplayground",
    });
    asMember("someone-else");
    await expect(
      preparePlaygroundHandoff(selection, "review", previous),
    ).resolves.toMatchObject({
      status: "recover-account",
      destination: "/dashboard/imports?import_id=" + draft.projectId,
    });
    expect(await get(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toEqual(draft);
    asMember();
    const result = await preparePlaygroundHandoff(
      selection,
      "review",
      previous,
    );
    expect(result.status).toBe("ready");
    expect(result.draft.matchedRows?.[0]?.price).toBe(24);
    expect(result.draft.projectId).toBe(draft.projectId);
  });

  it("reuses stable flower IDs if the grower left column setup before rematching", async () => {
    const existing = createPlaygroundImportDraft(select(unmatchedListing));
    const draft = {
      ...existing,
      importOwnerId: "grower",
      importSource: {
        sheetIndex: 0,
        titleColumn: 0,
        rowIds: ["", unmatchedListing.id],
      },
      matchedRows: null,
      mapping: { ...existing.mapping, price: null },
    };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, draft);
    const changed = { ...unmatchedListing, name: "New seedling" };
    writeTempList([changed]);
    asMember();
    const selection = select(changed);
    const prompt = await preparePlaygroundHandoff(selection, "review");
    expect(prompt.status).toBe("confirm-update");
    const result = await preparePlaygroundHandoff(
      selection,
      "review",
      prompt.draft,
    );
    expect(result.draft.projectId).toBe(draft.projectId);
    expect(result.draft.importReviewRowIds).toContain(changed.id);
  });

  it("keeps the grower’s decision to sell two fan sizes after a price change", async () => {
    const first = { ...linkedListing, description: "Single fan" };
    const second = {
      ...linkedListing,
      id: "double",
      description: "Double fan",
      price: 26,
    };
    const draft = {
      ...createPlaygroundImportDraft(select(first, second)),
      importOwnerId: "grower",
      importUncheckedRowIds: [second.id],
    };
    for (const row of draft.matchedRows!) {
      row.duplicateAccepted = true;
      row.duplicateOfSourceRow = null;
    }
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, draft);
    const edited = { ...second, price: 23 };
    writeTempList([first, edited]);
    asMember();
    const selection = select(first, edited);
    const prompt = await preparePlaygroundHandoff(selection, "review");
    const result = await preparePlaygroundHandoff(
      selection,
      "review",
      prompt.draft,
    );
    expect(
      result.draft.matchedRows?.map(getCatalogImportRowDisposition),
    ).toEqual(["ready", "ready"]);
    expect(result.draft.importUncheckedRowIds).toContain(second.id);
    expect(result.draft.importReviewRowIds).toContain(second.id);
    expect(result.draft.matchedRows?.[1]).toMatchObject({
      price: 23,
      sourcePrice: "23",
    });
  });

  it("does not bind a fresh Playground to another import by name", async () => {
    const original = {
      ...createPlaygroundImportDraft(select(unmatchedListing)),
      importOwnerId: "former-account",
    };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, original);
    const other = { ...unmatchedListing, id: "another-listing" };
    writeTempList([other]);
    const prompt = await preparePlaygroundHandoff(select(other), "sign-in");
    expect(prompt.status).toBe("confirm-overwrite");
    const result = await preparePlaygroundHandoff(
      select(other),
      "sign-in",
      prompt.draft,
    );
    expect(result.draft.projectId).not.toBe(original.projectId);
    expect(result.draft.importOwnerId).toBeUndefined();
  });

  it("keeps an unreadable import and a draft saved in a second tab during account lookup", async () => {
    const old = { version: 99, rows: ["unrecognized"] };
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, old);
    writeTempList([linkedListing]);
    const selection = select(linkedListing);
    await expect(
      preparePlaygroundHandoff(selection, "sign-in"),
    ).rejects.toThrow(/saved import changed/);
    expect(await get(CATALOG_IMPORT_DRAFT_STORAGE_KEY)).toEqual(old);

    await del(CATALOG_IMPORT_DRAFT_STORAGE_KEY);
    const other = createPlaygroundImportDraft(select(unmatchedListing));
    vi.stubGlobal("fetch", async () => {
      await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, other);
      return Response.json({ viewerState: "anonymous" });
    });
    await expect(
      preparePlaygroundHandoff(selection, "continue"),
    ).rejects.toThrow(/saved import changed/);
    expect(await readCatalogImporterDraft()).toMatchObject(other);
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

  const priced = { ...unmatchedListing, price: 12.39 };
  const priceLabel = { name: `Price for ${priced.name}` };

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
    mockViewerResponses(() => Response.json({ viewerState: "anonymous" }));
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
    const publication = "After checkout, choose what to publish.";
    expect(await screen.findByText(publication)).toBeVisible();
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
    expect(
      inside.getByRole("button", { name: "Publish with Pro" }),
    ).toBeVisible();
    expect(inside.getByText(publication)).toBeVisible();
    rerender(offer({ ...priced, price: null }));
    expect(
      inside.queryByRole("button", { name: "Publish with Pro" }),
    ).toBeNull();
    expect(inside.queryByRole("button", { name: /cart/ })).toBeNull();
    expect(inside.getByText(/add a price/i)).toBeVisible();
    await user.click(inside.getByRole("button", { name: "Back to catalog" }));
    expect(
      screen.getByRole("button", { name: "Publish with Pro" }),
    ).toBeEnabled();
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
    await screen.findByRole("button", { name: "Publish with Pro" });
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
    const publish = await screen.findByRole("button", {
      name: "Publish with Pro",
    });
    fireEvent.click(publish);
    await screen.findByRole("alert");
    expect(trackPlaygroundStage.mock.calls).toEqual([
      ["playground_pro_clicked"],
      ["playground_handoff_failed"],
    ]);
    expect(await readCatalogImporterDraft()).toBeNull();
    fireEvent.click(publish);
    await waitFor(() => expect(push).toHaveBeenCalledOnce());
    expect(trackPlaygroundStage.mock.calls).toHaveLength(3);
    expect(trackPlaygroundStage).toHaveBeenLastCalledWith(
      "playground_pro_clicked",
    );
  });

  it("blocks Publish from a card with an invalid price and uses the corrected cents on the first click", async () => {
    const user = renderPlayground([priced]);
    const publish = await screen.findByRole("button", {
      name: "Publish with Pro",
    });
    await user.click(screen.getByRole("tab", { name: "Cards" }));
    await user.click(screen.getByRole("button", priceLabel));
    const price = screen.getByRole("spinbutton", priceLabel);
    fireEvent.change(price, { target: { value: "-0.01" } });
    await user.click(publish);
    expect(price).toHaveAccessibleDescription("Use 0 or more.");
    expect(publish).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();

    await user.click(price);
    fireEvent.change(price, { target: { value: "16.57" } });
    await user.click(publish);
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        expect.stringContaining("/catalog-importer/checkout?"),
      ),
    );
    expect((await readCatalogImporterDraft())?.matchedRows?.[0]?.price).toBe(
      16.57,
    );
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
    const draft = await readCatalogImporterDraft();
    expect(draft?.projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenCalledWith(
      `/sign-in?returnTo=%2Fdashboard%2Fimports%3Fimport_id%3D${draft?.projectId}`,
    );
    expect((await readCatalogImporterDraft())?.matchedRows?.[0]?.price).toBe(
      12.39,
    );
  });

  it("blocks Pro review until all invalid price fields are corrected or closed", async () => {
    const second = { ...priced, name: "Seedling B", id: "second", price: 0 };
    const user = renderPlayground([priced, second], "pro");
    const review = await screen.findByRole("button", {
      name: "Review listings",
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

  it("keeps the previous draft on cancel and sends only aggregate counts after confirmation", async () => {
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

    const proceed = await screen.findByRole("button", {
      name: "Publish with Pro",
    });
    const panel = screen.getByRole("region", { name: "Save to your account" });
    expect(panel).toHaveTextContent("Sell your daylilies with one link");
    expect(panel).toHaveTextContent("$12.99/month or $79.99/year");
    fireEvent.click(screen.getByRole("button", { name: "Review 5 more" }));
    expect(viewReview).toHaveBeenCalledOnce();
    expect(panel).toHaveTextContent("3 ready to add");
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();

    fireEvent.click(proceed);
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep existing draft" }),
    );
    await waitFor(() => expect(proceed).toBeEnabled());
    expect(await readCatalogImporterDraft()).toMatchObject(previous);
    expect(capture).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(proceed);
    fireEvent.click(
      await screen.findByRole("button", { name: "Replace draft and continue" }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const draft = await readCatalogImporterDraft();
    expect(draft?.projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenCalledWith(
      "/catalog-importer/checkout?import_id=" +
        draft!.projectId! +
        "&return_to=%2Fplayground",
    );
    expect(capture.mock.calls).toEqual([
      [
        "catalog_import_previewed",
        {
          source: "playground",
          import_id: draft?.projectId,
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

  it("avoids a pitch flash for confirmed Pro growers and uses the real valid count", async () => {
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
      expect(screen.queryByText(/Sell your daylilies/)).not.toBeInTheDocument();
      expect(screen.queryByText(/\$12\.99/)).not.toBeInTheDocument();

      resolveInitial(Response.json({ viewerState: "pro" }));
      await screen.findByRole("button", { name: "Review listings" });

      const panel = screen.getByRole("region", {
        name: "Save to your account",
      });
      expect(panel).toHaveTextContent("Add to your catalog");
      expect(panel).toHaveTextContent(
        "Review your listing before you import it.",
      );
      expect(panel).not.toHaveTextContent("$12.99");
      expect(
        screen.queryByRole("button", { name: "Sign in" }),
      ).not.toBeInTheDocument();

      const twoValid = [linkedListing, unmatchedListing];
      writeTempList(twoValid);
      rerender(
        <PlaygroundImport rows={select(...twoValid).rows} disabled={false} />,
      );
      expect(panel).toHaveTextContent(
        "Choose which of your 2 listings to import.",
      );
    } finally {
      if (anyDescriptor)
        Object.defineProperty(AbortSignal, "any", anyDescriptor);
    }
  });

  it("routes signed-in free Publish with Pro directly to Playground checkout and skips checkout if upgraded before click", async () => {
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
    const publish = await screen.findByRole("button", {
      name: "Publish with Pro",
    });
    expect(
      screen.queryByRole("button", { name: "Sign in" }),
    ).not.toBeInTheDocument();

    fireEvent.click(publish);
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const draft = await readCatalogImporterDraft();
    expect(draft?.projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenNthCalledWith(
      1,
      "/catalog-importer/checkout?import_id=" +
        draft!.projectId! +
        "&return_to=%2Fplayground",
    );

    fireEvent(window, new PageTransitionEvent("pageshow"));
    await waitFor(() => expect(publish).toBeEnabled());
    fireEvent.click(publish);
    await waitFor(() => expect(push).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(push).toHaveBeenNthCalledWith(
      2,
      `/dashboard/imports?import_id=${draft?.projectId}&subscriptionSynced=1`,
    );
  });

  it("never starts checkout from a stale Pro Review listings click when auth is lost or downgraded", async () => {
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
      await screen.findByRole("button", { name: "Review listings" }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const draft = await readCatalogImporterDraft();
    expect(draft?.projectId).toMatch(/^playground-/);
    expect(push).toHaveBeenLastCalledWith(
      `/sign-in?returnTo=%2Fdashboard%2Fimports%3Fimport_id%3D${draft?.projectId}`,
    );
    expect(trackPlaygroundReady).not.toHaveBeenCalled();
    expect(await readCatalogImporterDraft()).not.toBeNull();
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
      await screen.findByRole("button", { name: "Review listings" }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(push).toHaveBeenLastCalledWith(
      `/dashboard/imports?import_id=${draft?.projectId}&subscriptionSynced=1`,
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
    const publish = await screen.findByRole("button", {
      name: "Publish with Pro",
    });
    timeoutSpy.mockClear();
    fireEvent.click(publish);
    await waitFor(() => expect(calls).toBe(2));
    expect(timeoutSpy).toHaveBeenCalledWith(PLAYGROUND_VIEWER_TIMEOUT_MS);
    timeoutController.abort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not check your account. Try again.",
    );
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(publish).toBeEnabled();

    fireEvent.click(publish);
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const draft = await readCatalogImporterDraft();
    expect(push).toHaveBeenCalledWith(
      "/catalog-importer/checkout?import_id=" +
        draft!.projectId! +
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
    expect(
      await screen.findByRole("button", { name: "Publish with Pro" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    expect(
      await screen.findByRole("button", { name: "Review listings" }),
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
    expect(
      await screen.findByRole("button", { name: "Publish with Pro" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This review is not saved",
    );
    fireEvent.click(screen.getByRole("button", { name: "Review 1 more" }));
    expect(onReview).toHaveBeenCalledOnce();
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps the free catalog and sends no preview when membership cannot be checked", async () => {
    const listings = [linkedListing, unmatchedListing];
    writeTempList(listings);
    mockViewerResponses(() => new Response(null, { status: 503 }));
    render(
      <PlaygroundImport rows={select(...listings).rows} disabled={false} />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Publish with Pro" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not check your account",
    );
    expect(await readCatalogImporterDraft()).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
