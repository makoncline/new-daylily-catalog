import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TempListClient } from "@/app/(public)/playground/_components/temp-list-client";
import { TEMP_LIST_STORAGE_KEY } from "@/app/(public)/playground/_lib/temp-list";
import {
  getTempReviewServerSnapshot,
  updateTempReview,
} from "@/app/(public)/playground/_lib/temp-list-review-store";
import { resetQueryClient } from "@/trpc/query-client";

vi.mock("next/navigation", () => ({
  usePathname: () => "/playground",
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn() }),
}));

const unlinked = { name: "Add without a cultivar link" };
const suggested = { name: "Add Happy Returns" };

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => new EventTarget());
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/catalog-importer/viewer-state")
      return Response.json({ viewerState: "anonymous" });
    if (url === "/api/v1/cultivars/match")
      return Response.json({ results: [] });
    if (!url.startsWith("/api/v1/cultivars/search?"))
      throw new Error("Unexpected lookup.");
    return Response.json({
      results: [
        {
          cultivarReferenceId: "happy",
          name: "Happy Returns",
          normalizedName: "happy returns",
          listingSummary: { forSaleListings: 0 },
          traits: { awards: [] },
        },
      ],
    });
  });
});

afterEach(async () => {
  cleanup();
  updateTempReview(() => getTempReviewServerSnapshot().draft);
  await resetQueryClient();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/playground");
});

it("prices a short seedling and a partial name without linking either to a suggestion", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  const search = screen.getByLabelText("Search cultivars");
  for (const [name, price] of [
    ["A1", "12"],
    ["Happy", "9"],
  ] as const) {
    await user.type(search, ` ${name} `);
    const add = await screen.findByRole("button", unlinked);
    expect(add).toHaveAccessibleDescription(`Use the name “${name}”.`);
    if (name === "Happy")
      expect(screen.getByRole("button", suggested)).toBeVisible();
    await user.click(add);
    const label = { name: `Price for ${name}` };
    await user.click(screen.getByRole("button", label));
    await user.type(screen.getByRole("spinbutton", label), `${price}{Enter}`);
    expect(screen.getByRole("button", label)).toHaveTextContent(`$${price}.00`);
  }
  expect(
    JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY)!),
  ).toMatchObject([
    { name: "A1", price: 12, cultivarReferenceId: null },
    { name: "Happy", price: 9, cultivarReferenceId: null },
  ]);
});

it("never offers a stale name, an unverified flower link or an exact match as a seedling", async () => {
  window.history.replaceState(
    null,
    "",
    "/playground?flower=A1&reference=stale",
  );
  render(<TempListClient />);
  await screen.findByText(/could not verify this flower/i);
  expect(screen.queryByRole("button", unlinked)).toBeNull();
  const input = screen.getByLabelText("Search cultivars");
  fireEvent.change(input, { target: { value: "Happy" } });
  await screen.findByRole("button", unlinked);
  fireEvent.change(input, { target: { value: "HAPPY  RETURNS" } });
  expect(screen.queryByRole("button", unlinked)).toBeNull();
  await screen.findByRole("button", suggested);
  expect(screen.queryByRole("button", unlinked)).toBeNull();
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBeNull();
});

it("only opens Search for a single flower link and keeps the saved paste while the grower corrects the search", async () => {
  const user = userEvent.setup();
  const view = render(<TempListClient />);
  const paste = screen.getByRole("tab", { name: "Paste names" });
  await user.click(paste);
  await user.type(screen.getByLabelText("Cultivar names"), "Pink seedling $9");

  function openLink(query: string) {
    window.history.replaceState(null, "", `/playground?${query}`);
    view.rerender(<TempListClient />);
  }
  const flower = "flower=A1&reference=stale";
  for (const query of [
    flower + "&catalog=private",
    flower + "&reference=other",
    "flower=A1",
  ]) {
    openLink(query);
    expect(screen.getByLabelText("Cultivar names")).toHaveValue(
      "Pink seedling $9",
    );
  }
  openLink(flower + "&source=garden");
  await screen.findByText(/could not verify this flower/i);
  const search = screen.getByLabelText("Search cultivars");
  await user.type(search, "2");
  expect(search).toHaveValue("A12");
  expect(window.location.search).toBe("?source=garden");
  await user.click(paste);
  expect(screen.getByLabelText("Cultivar names")).toHaveValue(
    "Pink seedling $9",
  );
});
