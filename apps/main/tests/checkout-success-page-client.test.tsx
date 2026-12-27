import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutSuccessPageClient } from "@/app/catalog-importer/checkout/success/checkout-success-page-client";

interface MockAuthState {
  isLoaded: boolean;
  userId: string | null | undefined;
}

interface MockClaimMutation {
  mutate: ReturnType<typeof vi.fn>;
  error: { message: string; data?: { code?: string } } | null;
}

const routerReplaceMock = vi.hoisted(() => vi.fn());
const useAuthMock = vi.hoisted(() => vi.fn<() => MockAuthState>());
const claimMutationState = vi.hoisted(
  (): MockClaimMutation => ({
    mutate: vi.fn(),
    error: null,
  }),
);

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: routerReplaceMock,
  }),
}));

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => useAuthMock(),
  SignIn: ({
    forceRedirectUrl,
    signUpForceRedirectUrl,
  }: {
    forceRedirectUrl?: string;
    signUpForceRedirectUrl?: string;
  }) => (
    <div
      data-testid="mock-clerk-sign-in"
      data-force-redirect-url={forceRedirectUrl}
      data-sign-up-force-redirect-url={signUpForceRedirectUrl}
    >
      Clerk sign in
    </div>
  ),
  SignOutButton: ({
    children,
    redirectUrl,
  }: {
    children: React.ReactElement;
    redirectUrl?: string;
  }) => (
    <div data-testid="mock-clerk-sign-out" data-redirect-url={redirectUrl}>
      {children}
    </div>
  ),
}));

vi.mock("@/trpc/react", () => ({
  api: {
    catalogImporter: {
      claimCheckout: {
        useMutation: () => claimMutationState,
      },
    },
  },
}));

const activeStatus = {
  importId: "spring-import",
  sessionId: "cs_test_checkout_success",
  email: "importer@example.test",
  status: "active",
  isActive: true,
};

describe("CheckoutSuccessPageClient", () => {
  beforeEach(() => {
    routerReplaceMock.mockReset();
    useAuthMock.mockReset();
    claimMutationState.mutate.mockReset();
    claimMutationState.error = null;
  });

  it("waits for Clerk auth to load before rendering the sign-in form", () => {
    useAuthMock.mockReturnValue({ isLoaded: false, userId: undefined });

    const view = render(<CheckoutSuccessPageClient status={activeStatus} />);

    expect(
      screen.queryByRole("heading", { name: "Verify your email to continue." }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-clerk-sign-in")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Please wait…");
    expect(claimMutationState.mutate).not.toHaveBeenCalled();

    useAuthMock.mockReturnValue({ isLoaded: true, userId: null });
    view.rerender(<CheckoutSuccessPageClient status={activeStatus} />);

    expect(
      screen.getByRole("heading", { name: "Verify your email to continue." }),
    ).toBeVisible();
    expect(screen.getByTestId("mock-clerk-sign-in")).toHaveAttribute(
      "data-sign-up-force-redirect-url",
      "/catalog-importer/checkout/success?session_id=cs_test_checkout_success",
    );
    expect(claimMutationState.mutate).not.toHaveBeenCalled();
  });

  it("claims an active checkout after auth loads and redirects to dashboard imports", () => {
    useAuthMock.mockReturnValue({ isLoaded: false, userId: undefined });
    claimMutationState.mutate.mockImplementation(
      (_input: { sessionId: string }, options?: { onSuccess?: () => void }) => {
        options?.onSuccess?.();
      },
    );

    const view = render(<CheckoutSuccessPageClient status={activeStatus} />);
    expect(
      screen.queryByRole("heading", { name: "Verify your email to continue." }),
    ).not.toBeInTheDocument();
    expect(claimMutationState.mutate).not.toHaveBeenCalled();

    useAuthMock.mockReturnValue({
      isLoaded: true,
      userId: "user_importer",
    });
    view.rerender(<CheckoutSuccessPageClient status={activeStatus} />);

    expect(claimMutationState.mutate).toHaveBeenCalledTimes(1);
    expect(claimMutationState.mutate.mock.calls[0]?.[0]).toEqual({
      sessionId: activeStatus.sessionId,
    });
    expect(routerReplaceMock).toHaveBeenCalledWith(
      "/dashboard/imports?import_id=spring-import&subscriptionSynced=1",
    );
  });

  it("lets a member signed in with a different email switch accounts without paying again", () => {
    useAuthMock.mockReturnValue({
      isLoaded: true,
      userId: "user_wrong_email",
    });
    claimMutationState.error = {
      message: "Sign in with the email used for checkout.",
      data: { code: "FORBIDDEN" },
    };

    render(<CheckoutSuccessPageClient status={activeStatus} />);

    expect(screen.getByText("Payment received")).toBeVisible();
    expect(screen.getByTestId("mock-clerk-sign-out")).toHaveAttribute(
      "data-redirect-url",
      "/catalog-importer/checkout/success?session_id=cs_test_checkout_success",
    );
    expect(
      screen.getByRole("button", { name: "Switch accounts" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
  });
});
