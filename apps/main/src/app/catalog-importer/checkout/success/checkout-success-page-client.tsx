"use client";

import { SignOutButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { SUBSCRIPTION_CONFIG } from "@/config/subscription-config";
import { withSubscribeSuccessSyncedParam } from "@/lib/utils/safe-redirect";
import { api } from "@/trpc/react";
import { CheckoutSignIn } from "../checkout-sign-in";
import { CheckoutStatusPage } from "../checkout-status-page";
import {
  getCatalogImporterMembershipPath,
  CATALOG_IMPORTER_RETURN_PATH,
} from "@/lib/catalog-importer-membership";

interface CheckoutStatus {
  sessionId: string;
  importId: string;
  email: string;
  status: string | null;
  isActive: boolean;
}

interface CheckoutSuccessPageClientProps {
  status: CheckoutStatus | null;
}

export function CheckoutSuccessPageClient({
  status,
}: CheckoutSuccessPageClientProps) {
  const router = useRouter();
  const { isLoaded, userId } = useAuth();
  const claimCheckout = api.catalogImporter.claimCheckout.useMutation();
  const hasStartedClaim = useRef(false);
  const lastClaim = useRef<{ sessionId: string; userId: string } | null>(null);
  const activeSessionId = status?.isActive ? status.sessionId : null;
  const importId = status?.importId;
  const returnTo = status
    ? `/catalog-importer/checkout/success?session_id=${encodeURIComponent(
        status.sessionId,
      )}`
    : CATALOG_IMPORTER_RETURN_PATH;

  const claimCheckoutAndContinue = useCallback(() => {
    if (!activeSessionId || !importId || hasStartedClaim.current) {
      return;
    }

    hasStartedClaim.current = true;
    claimCheckout.mutate(
      {
        sessionId: activeSessionId,
      },
      {
        onSuccess: () => {
          router.replace(
            withSubscribeSuccessSyncedParam(
              getCatalogImporterMembershipPath(importId),
            ),
          );
        },
        onError: () => {
          hasStartedClaim.current = false;
        },
      },
    );
  }, [activeSessionId, claimCheckout, importId, router]);

  useEffect(() => {
    if (!isLoaded || !userId || !activeSessionId) {
      return;
    }

    if (
      lastClaim.current?.sessionId === activeSessionId &&
      lastClaim.current.userId === userId
    ) {
      return;
    }

    lastClaim.current = { sessionId: activeSessionId, userId };
    claimCheckoutAndContinue();
  }, [activeSessionId, claimCheckoutAndContinue, isLoaded, userId]);

  if (!status) {
    return (
      <CheckoutShell
        eyebrow="Checkout"
        title="Checkout session not found"
        description="We could not find the checkout details for this page."
      >
        <Button asChild>
          <Link href={CATALOG_IMPORTER_RETURN_PATH}>
            Return to catalog importer
          </Link>
        </Button>
      </CheckoutShell>
    );
  }

  if (!status.isActive) {
    return (
      <CheckoutShell
        eyebrow="Checkout"
        title="Checkout still needs attention"
        description={SUBSCRIPTION_CONFIG.COPY.STATUS.INACTIVE_DESCRIPTION}
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button asChild>
            <Link href={CATALOG_IMPORTER_RETURN_PATH}>Retry checkout</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="mailto:admin@daylilycatalog.com">Contact support</Link>
          </Button>
        </div>
      </CheckoutShell>
    );
  }

  if (!isLoaded || userId) {
    const code = userId ? claimCheckout.error?.data?.code : undefined;
    if (code === "FORBIDDEN" || code === "CONFLICT") {
      return (
        <CheckoutShell
          eyebrow={
            status.status === "trialing"
              ? "Membership active"
              : "Payment received"
          }
          title={
            code === "CONFLICT"
              ? "We couldn’t connect your membership"
              : "Sign in with the email you used at checkout"
          }
          description={
            code === "CONFLICT"
              ? "This account or payment already has different billing details. Do not pay again. Switch accounts or contact support."
              : "You signed in with a different email. Do not pay again. Switch accounts to return to this checkout and continue your import."
          }
        >
          <SignOutButton redirectUrl={returnTo}>
            <Button type="button">Switch accounts</Button>
          </SignOutButton>
          <Button asChild variant="outline">
            <Link href="mailto:admin@daylilycatalog.com">Contact support</Link>
          </Button>
        </CheckoutShell>
      );
    }

    return (
      <CheckoutShell
        eyebrow={SUBSCRIPTION_CONFIG.COPY.STATUS.ACTIVE_EYEBROW}
        title="Opening your import"
        description={SUBSCRIPTION_CONFIG.COPY.STATUS.ACTIVE_DESCRIPTION}
      >
        {userId && claimCheckout.error ? (
          <div className="space-y-3">
            <p className="text-destructive text-sm">
              {claimCheckout.error.message}
            </p>
            <Button type="button" onClick={claimCheckoutAndContinue}>
              Try again
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm" role="status">
            Please wait…
          </p>
        )}
      </CheckoutShell>
    );
  }

  return <CheckoutSignIn returnTo={returnTo} paidEmail={status.email} />;
}

function CheckoutShell({
  children,
  description,
  eyebrow,
  title,
}: {
  children: React.ReactNode;
  description: string;
  eyebrow: string;
  title: string;
}) {
  return (
    <CheckoutStatusPage
      eyebrow={eyebrow}
      title={title}
      description={description}
      testId="catalog-importer-checkout-success"
      actions={children}
    />
  );
}
