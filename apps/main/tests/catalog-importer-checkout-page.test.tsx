import { Suspense } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ImporterCheckoutPage from "@/app/catalog-importer/checkout/page";

const mocks = vi.hoisted(() => ({
  auth: { isLoaded: true, userId: null as string | null },
  capture: vi.fn(),
  readDraft: vi.fn(),
  mutate: vi.fn(),
  mutationError: null as null | { data?: { code?: string }; message: string },
  signInProps: vi.fn(),
  signOutRedirectUrl: vi.fn(),
}));

vi.mock("@/lib/catalog-importer-draft", () => ({
  readCatalogImporterDraft: mocks.readDraft,
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => mocks.auth,
  SignIn: (props: Record<string, unknown>) => {
    mocks.signInProps(props);
    return <div data-testid="mock-clerk-sign-in" />;
  },
  SignOutButton: ({
    children,
    redirectUrl,
  }: {
    children: React.ReactNode;
    redirectUrl?: string;
  }) => {
    mocks.signOutRedirectUrl(redirectUrl);
    return (
      <div data-testid="mock-sign-out" data-redirect-url={redirectUrl}>
        {children}
      </div>
    );
  },
}));

vi.mock("@/lib/analytics/posthog", () => ({
  capturePosthogEvent: mocks.capture,
}));

vi.mock("@/trpc/react", () => ({
  api: {
    catalogImporter: {
      createSignedInCheckout: {
        useMutation: () => ({
          mutate: mocks.mutate,
          error: mocks.mutationError,
        }),
      },
    },
  },
}));

async function renderCheckoutPage(searchParams: {
  import_id?: string | string[];
  return_to?: string | string[];
}) {
  const resolvedParams = Promise.resolve(searchParams);
  await act(async () => {
    render(
      <Suspense fallback={<div>loading</div>}>
        <ImporterCheckoutPage searchParams={resolvedParams} />
      </Suspense>,
    );
    await resolvedParams;
  });
}

describe("ImporterCheckoutPage", () => {
  beforeEach(() => {
    mocks.auth = { isLoaded: true, userId: null };
    mocks.mutationError = null;
    mocks.readDraft.mockResolvedValue({ projectId: "playground-123" });
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("preserves Playground return_to and uses Playground copy during guest sign-in", async () => {
    await renderCheckoutPage({
      import_id: "playground-123",
      return_to: "/playground",
    });

    expect(
      await screen.findByText(
        /Your Playground catalog remains in this browser/,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/spreadsheet/i)).not.toBeInTheDocument();
    expect(mocks.signInProps).toHaveBeenCalledWith(
      expect.objectContaining({
        forceRedirectUrl:
          "/catalog-importer/checkout?import_id=playground-123&return_to=%2Fplayground",
        signUpForceRedirectUrl:
          "/catalog-importer/checkout?import_id=playground-123&return_to=%2Fplayground",
      }),
    );
  });

  it("defaults guest sign-in to /catalog-importer for missing or disallowed return_to", async () => {
    await renderCheckoutPage({
      import_id: "import-123",
      return_to: "https://evil.example/playground",
    });

    expect(
      await screen.findByText(
        /Your spreadsheet and progress remain in this browser/,
      ),
    ).toBeVisible();
    expect(mocks.signInProps).toHaveBeenCalledWith(
      expect.objectContaining({
        forceRedirectUrl: "/catalog-importer/checkout?import_id=import-123",
        signUpForceRedirectUrl:
          "/catalog-importer/checkout?import_id=import-123",
      }),
    );
  });

  it("passes allowlisted /playground returnTo when starting signed-in checkout", async () => {
    mocks.auth = { isLoaded: true, userId: "user_123" };

    await renderCheckoutPage({
      import_id: "playground-123",
      return_to: "/playground",
    });

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1));
    expect(mocks.mutate).toHaveBeenCalledWith(
      {
        importId: "playground-123",
        entrySource: "catalog_importer",
        returnTo: "/playground",
      },
      expect.any(Object),
    );
  });

  it("routes Return to catalog and Switch accounts back to /playground on checkout errors", async () => {
    mocks.auth = { isLoaded: true, userId: "user_123" };
    mocks.mutationError = {
      data: { code: "PRECONDITION_FAILED" },
      message: "Verify your account email before starting checkout.",
    };

    await renderCheckoutPage({
      import_id: "playground-123",
      return_to: "/playground",
    });

    const returnLink = await screen.findByRole("link", {
      name: "Return to catalog",
    });
    expect(returnLink).toHaveAttribute("href", "/playground");
    expect(screen.getByTestId("mock-sign-out")).toHaveAttribute(
      "data-redirect-url",
      "/playground",
    );
    expect(
      screen.getByText("Verify your account email before starting checkout."),
    ).toBeVisible();
  });
});
