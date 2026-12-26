import "fake-indexeddb/auto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
const trackPlaygroundReady = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/analytics/posthog", () => ({ capturePosthogEvent: capture }));
vi.mock("@/app/catalog-importer/preview/events", () => ({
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

  it("resumes the same catalog with the importer's changes, but gives a renamed flower a new import key after confirmation", async () => {
    writeTempList([unmatchedListing]);
    const selection = select(unmatchedListing);
    const original = createPlaygroundImportDraft(selection);
    const edit = {
      ...original,
      importListTitle: "Edited list",
      importListId: "saved-list",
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

  it("keeps the previous draft on cancel and sends only aggregate counts after confirmation", async () => {
    const listings = [linkedListing, unmatchedListing];
    writeTempList(listings);
    const previous = createPlaygroundImportDraft(select(unmatchedListing));
    await set(CATALOG_IMPORT_DRAFT_STORAGE_KEY, previous);
    mockViewerResponses(() => Response.json({ viewerState: "anonymous" }));
    render(
      <PlaygroundImport
        rows={select(...listings).rows}
        disabled={false}
        pendingReviewCount={1}
      />,
    );

    const proceed = await screen.findByRole("button", {
      name: "Publish with Pro",
    });
    const panel = screen.getByRole("region", { name: "Save to your account" });
    expect(panel).toHaveTextContent("Sell your daylilies with one link");
    expect(panel).toHaveTextContent("$12.99/month or $79.99/year");
    expect(panel).toHaveTextContent(
      "1 unreviewed entry stays in Playground review.",
    );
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

    window.dispatchEvent(new PageTransitionEvent("pageshow"));
    await waitFor(() => expect(publish).toBeEnabled());
    fireEvent.click(publish);
    await waitFor(() => expect(push).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(push).toHaveBeenNthCalledWith(
      2,
      "/dashboard/imports?subscriptionSynced=1",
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
    expect(push).toHaveBeenLastCalledWith(
      "/sign-in?returnTo=%2Fdashboard%2Fimports",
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
      "/dashboard/imports?subscriptionSynced=1",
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

  it("keeps the free catalog and sends no preview when membership cannot be checked", async () => {
    const listings = [linkedListing, unmatchedListing];
    writeTempList(listings);
    mockViewerResponses(() => new Response(null, { status: 503 }));
    render(
      <PlaygroundImport
        rows={select(...listings).rows}
        disabled={false}
        pendingReviewCount={1}
      />,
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
