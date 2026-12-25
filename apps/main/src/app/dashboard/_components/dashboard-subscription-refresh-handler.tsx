"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { api } from "@/trpc/react";
import { SUBSCRIPTION_SYNCED_PARAM } from "@/lib/utils/safe-redirect";
import { writeCachedSubscription } from "@/hooks/use-persisted-subscription-query";

export function DashboardSubscriptionRefreshHandler() {
  const { isLoaded, userId } = useAuth();
  const searchParams = useSearchParams();
  const shouldRefresh =
    isLoaded &&
    Boolean(userId) &&
    searchParams.get(SUBSCRIPTION_SYNCED_PARAM) === "1";
  const {
    data: subscription,
    isSuccess,
    fetchStatus,
  } = api.stripe.getSubscription.useQuery(undefined, {
    enabled: shouldRefresh,
    refetchOnMount: "always",
    staleTime: 0,
  });

  useEffect(() => {
    if (
      !userId ||
      !shouldRefresh ||
      fetchStatus !== "idle" ||
      !isSuccess ||
      !subscription
    ) {
      return;
    }

    writeCachedSubscription(userId, subscription);

    const url = new URL(window.location.href);
    url.searchParams.delete(SUBSCRIPTION_SYNCED_PARAM);
    window.history.replaceState(window.history.state, "", url);
  }, [fetchStatus, isSuccess, shouldRefresh, subscription, userId]);

  return null;
}
