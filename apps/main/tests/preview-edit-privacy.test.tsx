import { expectPrivateSelectors } from "./preview-sentry";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TempListClient } from "@/app/(public)/playground/_components/temp-list-client";
import { openSharedCatalog } from "@/app/catalog-importer/preview/handoff";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/playground",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("protects the shared Playground, editor and cultivar picker without blocking other dialogs", async () => {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("matchMedia", () => new EventTarget());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  const previewId = "a1d34b70-9710-4aa6-953c-a5a598dc5bc0";
  const conflict = await openSharedCatalog({
    previewId,
    sourceName: "Test Garden",
    sourceUrl: "https://fixture.invalid",
    season: "2026",
    checkedAt: "2026-12-25",
    rows: [
      { name: "Test Bloom", priceCents: 1200, unit: "fan", sourceRow: "1" },
    ],
  });
  expect(conflict).toBeNull();
  const view = render(<TempListClient />);
  const tableEdit = await screen.findByRole("button", {
    name: "Edit Test Bloom",
  });
  expectPrivateSelectors(tableEdit.closest("tr")!, "Test Bloom", previewId);
  const priceLabel = { name: "Price for Test Bloom" };
  fireEvent.click(screen.getByRole("button", priceLabel));
  const price = screen.getByRole("spinbutton", priceLabel);
  expectPrivateSelectors(price, "Test Bloom", previewId);
  fireEvent.keyDown(price, { key: "Escape" });
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "Cards" }), {
    button: 0,
    ctrlKey: false,
  });
  const card = await screen.findByRole("button", { name: "Edit Test Bloom" });
  expect(card.closest(".ph-no-capture.sentry-block")).not.toBeNull();
  expectPrivateSelectors(
    card.closest("[data-slot='catalog-listing-card']")!,
    "Test Bloom",
    previewId,
  );
  expect(screen.queryByRole("button", priceLabel)).toBeNull();
  expect(screen.getByText("$12.00")).toBeVisible();
  fireEvent.click(card);
  expect(screen.getByRole("spinbutton", { name: "Price" })).toHaveValue(12);
  const picker = screen.getByRole("button", {
    name: /select daylily database listing/i,
  });
  expect(picker.closest(".ph-no-capture.sentry-block")).not.toBeNull();
  fireEvent.click(picker);
  expect(await screen.findByRole("dialog")).toHaveClass(
    "ph-no-capture",
    "sentry-block",
  );
  view.unmount();
  render(
    <Dialog open>
      <DialogContent>
        <DialogTitle>Public</DialogTitle>
        <DialogDescription>Unrelated screen</DialogDescription>
      </DialogContent>
    </Dialog>,
  );
  expect(screen.getByRole("dialog")).not.toHaveClass("ph-no-capture");
  expect(screen.getByRole("dialog")).not.toHaveClass("sentry-block");
});
