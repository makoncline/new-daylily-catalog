import { act, cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TempListClient } from "@/app/(public)/playground/_components/temp-list-client";
import {
  createTempListing,
  TEMP_LIST_STORAGE_KEY,
} from "@/app/(public)/playground/_lib/temp-list";
import { resetQueryClient } from "@/trpc/query-client";

vi.mock("next/navigation", () => ({
  usePathname: () => "/playground",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));

const flower = { ...createTempListing("Seedling A"), price: 12 };
const price = { name: "Price for Seedling A" };

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => new EventTarget());
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/catalog-importer/viewer-state")
      return Response.json({ viewerState: "anonymous" });
    throw new Error(`Unexpected request to ${url}`);
  });
  localStorage.setItem(TEMP_LIST_STORAGE_KEY, JSON.stringify([flower]));
});

afterEach(async () => {
  cleanup();
  await resetQueryClient();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function saveInAnotherTab() {
  const newValue = JSON.stringify([
    { ...flower, price: 18, privateNote: "Hold" },
  ]);
  act(() => {
    localStorage.setItem(TEMP_LIST_STORAGE_KEY, newValue);
    window.dispatchEvent(
      new StorageEvent("storage", { key: TEMP_LIST_STORAGE_KEY, newValue }),
    );
  });
  return newValue;
}

it("keeps the newer price when the grower leaves an untouched cell", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(screen.getByRole("button", price));
  const saved = saveInAnotherTab();
  await user.tab();
  expect(screen.getByRole("button", price)).toHaveTextContent("$18.00");
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(saved);
});

it("saves a description alongside the price and note from another tab", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  const description = { name: "Description for Seedling A" };
  await user.click(screen.getByRole("button", description));
  await user.type(screen.getByRole("textbox", description), "Double fan");
  saveInAnotherTab();
  await user.tab();
  expect(screen.getByRole("button", description)).toHaveTextContent(
    "Double fan",
  );
  expect(
    JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY)!),
  ).toMatchObject([
    { price: 18, privateNote: "Hold", description: "Double fan" },
  ]);
});

it("keeps a conflicting draft until the grower reverts and edits the new price", async () => {
  const user = userEvent.setup();
  render(<TempListClient />);
  await user.click(screen.getByRole("button", price));
  const input = screen.getByRole("spinbutton", price);
  await user.clear(input);
  await user.type(input, "15");
  const saved = saveInAnotherTab();
  await user.keyboard("{Enter}");
  expect(localStorage.getItem(TEMP_LIST_STORAGE_KEY)).toBe(saved);
  expect(input).toHaveValue(15);
  expect(input).toHaveAccessibleDescription(/changed in another tab/i);
  expect(screen.getByRole("button", { name: "Buyer view" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Revert" }));
  const current = screen.getByRole("button", price);
  expect(current).toHaveTextContent("$18.00");
  await user.click(current);
  await user.clear(screen.getByRole("spinbutton", price));
  await user.keyboard("20{Enter}");
  expect(screen.getByRole("button", price)).toHaveTextContent("$20.00");
  expect(
    JSON.parse(localStorage.getItem(TEMP_LIST_STORAGE_KEY)!),
  ).toMatchObject([{ price: 20, privateNote: "Hold" }]);
});
