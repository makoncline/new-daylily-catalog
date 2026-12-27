import { SellerIntentLink } from "@/components/seller-intent-link";
import HomePageClient from "@/app/(public)/_components/home-page-client";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MouseEvent, ReactNode } from "react";
import {
  SellerLandingExampleLink,
  SellerLandingOnboardingCta,
} from "@/app/start-membership/_components/seller-landing-actions";

const capturePosthogEventMock = vi.hoisted(() => vi.fn());

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    onClick,
    ...props
  }: {
    children: ReactNode;
    href: string;
    onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  }) => (
    <button
      {...props}
      type="button"
      role="link"
      data-href={href}
      onClick={(event) => {
        onClick?.(event as unknown as MouseEvent<HTMLAnchorElement>);
      }}
    >
      {children}
    </button>
  ),
}));

vi.mock("@/lib/analytics/posthog", () => ({
  capturePosthogEvent: capturePosthogEventMock,
}));

describe("seller landing actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tracks both Home buttons as free catalog visits", () => {
    render(<HomePageClient />);
    const buttons = screen.getAllByRole("link", {
      name: "Create your catalog",
    });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button).toHaveAttribute("data-href", "/playground");
      fireEvent.click(button);
    }
    expect(capturePosthogEventMock.mock.calls).toEqual(
      [
        ["home_variant_zero", "home_variant_zero_create_catalog"],
        ["home_grower_panel", "home_grower_panel_create_catalog"],
      ].map(([entry_surface, cta_id]) => [
        "seller_cta_clicked",
        {
          source_page_type: "home",
          source_path: "/",
          entry_surface,
          cta_id,
          cta_label: "Create your catalog",
          target_path: "/playground",
        },
      ]),
    );
  });

  it("opens the public flower in Playground without adding the query to seller events", () => {
    render(
      <SellerIntentLink
        entrySurface="cultivar_page_inline_cta"
        ctaId="cultivar-inline-preview-listing"
        ctaLabel="Preview my listing"
        cultivar={{ name: "Day & Night + O'Brien", id: "cr-test-1" }}
      >
        Preview my listing
      </SellerIntentLink>,
    );
    const link = screen.getByRole("link", { name: "Preview my listing" });
    const target = new URL(
      link.getAttribute("data-href")!,
      "https://example.test",
    );
    expect(target.pathname).toBe("/playground");
    expect(Object.fromEntries(target.searchParams)).toEqual({
      flower: "Day & Night + O'Brien",
      reference: "cr-test-1",
    });
    fireEvent.click(link);
    expect(capturePosthogEventMock).toHaveBeenCalledWith(
      "seller_cta_clicked",
      expect.objectContaining({ target_path: "/playground" }),
    );
    expect(JSON.stringify(capturePosthogEventMock.mock.calls)).not.toContain(
      "cr-test-1",
    );
  });

  it("links the seller CTA directly to Playground", () => {
    render(
      <SellerLandingOnboardingCta
        ctaId="seller-landing-hero-primary"
        ctaLabel="Create your catalog"
      />,
    );

    expect(
      screen.getByRole("link", { name: "Create your catalog" }),
    ).toHaveAttribute("data-href", "/playground");
  });

  it("tracks only the free Playground visit from Membership", () => {
    render(
      <SellerLandingOnboardingCta
        ctaId="seller-landing-hero-primary"
        ctaLabel="Create your catalog"
      />,
    );

    fireEvent.click(screen.getByRole("link", { name: "Create your catalog" }));

    expect(capturePosthogEventMock).toHaveBeenCalledTimes(1);
    expect(capturePosthogEventMock).toHaveBeenCalledWith("seller_cta_clicked", {
      source_page_type: "seller_landing",
      source_path: "/start-membership",
      cta_id: "seller-landing-hero-primary",
      cta_label: "Create your catalog",
      target_path: "/playground",
      next_path: "/playground",
    });
  });

  it("tracks example-link clicks", () => {
    render(
      <SellerLandingExampleLink
        ctaId="seller-landing-example"
        ctaLabel="See a live example"
        href="/rollingoaksdaylilies"
      />,
    );

    fireEvent.click(screen.getByRole("link", { name: "See a live example" }));

    expect(capturePosthogEventMock).toHaveBeenCalledWith(
      "seller_example_clicked",
      {
        source_page_type: "seller_landing",
        source_path: "/start-membership",
        cta_id: "seller-landing-example",
        cta_label: "See a live example",
        target_path: "/rollingoaksdaylilies",
      },
    );
  });
});
